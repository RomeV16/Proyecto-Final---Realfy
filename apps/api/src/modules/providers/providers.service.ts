import {
  Injectable,
  BadRequestException,
  ConflictException,
  Logger,
  Optional,
  NotFoundException,
} from '@nestjs/common';
import { assertNotDeleted, assertPersonsActive } from '../../common/errors/assert-active';
import { PiiService } from '../../common/pii/pii.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ReadPolicyService } from '../../common/read-policy/read-policy.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { escapeLike, searchWords } from '../../common/validation/search-words';
import { ensureRole } from '../persons/person-roles.service';
import { splitBankShortcut } from '../persons/person-bank-fields';
import { createPersonWithRoles } from '../persons/person-create';
import {
  assertCuitAvailable,
  guardBlindDocumentWrites,
  dniTwinForReader,
  hideDocumentOwnerUnlessReadable,
  pickPersonFields,
  rethrowPersonConflict,
  withoutUnchangedCuit,
} from '../persons/person-write';
import { lockForRemoval } from '../../common/errors/assert-person-removable';
import { restorePersonInTx } from '../persons/person-restore';
import {
  assertAcknowledged,
  assertDniAvailable,
  changedContact,
  findContactMatches,
  identityMarksOnEdit,
  rethrowIdentityConflict,
} from '../persons/person-identity';
import { cuitIndex } from '../../common/pii/identity-index';
import { cuitKey } from '../../common/pii/identity-keys';
import { rethrowIfDeletedOwnerConflict } from '../../common/validation/external-ref';
import {
  CreateProviderSchema,
  UpdateProviderSchema,
  ProviderFilterSchema,
  PersonRole,
  canReadResource,
  normalizeSearch,
} from '@realfy/shared';
import { parseOrThrow } from '../../common/validation/zod';
import { includeDeleted, restoreData } from '../../common/prisma/soft-delete';
import { assertDeletedFilterAllowed, deletedWhere, withDeletedBy } from '../../common/prisma/deleted-filter';
import { MANAGEMENT_ROLES } from '../../common/auth/role-groups';
import { AuditService } from '../../common/audit/audit.service';
import { auditJson } from '../cash/cash.errors';
import { CURRENT_PROVIDER, HAS_PROVIDER_ROLE_AND_PROFILE, IS_PROVIDER_OR_DELETED, removeProvider } from './provider-removal';

/** La referencia externa de una persona eliminada: 409 con su id (ADR-0020). */
const DELETED_OWNER_CODES = { externalRef: 'PERSON_EXTERNAL_REF_BELONGS_TO_DELETED' } as const;


@Injectable()
export class ProvidersService {
  private readonly logger = new Logger(ProvidersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
    @Optional() private readonly readPolicy?: ReadPolicyService,
    private readonly pii: PiiService = new PiiService(),
  ) {}

  /** Si el rol del usuario puede leer los documentos (DNI y CUIT) según la política de lectura de la inmobiliaria. */
  private async canReadDocuments(): Promise<boolean> {
    if (!this.readPolicy) return true;
    const policy = await this.readPolicy.getPolicy(this.tenantContext.getTenantId()!);
    return canReadResource(policy, 'persons.document', this.tenantContext.getUserRoles());
  }

  // ─── Create ─────────────────────────────────────────

  /**
   * Create a provider: Person with Proveedor role + ProviderProfile in a single transaction.
   * The body is validated with the person schema of `POST /persons` plus the provider profile
   * (rubros, coverageZones, notes); only an explicit list of fields reaches Prisma.
   */
  async create(body: unknown) {
    return hideDocumentOwnerUnlessReadable(() => this.createProvider(body), () => this.canReadDocuments());
  }

  private async createProvider(body: unknown) {
    const validated = parseOrThrow(CreateProviderSchema, body, 'Invalid provider data');
    const tenantId = this.tenantContext.getTenantId()!;

    const { rubros, coverageZones, notes, acknowledgeDuplicates, ...personData } = validated;
    const { rest: personBody, bank } = splitBankShortcut(personData as Record<string, any>);
    const personFields = pickPersonFields(personBody);

    // Volver a dar de alta a quien ya existe (por CUIT) reutiliza la persona y reactiva su perfil: no duplica.
    // Una persona eliminada con ese CUIT no se reutiliza: la comprobación siguiente responde con su id.
    // Reutilizar devuelve la ficha de quien tiene el CUIT: a un rol que no puede leer documentos le confirmaría de quién
    // es un CUIT supuesto. Para ese rol no se reutiliza: el control siguiente responde 409 sin decir quién es.
    if (await this.canReadDocuments()) {
      const reused = await this.reuseByCuit(tenantId, personFields, { rubros, coverageZones, notes }, bank ? ['bankAccounts'] : []);
      if (reused) return reused;
    }

    await assertCuitAvailable(this.prisma.baseClient, tenantId, personFields.cuit);
    // El mismo control de duplicados que el alta de una persona: DNI repetido bloquea, correo o teléfono advierten.
    const dniWarnings = await assertDniAvailable(this.prisma.baseClient, tenantId, personFields, undefined, undefined, await this.canReadDocuments());
    assertAcknowledged([...dniWarnings, ...(await findContactMatches(this.prisma.baseClient, tenantId, personFields))], acknowledgeDuplicates);

    // Create Person + Proveedor role + ProviderProfile in one transaction
    let result;
    try {
      result = await this.prisma.client.$transaction(async (tx: any) => {
        // La persona con su rol de proveedor, por la misma escritura que el alta de una persona.
        const person = await createPersonWithRoles(tx, this.pii, tenantId, personFields, {
          bank,
          roles: [PersonRole.Proveedor],
          extra: dniWarnings.length > 0 ? { dniShared: true } : undefined,
        });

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
      await rethrowIdentityConflict(err, this.prisma.baseClient, tenantId, personFields);
      await rethrowIfDeletedOwnerConflict(err, this.prisma.client.person, personFields, DELETED_OWNER_CODES, 'personId');
      rethrowPersonConflict(err, 'person');
    }

    this.logger.log(
      `Provider created: personId=${result.id} name=${result.firstName} ${result.lastName}`,
    );

    return result;
  }

  /**
   * Una persona con el mismo CUIT ya existe en la inmobiliaria: si ya es proveedor vigente es un duplicado (409); si no
   * lo era (o su perfil estaba pausado o sin rol) se le agrega el rol y se reactiva o crea el perfil con los datos nuevos.
   */
  private async reuseByCuit(
    tenantId: string,
    personFields: Record<string, any>,
    profileFields: Record<string, any>,
    ignoredExtra: string[] = [],
  ) {
    const raw = typeof personFields.cuit === 'string' ? personFields.cuit.trim() : '';
    if (cuitKey(raw) === null) return null;
    return this.prisma.client.$transaction(async (tx: any) => {
      // Por el índice ciego del CUIT: lo escrito con o sin guiones es la misma persona.
      const person = await tx.person.findFirst({
        where: { cuitBidx: await cuitIndex(tx, tenantId, raw) },
        include: { providerProfile: true, roles: true },
      });
      if (!person) return null;
      await assertPersonsActive(tx, [person.id]);
      const current =
        !!person.providerProfile &&
        person.providerProfile.isActive === true &&
        !person.providerProfile.deletedAt &&
        person.roles.some((r: { role: string }) => r.role === PersonRole.Proveedor);
      if (current) {
        throw new ConflictException({ error: 'PROVIDER_ALREADY_EXISTS', message: 'Ya hay un proveedor con ese CUIT.', providerId: person.id });
      }
      await ensureRole(tx, person.id, PersonRole.Proveedor);
      const data = {
        rubros: profileFields.rubros,
        coverageZones: profileFields.coverageZones,
        notes: profileFields.notes ?? null,
        isActive: true,
      };
      // Reactivar un perfil dado de baja: la fila eliminada se lee y se escribe con `includeDeleted()`.
      const profile = person.providerProfile
        ? await tx.providerProfile.update({
            where: { id: person.providerProfile.id, ...includeDeleted() },
            data: { ...data, ...restoreData() },
          })
        : await tx.providerProfile.create({ data: { ...data, personId: person.id, tenantId } });
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'ProviderProfile',
        entityId: profile.id,
        before: auditJson(person),
        after: auditJson(profile),
        metadata: { operation: 'provider-reuse-person', personId: person.id },
      });
      // La persona ya existía: sus datos no se pisan con los del formulario; se informa cuáles se recibieron y no se aplicaron.
      const ignoredFields = [
        ...Object.keys(personFields).filter((key) => key !== 'cuit' && personFields[key] !== undefined),
        ...ignoredExtra,
      ];
      return { ...person, providerProfile: profile, roles: [{ role: PersonRole.Proveedor }], reused: true, ignoredFields };
    });
  }

  // ─── List ─────────────────────────────────────────────

  async findAll(query: unknown) {
    const filters: any = parseOrThrow(ProviderFilterSchema, query, 'Invalid filter parameters');

    const { page, limit, deleted, ...where } = filters;
    const skip = (page - 1) * limit;
    assertDeletedFilterAllowed(deleted, this.tenantContext.getUserRoles(), MANAGEMENT_ROLES);

    // Filtros del perfil (rubro, zona, pausa).
    const profileFilters: any = {};
    if (where.rubro) profileFilters.rubros = { has: where.rubro };
    if (where.zone) profileFilters.coverageZones = { has: where.zone };
    // `isActive` se refiere al perfil (pausado o activo); la persona eliminada solo se lista con `deleted`.
    if (where.isActive !== undefined) profileFilters.isActive = where.isActive;

    // Es proveedor quien tiene el rol y un perfil vivo; el perfil de una persona eliminada cae con ella, así que
    // la vista de eliminados no lo exige y `include` suma las personas eliminadas con su perfil.
    const prismaWhere: any = { ...deletedWhere(deleted), roles: { some: { role: PersonRole.Proveedor } } };
    const live = { providerProfile: { is: { ...profileFilters, deletedAt: null } } };
    if (deleted === 'exclude') Object.assign(prismaWhere, live);
    else if (deleted === 'only') prismaWhere.providerProfile = { is: profileFilters };
    else prismaWhere.AND = [{ OR: [live, { deletedAt: { not: null }, providerProfile: { is: profileFilters } }] }];

    // Cada palabra del texto debe estar en el nombre o el apellido, sin importar acentos ni mayúsculas
    if (where.search) {
      const words = searchWords(where.search);
      if (words.length > 0) {
        prismaWhere.AND = [
          ...(prismaWhere.AND ?? []),
          ...words.map((word) => ({ searchText: { contains: escapeLike(normalizeSearch(word)) } })),
        ];
      }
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
      where: { id, ...IS_PROVIDER_OR_DELETED, ...includeDeleted() },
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
    return hideDocumentOwnerUnlessReadable(() => this.updateProvider(id, body), () => this.canReadDocuments());
  }

  private async updateProvider(id: string, body: unknown) {
    const validated = parseOrThrow(UpdateProviderSchema, body, 'Invalid provider data');
    // Find provider (person with providerProfile)
    const existing = await this.prisma.client.person.findFirst({
      where: { id, ...HAS_PROVIDER_ROLE_AND_PROFILE, ...includeDeleted() },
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
    // El perfil dado de baja no se edita aunque a la persona le hayan vuelto a agregar el rol.
    if (existing.providerProfile?.deletedAt) {
      throw new ConflictException({
        error: 'PROVIDER_PROFILE_DELETED',
        message: 'El perfil de proveedor está dado de baja: no se puede editar.',
        providerId: id,
      });
    }

    guardBlindDocumentWrites(validated as Record<string, unknown>, existing, await this.canReadDocuments());

    // Separate profile fields from person fields; both go to Prisma as explicit lists.
    const { rubros, coverageZones, notes, isActive, acknowledgeDuplicates, ...personData } = validated;
    const { rest: personBody, bank } = splitBankShortcut(personData as Record<string, any>);
    // El atajo bancario vale solo al crear: las cuentas se editan en /persons/:id/bank-accounts.
    if (bank) {
      throw new BadRequestException({
        error: 'BANK_FIELDS_NOT_ON_UPDATE',
        message: 'Bank fields are only accepted when creating; use /persons/:id/bank-accounts',
      });
    }
    const wanted = pickPersonFields(personBody);
    const profileData: Record<string, unknown> = {};
    if (rubros !== undefined) profileData.rubros = rubros;
    if (coverageZones !== undefined) profileData.coverageZones = coverageZones;
    if (notes !== undefined) profileData.notes = notes;
    if (isActive !== undefined) profileData.isActive = isActive;

    await assertCuitAvailable(this.prisma.baseClient, existing.tenantId, wanted.cuit, id, existing.cuit);
    const dniWarnings = await assertDniAvailable(this.prisma.baseClient, existing.tenantId, { ...existing, ...wanted }, id, existing, await this.canReadDocuments());
    assertAcknowledged(
      [...dniWarnings, ...(await findContactMatches(this.prisma.baseClient, existing.tenantId, changedContact(wanted, existing), id))],
      acknowledgeDuplicates,
    );
    const personFields = withoutUnchangedCuit(wanted, existing.cuit);

    // Update person fields and profile in transaction
    let result;
    try {
      result = await this.prisma.client.$transaction(async (tx: any) => {
        let person: any = existing;
        if (Object.keys(personFields).length > 0) {
          const current = await this.pii.lockedIdentity(tx, id, existing, personFields);
          const data: Record<string, unknown> = await this.pii.withIdentity(tx, existing.tenantId, id, current, personFields);
          if (personFields.cuit !== undefined || personFields.dni !== undefined || personFields.personType !== undefined) {
            Object.assign(data, await identityMarksOnEdit(tx, existing.tenantId, id, data, dniWarnings.length > 0));
          }
          person = await tx.person.update({ where: { id }, data });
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
      await rethrowIdentityConflict(err, this.prisma.baseClient, existing.tenantId, { ...existing, ...personFields }, id, existing);
      await rethrowIfDeletedOwnerConflict(err, this.prisma.client.person, personFields, DELETED_OWNER_CODES, 'personId');
      rethrowPersonConflict(err, 'person');
    }

    this.logger.log(`Provider updated: personId=${id}`);

    return result;
  }

  // ─── Soft Delete ──────────────────────────────────────

  /** Baja de un proveedor: ver `removeProvider` (la misma que quitar el rol desde la ficha de la persona). */
  async softDelete(id: string) {
    const result = await removeProvider(
      this.prisma,
      this.audit,
      { tenantId: this.tenantContext.getTenantId()!, userId: this.tenantContext.getUserId() },
      id,
    );
    this.logger.log(`Provider removed: personId=${id} scope=${result.scope}`);
    return result;
  }

  // ─── Restore ──────────────────────────────────────────

  /**
   * Restaura un proveedor (`id` es la persona). En una transacción y con la fila de la persona bloqueada primero
   * (el mismo bloqueo que la baja, `removeProvider`):
   * - si la persona está eliminada y conserva el rol `Proveedor`, vuelve con ella todo lo que cayó por su baja
   *   (`restorePersonInTx`) y además su perfil, aunque se hubiera dado de baja antes con otra fecha. Sin el rol (dejó
   *   de ser proveedor antes de eliminarse) no es un proveedor eliminado: 404, y nunca se le vuelve a poner el rol;
   * - si la persona sigue viva y solo se había dado de baja el perfil (solo por la API: la web no lo muestra), vuelve
   *   el perfil y el rol `Proveedor`, y la respuesta lo dice (`roleRestored`).
   *
   * La pausa del perfil no se toca: si estaba pausado vuelve pausado (`profilePaused`), y no recibe tickets hasta
   * que alguien lo reactive. Un proveedor vivo da 409 `PROVIDER_NOT_DELETED`; otra inmobiliaria, 404.
   */
  async restore(id: string) {
    const tenantId = this.tenantContext.getTenantId()!;
    const ids = { tenantId, userId: this.tenantContext.getUserId() };
    const result = await hideDocumentOwnerUnlessReadable(() => this.prisma.client.$transaction(async (tx: any) => {
      await lockForRemoval(tx, 'persons', tenantId, id);
      const person = await tx.person.findFirst({
        where: { id, providerProfile: { isNot: null }, ...includeDeleted() },
        include: { providerProfile: true, roles: { select: { role: true } } },
      });
      if (!person) {
        throw new NotFoundException({ error: 'PROVIDER_NOT_FOUND', message: `Provider ${id} not found` });
      }
      const profile = person.providerProfile;
      const hasRole = person.roles.some((r: { role: string }) => r.role === PersonRole.Proveedor);
      if (person.deletedAt) {
        // Una persona que dejó de ser proveedor antes de eliminarse (se le quitó el rol) no es un proveedor eliminado:
        // la ficha de proveedor tampoco la muestra. Se restaura desde Personas y no recupera ni el perfil ni el rol.
        if (!hasRole) {
          throw new NotFoundException({ error: 'PROVIDER_NOT_FOUND', message: `Provider ${id} not found` });
        }
        const summary = await restorePersonInTx(tx, this.audit, ids, id, {
          restoreProfile: 'always',
          operation: 'providers.restore',
        });
        return {
          ...summary,
          personRestored: true,
          profileRestored: !!profile.deletedAt,
          profilePaused: profile.isActive === false,
          roleRestored: false,
        };
      }
      if (!profile.deletedAt) {
        throw new ConflictException({
          error: 'PROVIDER_NOT_DELETED',
          message: 'El proveedor no está eliminado: no hay nada que restaurar.',
          providerId: id,
        });
      }
      // Persona viva que dejó de ser proveedor (solo se llega por la API): vuelve a serlo, con el perfil y el rol.
      await tx.providerProfile.update({ where: { id: profile.id, ...includeDeleted() }, data: restoreData() });
      await ensureRole(tx, id, PersonRole.Proveedor);
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'ProviderProfile',
        entityId: profile.id,
        before: { id: profile.id, deletedAt: profile.deletedAt, deletedById: profile.deletedById, isActive: profile.isActive },
        after: { id: profile.id, deletedAt: null, deletedById: null, isActive: profile.isActive },
        metadata: { operation: 'providers.restore', personId: id, scope: 'profile', roleRestored: !hasRole },
      });
      return {
        personId: id,
        personRestored: false,
        profileRestored: true,
        profilePaused: profile.isActive === false,
        roleRestored: !hasRole,
      };
    }), () => this.canReadDocuments());
    this.logger.log(`Provider restored: personId=${id} personRestored=${result.personRestored}`);
    // El aviso del DNI repetido no dice quién es a quien no lee documentos.
    const shown = 'dniTwin' in result ? dniTwinForReader(result, await this.canReadDocuments()) : result;
    return { ...shown, provider: await this.findOne(id) };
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
      where: CURRENT_PROVIDER,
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
