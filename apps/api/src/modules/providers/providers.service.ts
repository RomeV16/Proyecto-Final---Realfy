import {
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { assertPersonRemovable, lockForRemoval } from '../../common/errors/assert-person-removable';
import { assertNotDeleted } from '../../common/errors/assert-active';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { ensureRole } from '../persons/person-roles.service';
import { splitBankShortcut, defaultAccountForCreate } from '../persons/person-bank-fields';
import { assertCuitAvailable, pickPersonFields, rethrowPersonConflict, withoutUnchangedCuit } from '../persons/person-write';
import { rethrowIfDeletedOwnerConflict } from '../../common/validation/external-ref';
import { PersonBankAccountsService } from '../persons/person-bank-accounts.service';
import {
  CreateProviderSchema,
  UpdateProviderSchema,
  ProviderFilterSchema,
  PersonRole,
  personName,
} from '@realfy/shared';
import { parseOrThrow } from '../../common/validation/zod';
import { includeDeleted } from '../../common/prisma/soft-delete';
import { assertDeletedFilterAllowed, deletedWhere, withDeletedBy } from '../../common/prisma/deleted-filter';
import { MANAGEMENT_ROLES } from '../../common/auth/role-groups';
import { softDeletePerson } from '../persons/person-removal';

/** La referencia externa de una persona eliminada: 409 con su id (ADR-0020). */
const DELETED_OWNER_CODES = { externalRef: 'PERSON_EXTERNAL_REF_BELONGS_TO_DELETED' } as const;

@Injectable()
export class ProvidersService {
  private readonly logger = new Logger(ProvidersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly bankAccounts: PersonBankAccountsService,
  ) {}

  // ─── Create ─────────────────────────────────────────

  /**
   * Create a provider: Person with Proveedor role + ProviderProfile in a single transaction.
   * The body is validated with the person schema of `POST /persons` plus the provider profile
   * (rubros, coverageZones, notes); only an explicit list of fields reaches Prisma.
   */
  async create(body: unknown) {
    const validated = parseOrThrow(CreateProviderSchema, body, 'Invalid provider data');
    const tenantId = this.tenantContext.getTenantId()!;

    const { rubros, coverageZones, notes, ...personData } = validated;
    const { rest: personBody, bank } = splitBankShortcut(personData as Record<string, any>);
    const personFields = pickPersonFields(personBody);

    await assertCuitAvailable(this.prisma.baseClient, tenantId, personFields.cuit);

    // Create Person + Proveedor role + ProviderProfile in one transaction
    let result;
    try {
      result = await this.prisma.client.$transaction(async (tx: any) => {
        const person = await tx.person.create({
          data: {
            ...personFields,
            tenantId,
            bankAccounts: defaultAccountForCreate(
              tenantId,
              bank,
              personName(personFields as { firstName: string; lastName: string }),
            ),
          },
        });

        // Assign Proveedor role
        await ensureRole(tx, person.id, PersonRole.Proveedor);

        const profile = await tx.providerProfile.create({
          data: {
            personId: person.id,
            tenantId,
            rubros,
            coverageZones,
            notes: notes ?? null,
          },
        });

        return {
          ...person,
          providerProfile: profile,
          roles: [{ role: PersonRole.Proveedor }],
        };
      });
    } catch (err) {
      await rethrowIfDeletedOwnerConflict(err, this.prisma.client.person, personFields, DELETED_OWNER_CODES, 'personId');
      rethrowPersonConflict(err, 'person');
    }

    this.logger.log(
      `Provider created: personId=${result.id} name=${result.firstName} ${result.lastName}`,
    );

    return result;
  }

  // ─── List ─────────────────────────────────────────────

  async findAll(query: unknown) {
    const filters: any = parseOrThrow(ProviderFilterSchema, query, 'Invalid filter parameters');

    const { page, limit, deleted, ...where } = filters;
    const skip = (page - 1) * limit;
    assertDeletedFilterAllowed(deleted, this.tenantContext.getUserRole(), MANAGEMENT_ROLES);

    // Build where clause: persons that have a providerProfile
    const profileWhere: any = {};

    // Filter by rubros (Prisma `has` on String[])
    if (where.rubro) {
      profileWhere.rubros = { has: where.rubro };
    }

    // Filter by coverageZone
    if (where.zone) {
      profileWhere.coverageZones = { has: where.zone };
    }

    // Filter by isActive on the profile
    if (where.isActive !== undefined) {
      profileWhere.isActive = where.isActive;
    }

    // Build final where — use `isNot: null` only when no other profile filters.
    // `isActive` se refiere al perfil (pausado o activo); la persona eliminada solo se lista con `deleted`.
    const prismaWhere: any = { ...deletedWhere(deleted) };
    if (Object.keys(profileWhere).length > 0) {
      prismaWhere.providerProfile = { is: profileWhere };
    } else {
      prismaWhere.providerProfile = { isNot: null };
    }

    // Text search on person firstName, lastName
    if (where.search) {
      prismaWhere.OR = [
        { firstName: { contains: where.search, mode: 'insensitive' } },
        { lastName: { contains: where.search, mode: 'insensitive' } },
      ];
    }

    const [data, total] = await Promise.all([
      this.prisma.client.person.findMany({
        where: prismaWhere,
        skip,
        take: limit,
        orderBy: { lastName: 'asc' },
        include: {
          providerProfile: true,
          roles: true,
        },
      }),
      this.prisma.client.person.count({ where: prismaWhere }),
    ]);

    return {
      data: deleted === 'exclude' ? data : await withDeletedBy(this.prisma.client, data),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  // ─── Detail ───────────────────────────────────────────

  /** La ficha también existe para un proveedor eliminado; `deletedAt` y `deletedBy` lo marcan. */
  async findOne(id: string) {
    const person = await this.prisma.client.person.findFirst({
      where: {
        id,
        providerProfile: { isNot: null },
        ...includeDeleted(),
      },
      include: {
        providerProfile: true,
        roles: true,
      },
    });

    if (!person) {
      throw new NotFoundException({
        error: 'PROVIDER_NOT_FOUND',
        message: `Provider ${id} not found`,
      });
    }

    const [marked] = await withDeletedBy(this.prisma.client, [person]);
    return marked;
  }

  // ─── Update ───────────────────────────────────────────

  async update(id: string, body: unknown) {
    const validated = parseOrThrow(UpdateProviderSchema, body, 'Invalid provider data');

    // Find provider (person with providerProfile)
    const existing = await this.prisma.client.person.findFirst({
      where: {
        id,
        providerProfile: { isNot: null },
        ...includeDeleted(),
      },
      include: { providerProfile: true },
    });

    if (!existing) {
      throw new NotFoundException({
        error: 'PROVIDER_NOT_FOUND',
        message: `Provider ${id} not found`,
      });
    }
    // Un proveedor eliminado se ve en su ficha pero no se edita (tampoco su pausa).
    assertNotDeleted(existing, 'person');

    // Separate profile fields from person fields; both go to Prisma as explicit lists.
    const { rubros, coverageZones, notes, isActive, ...personData } = validated;
    const { rest: personBody, bank } = splitBankShortcut(personData as Record<string, any>);
    const wanted = pickPersonFields(personBody);
    const profileData: Record<string, unknown> = {};
    if (rubros !== undefined) profileData.rubros = rubros;
    if (coverageZones !== undefined) profileData.coverageZones = coverageZones;
    if (notes !== undefined) profileData.notes = notes;
    if (isActive !== undefined) profileData.isActive = isActive;

    await assertCuitAvailable(this.prisma.baseClient, existing.tenantId, wanted.cuit, id, existing.cuit);
    const personFields = withoutUnchangedCuit(wanted, existing.cuit);

    // Update person fields and profile in transaction
    let result;
    try {
      result = await this.prisma.client.$transaction(async (tx: any) => {
        let person: any = existing;
        if (Object.keys(personFields).length > 0) {
          person = await tx.person.update({
            where: { id },
            data: personFields,
          });
        }

        let profile = existing.providerProfile;
        if (Object.keys(profileData).length > 0) {
          profile = await tx.providerProfile.update({
            where: { id: existing.providerProfile!.id },
            data: profileData,
          });
        }

        return { ...person, providerProfile: profile };
      });
    } catch (err) {
      await rethrowIfDeletedOwnerConflict(err, this.prisma.client.person, personFields, DELETED_OWNER_CODES, 'personId');
      rethrowPersonConflict(err, 'person');
    }

    if (bank) {
      await this.bankAccounts.applyShortcut(id, bank, personName(result));
    }

    this.logger.log(`Provider updated: personId=${id}`);

    return result;
  }

  // ─── Soft Delete ──────────────────────────────────────

  async softDelete(id: string) {
    const existing = await this.prisma.client.person.findFirst({
      where: {
        id,
        providerProfile: { isNot: null },
      },
      include: { providerProfile: true },
    });

    if (!existing) {
      throw new NotFoundException({
        error: 'PROVIDER_NOT_FOUND',
        message: `Provider ${id} not found`,
      });
    }

    // Eliminar un proveedor es eliminar a su persona (con sus interesados). El perfil no se
    // toca: su `isActive` es solo la pausa, y al restaurarlo vuelve como estaba. La
    // comprobación y la baja van en la misma transacción.
    const userId = this.tenantContext.getUserId();
    await this.prisma.client.$transaction(async (tx: any) => {
      await lockForRemoval(tx, 'persons', existing.tenantId, id);
      await assertPersonRemovable(tx, id);
      return softDeletePerson(tx, id, userId);
    });

    this.logger.log(`Provider soft-deleted: personId=${id}`);

    return { deleted: true };
  }

  // ─── For Ticket (filtered by rubro + zone) ────────────

  /**
   * GET /providers/for-ticket/:ticketId
   * Returns providers filtered by the ticket's category name (as rubro) and property city (as zone).
   */
  async findForTicket(ticketId: string) {
    const ticket = await this.prisma.client.ticket.findUnique({
      where: { id: ticketId },
      include: {
        category: { select: { name: true } },
        property: { select: { city: true } },
      },
    });

    if (!ticket) {
      throw new NotFoundException({
        error: 'TICKET_NOT_FOUND',
        message: `Ticket ${ticketId} not found`,
      });
    }

    /* El rubro y la zona ordenan la lista, no la recortan: filtrando por los
       dos a la vez alcanzaba con que la zona estuviera cargada con otro nivel
       de detalle (barrio vs. ciudad) para dejar al usuario sin ningun
       proveedor y sin forma de asignar. */
    const providers = await this.prisma.client.person.findMany({
      where: {
        providerProfile: { is: { isActive: true } },
      },
      include: {
        providerProfile: true,
        roles: true,
      },
      orderBy: { lastName: 'asc' },
    });

    const rubro = ticket.category?.name;
    const city = ticket.property?.city;

    const score = (person: (typeof providers)[number]) => {
      const profile: any = person.providerProfile;
      const rubros: string[] = profile?.rubros ?? [];
      const zones: string[] = profile?.coverageZones ?? [];
      const matchesRubro = rubro ? rubros.includes(rubro) : false;
      const matchesZone = city ? zones.includes(city) : false;
      return (matchesRubro ? 2 : 0) + (matchesZone ? 1 : 0);
    };

    return [...providers].sort((a, b) => {
      const diff = score(b) - score(a);
      return diff !== 0 ? diff : a.lastName.localeCompare(b.lastName);
    });
  }
}
