import {
  Injectable,
  Logger,
  Optional,
  BadRequestException,
  NotFoundException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { revokePortalSessions } from '../portal-auth/portal-sessions';
import { assertNotDeleted, assertPersonsActive, assertPropertyActive } from '../../common/errors/assert-active';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PiiService } from '../../common/pii/pii.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ReadPolicyService } from '../../common/read-policy/read-policy.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { MediaService } from '../../common/media/media.service';
import { S3Service } from '../../common/media/s3.service';
import { pdfUploadsEnabled } from '../../common/files/file-purposes';
import { FileService } from '../../common/files/file.service';
import { checkStaff } from '../../common/files/file-access.policy';
import { isPdf } from '../bills-intake/pdf-text.service';
import {
  CreatePersonSchema,
  MatchPersonSchema,
  PERSON_CREATE_ROLES,
  UpdatePersonSchema,
  PersonFilterSchema,
  AssignPersonRoleSchema,
  UploadPersonDocumentSchema,
  UpdatePersonDocumentSchema,
  PersonRole,
  canReadResource,
  personName,
} from '@realfy/shared';
import { parseOrThrow } from '../../common/validation/zod';
import { escapeLike, searchWords } from '../../common/validation/search-words';
import { documentSearchConditions } from './document-search';
import { rethrowIfDeletedOwnerConflict } from '../../common/validation/external-ref';
import { includeDeleted, softDeleteData } from '../../common/prisma/soft-delete';
import { assertDeletedFilterAllowed, deletedWhere, withDeletedBy } from '../../common/prisma/deleted-filter';
import { MANAGEMENT_ROLES } from '../../common/auth/role-groups';
import { softDeletePerson } from './person-removal';
import { restorePersonInTx } from './person-restore';
import { splitBankShortcut, defaultAccountForCreate } from './person-bank-fields';
import { assertPersonRemovable, lockForRemoval } from '../../common/errors/assert-person-removable';
import { AuditService } from '../../common/audit/audit.service';
import { removeProvider } from '../providers/provider-removal';
import { auditJson } from '../cash/cash.errors';
import { ensureRole } from './person-roles.service';
import {
  assertAcknowledged,
  assertDniAvailable,
  changedContact,
  findContactMatches,
  findCuitOwners,
  findDniOwners,
  hideOwner,
  identityDniKeys,
  type PersonMatch,
} from './person-identity';
import {
  assertCuitAvailable,
  guardBlindDocumentWrites,
  dniTwinForReader,
  hideDocumentOwnerUnlessReadable,
  pickPersonFields,
  rethrowPersonConflict,
  withoutUnchangedCuit,
} from './person-write';

const BANK_ACCOUNTS_INCLUDE: { orderBy: Prisma.PersonBankAccountOrderByWithRelationInput[] } = {
  orderBy: [{ currency: 'asc' }, { isDefault: 'desc' }, { createdAt: 'asc' }],
};

/** Campo único → 409 cuando el valor es de una persona eliminada (ADR-0020). */
const DELETED_OWNER_CODES = {
  cuit: 'PERSON_CUIT_BELONGS_TO_DELETED',
  externalRef: 'PERSON_EXTERNAL_REF_BELONGS_TO_DELETED',
} as const;

/**
 * Agrega `mergedInto { id, name }` a cada persona unida con otra (o `null`), con una sola consulta: la vista de
 * eliminados y la ficha muestran «Unida con …» y no ofrecen restaurarla.
 */
async function withMergedInto<T extends { mergedIntoId?: string | null }>(
  client: { person: { findMany(args: any): Promise<Array<{ id: string; firstName: string; lastName: string }>> } },
  rows: T[],
): Promise<Array<T & { mergedInto: { id: string; name: string } | null }>> {
  const ids = [...new Set(rows.map((r) => r.mergedIntoId).filter((id): id is string => !!id))];
  const people = ids.length
    ? await client.person.findMany({
        where: { id: { in: ids }, ...includeDeleted() },
        select: { id: true, firstName: true, lastName: true },
      })
    : [];
  const names = new Map(people.map((p) => [p.id, personName(p)]));
  return rows.map((r) => ({
    ...r,
    mergedInto: r.mergedIntoId ? { id: r.mergedIntoId, name: names.get(r.mergedIntoId) ?? '' } : null,
  }));
}

/** Campos de la persona por los que busca el listado. */
const PERSON_SEARCH_FIELDS = ['firstName', 'lastName', 'dni', 'cuit', 'email', 'phone'] as const;
/**
 * Los mismos sin los documentos: a un rol al que la política se los oculta, buscar por un DNI o un CUIT le serviría para
 * confirmar de quién es aunque la respuesta los enmascare.
 */
const PERSON_SEARCH_FIELDS_WITHOUT_DOCUMENTS = PERSON_SEARCH_FIELDS.filter((f) => f !== 'dni' && f !== 'cuit');

@Injectable()
export class PersonsService {
  private readonly logger = new Logger(PersonsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly media: MediaService,
    private readonly s3: S3Service,
    private readonly audit: AuditService,
    private readonly files: FileService,
    @Optional() private readonly readPolicy?: ReadPolicyService,
    private readonly pii: PiiService = new PiiService(),
  ) {}

  /** Si el rol del usuario puede leer los documentos (DNI y CUIT) según la política de lectura de la inmobiliaria. */
  private async canReadDocuments(): Promise<boolean> {
    if (!this.readPolicy) return true;
    const policy = await this.readPolicy.getPolicy(this.tenantContext.getTenantId()!);
    return canReadResource(policy, 'persons.document', this.tenantContext.getUserRoles());
  }

  /** Si el rol del usuario puede abrir los archivos de los documentos (`persons.files`): el rol y la política de lectura. */
  private async canOpenFiles(): Promise<boolean> {
    const tenantId = this.tenantContext.getTenantId()!;
    const policy = this.readPolicy ? await this.readPolicy.getPolicy(tenantId) : null;
    return checkStaff({ roles: this.tenantContext.getUserRoles(), policy }, { purpose: 'PersonDocument' }).allowed;
  }

  /**
   * Los documentos de una ficha como los ve quien la pide: tipo, tamaño, fecha y con quién se comparten; nunca la
   * clave del archivo ni una dirección del almacén. `canOpen` dice si su rol puede abrirlo (`GET /files/:id` lo decide
   * de nuevo). Una fila anterior al almacén (`fileId` nulo) conserva su nombre y su `url` hasta que se migre (S8), y
   * la `url` solo la ve quien puede abrir. Las de una persona eliminada no se abren.
   */
  private async withDocumentViews<T extends { deletedAt?: Date | null; documents?: any[] }>(person: T): Promise<T> {
    const docs = person.documents;
    if (!docs?.length) return person;
    const mayOpen = await this.canOpenFiles();
    const canOpen = !person.deletedAt && mayOpen;
    const fileIds = docs.map((d) => d.fileId).filter((id): id is string => !!id);
    const shared = fileIds.length
      ? await this.prisma.client.storedFile.findMany({ where: { id: { in: fileIds } }, select: { id: true, sharedWith: true } })
      : [];
    const sharedById = new Map(shared.map((f) => [f.id, f.sharedWith]));
    const documents = docs.map(({ url, fileId, fileName, ...doc }) => ({
      ...doc,
      fileId: fileId ?? null,
      // El nombre original de una fila anterior al almacén lo ve solo quien lee `persons.files`; el resto ve el tipo.
      fileName: !fileId && mayOpen ? fileName : null,
      url: !fileId && canOpen ? url : null,
      sharedWith: fileId ? (sharedById.get(fileId) ?? []) : [],
      canOpen: !!fileId && canOpen,
    }));
    return { ...person, documents };
  }

  // ─── List ───────────────────────────────────────────

  async findAll(query: unknown) {
    const filters: any = parseOrThrow(PersonFilterSchema, query, 'Invalid filter parameters');

    // Lo eliminado se ve solo si se pide; la vista de eliminados, solo quien puede eliminar.
    assertDeletedFilterAllowed(filters.deleted, this.tenantContext.getUserRoles(), MANAGEMENT_ROLES);
    const where: any = { ...deletedWhere(filters.deleted) };

    if (filters.fiscalCondition) where.fiscalCondition = filters.fiscalCondition;
    if (filters.externalRef) where.externalRef = filters.externalRef;

    // Cualquiera de los roles o tipos elegidos
    if (filters.role) {
      where.roles = { some: { role: { in: filters.role } } };
    }
    if (filters.personType) where.personType = { in: filters.personType };

    // Cada palabra debe aparecer en el nombre, el apellido, el DNI, el CUIT, el email o el teléfono: así
    // "Juan Pérez" y "Pérez Juan" encuentran a la misma persona. Quien puede leer documentos busca además el DNI y el
    // CUIT por sus dígitos, con o sin guiones, puntos o espacios.
    const words = searchWords(filters.search);
    if (words.length > 0) {
      const documents = await this.canReadDocuments();
      const fields = documents ? PERSON_SEARCH_FIELDS : PERSON_SEARCH_FIELDS_WITHOUT_DOCUMENTS;
      where.AND = words.map((word) => ({
        OR: [
          ...fields.map((field) => ({ [field]: { contains: escapeLike(word), mode: 'insensitive' } })),
          ...(documents ? documentSearchConditions(word) : []),
        ],
      }));
    }

    const skip = (filters.page - 1) * filters.limit;

    const [items, total] = await Promise.all([
      this.prisma.client.person.findMany({
        where,
        include: {
          roles: true,
          bankAccounts: BANK_ACCOUNTS_INCLUDE,
        },
        // Con apellidos repetidos hace falta un desempate estable: sin él, las páginas se repiten o se saltean.
        orderBy: [{ [filters.sortBy]: filters.sortOrder }, { firstName: 'asc' }, { id: 'asc' }],
        skip,
        take: filters.limit,
      }),
      this.prisma.client.person.count({ where }),
    ]);

    return {
      items:
        filters.deleted === 'exclude'
          ? items
          : await withMergedInto(this.prisma.client, await withDeletedBy(this.prisma.client, items)),
      total,
      page: filters.page,
      limit: filters.limit,
      totalPages: Math.ceil(total / filters.limit),
    };
  }

  // ─── Detail ─────────────────────────────────────────

  /**
   * La ficha también existe para una persona eliminada: los históricos (contratos,
   * liquidaciones, ventas) enlazan a ella. `deletedAt` y `deletedBy` la marcan.
   */
  async findOne(id: string) {
    const person = await this.prisma.client.person.findFirst({
      where: { id, ...includeDeleted() },
      include: {
        roles: true,
        documents: { orderBy: { uploadedAt: 'desc' } },
        bankAccounts: BANK_ACCOUNTS_INCLUDE,
      },
    });

    if (!person) {
      throw new NotFoundException({
        error: 'PERSON_NOT_FOUND',
        message: 'Person not found',
      });
    }

    const [marked] = await withMergedInto(this.prisma.client, await withDeletedBy(this.prisma.client, [person]));
    return this.withDocumentViews(marked);
  }

  // ─── Create ─────────────────────────────────────────

  /** Alta de una persona. El 409 por un dato de una persona eliminada no trae su id a quien no puede leer documentos. */
  async create(data: unknown) {
    return hideDocumentOwnerUnlessReadable(() => this.createPerson(data), () => this.canReadDocuments());
  }

  private async createPerson(data: unknown) {
    const validated: any = parseOrThrow(CreatePersonSchema, data, 'Invalid person data');

    const tenantId = this.tenantContext.getTenantId()!;

    const { roles: wantedRoles, acknowledgeDuplicates, ...fields } = validated as Record<string, any>;
    const roles = (wantedRoles ?? []) as PersonRole[];
    const ownFlow = roles.find((role) => !PERSON_CREATE_ROLES.includes(role));
    if (ownFlow) {
      throw new BadRequestException({
        error: 'ROLE_REQUIRES_OWN_FLOW',
        message: `The ${ownFlow} role is assigned from its own screen (provider profile or lead), not when creating a person`,
        role: ownFlow,
      });
    }

    const { rest: body, bank } = splitBankShortcut(fields);
    const rest = pickPersonFields(body);

    await assertCuitAvailable(this.prisma.baseClient, tenantId, rest.cuit);
    const dniWarnings = await assertDniAvailable(this.prisma.baseClient, tenantId, rest, undefined, undefined, await this.canReadDocuments());
    assertAcknowledged([...dniWarnings, ...(await findContactMatches(this.prisma.baseClient, tenantId, rest))], acknowledgeDuplicates);

    let person;
    try {
      // La persona y sus roles en la misma transacción: si el alta falla, no queda ningún rol suelto.
      person = await this.prisma.client.$transaction(async (tx: any) => {
        // El id se define antes: va en los datos asociados del cifrado (CUIT, DNI y cuenta).
        const id = randomUUID();
        const identity = await this.pii.withIdentity(tx, tenantId, id, null, rest);
        const created = await tx.person.create({
          data: {
            ...identity,
            id,
            tenantId,
            bankAccounts: await defaultAccountForCreate(
              this.pii,
              tenantId,
              bank,
              personName(rest as { firstName: string; lastName: string }),
            ),
          } as any,
          select: { id: true },
        });
        for (const role of roles) await ensureRole(tx, created.id, role);
        return tx.person.findFirst({
          where: { id: created.id },
          include: {
            roles: true,
            documents: true,
            bankAccounts: BANK_ACCOUNTS_INCLUDE,
          },
        });
      });
    } catch (err) {
      await rethrowIfDeletedOwnerConflict(err, this.prisma.client.person, rest, DELETED_OWNER_CODES, 'personId');
      rethrowPersonConflict(err, 'person');
    }

    this.logger.log(
      `Person created: personId=${person.id} name=${person.firstName} ${person.lastName} tenantId=${tenantId} roles=${roles.join(',')}`,
    );

    return person;
  }

  // ─── Match ──────────────────────────────────────────

  /**
   * Coincidencias de un alta o un cambio, sin escribir: `blocking` son las personas con el mismo CUIT o DNI (también
   * eliminadas, para ofrecer restaurarlas) y `warnings` las vivas con el mismo correo o teléfono. A quien no puede leer
   * documentos, lo que bloquea no le dice quién es (igual que el 409 del alta).
   */
  async match(data: unknown): Promise<{ blocking: PersonMatch[]; warnings: PersonMatch[] }> {
    const input = parseOrThrow(MatchPersonSchema, data, 'Invalid match data');
    const tenantId = this.tenantContext.getTenantId()!;
    const db = this.prisma.baseClient;
    const readable = await this.canReadDocuments();
    // Quien no lee documentos no puede excluir una ficha: con `excludeId` elegido a gusto, la respuesta confirmaría de
    // quién es un DNI o un CUIT. La web no le manda el guardado (le llega enmascarado), así que no pierde nada.
    const excludeId = readable ? input.excludeId : undefined;
    const dni = await findDniOwners(db, tenantId, identityDniKeys(input), excludeId, input.cuit ?? input.ownCuit, readable);
    const blocking = [...(await findCuitOwners(db, tenantId, input.cuit, excludeId)), ...dni.blocking];
    const warnings = [...dni.warnings, ...(await findContactMatches(db, tenantId, input, input.excludeId))];
    return {
      blocking: readable ? blocking : blocking.map(hideOwner),
      warnings: readable ? warnings : warnings.map((m) => (m.field === 'dni' ? hideOwner(m) : m)),
    };
  }

  // ─── Update ─────────────────────────────────────────

  /** Edición de una persona; el 409 por un dato de una eliminada sigue la misma regla que el alta. */
  async update(id: string, data: unknown) {
    return hideDocumentOwnerUnlessReadable(() => this.updatePerson(id, data), () => this.canReadDocuments());
  }

  private async updatePerson(id: string, data: unknown) {
    const validated: any = parseOrThrow(UpdatePersonSchema, data, 'Invalid person data');
    const existing = await this.prisma.client.person.findFirst({
      where: { id, ...includeDeleted() },
    });

    if (!existing) {
      throw new NotFoundException({
        error: 'PERSON_NOT_FOUND',
        message: 'Person not found',
      });
    }

    // Una persona eliminada se ve en su ficha pero no se edita: 409 claro en lugar de 404.
    assertNotDeleted(existing, 'person');
    guardBlindDocumentWrites(validated, existing, await this.canReadDocuments());

    const { acknowledgeDuplicates, ...fields } = validated as Record<string, any>;
    const { rest: body, bank } = splitBankShortcut(fields);
    // El atajo bancario solo vale al crear la persona. Al editar, las cuentas se tocan una
    // por una en `/persons/:id/bank-accounts`: así un guardado de la ficha no puede crear,
    // duplicar ni pisar una cuenta.
    if (bank) {
      throw new BadRequestException({
        error: 'BANK_FIELDS_NOT_ON_UPDATE',
        message: 'Bank fields are only accepted when creating a person; use /persons/:id/bank-accounts',
      });
    }
    const wanted = pickPersonFields(body);

    await assertCuitAvailable(this.prisma.baseClient, existing.tenantId, wanted.cuit, id, existing.cuit);
    const dniWarnings = await assertDniAvailable(this.prisma.baseClient, existing.tenantId, { ...existing, ...wanted }, id, existing, await this.canReadDocuments());
    // Solo se advierte por el correo o el teléfono que cambia: guardar la ficha con uno compartido de antes no pregunta.
    const contact = changedContact(wanted, existing);
    assertAcknowledged(
      [...dniWarnings, ...(await findContactMatches(this.prisma.baseClient, existing.tenantId, contact, id))],
      acknowledgeDuplicates,
    );
    const rest = withoutUnchangedCuit(wanted, existing.cuit);

    let updated;
    try {
      updated = await this.prisma.client.$transaction(async (tx: any) => {
        // Lo que la edición no trae (el CUIT o el tipo al cambiar solo el DNI) se toma de la ficha actual.
        const current = await this.pii.lockedIdentity(tx, id, existing, rest);
        const data = await this.pii.withIdentity(tx, existing.tenantId, id, current, rest);
        return tx.person.update({
          where: { id },
          data,
          include: {
            roles: true,
            documents: true,
          },
        });
      });
    } catch (err) {
      await rethrowIfDeletedOwnerConflict(err, this.prisma.client.person, rest, DELETED_OWNER_CODES, 'personId');
      rethrowPersonConflict(err, 'person');
    }

    updated = await this.prisma.client.person.findFirstOrThrow({
      where: { id },
      include: {
        roles: true,
        documents: true,
        bankAccounts: BANK_ACCOUNTS_INCLUDE,
      },
    });

    this.logger.log(`Person updated: personId=${id}`);

    return this.withDocumentViews(updated);
  }

  // ─── Soft Delete ────────────────────────────────────

  async softDelete(id: string) {
    const existing = await this.prisma.client.person.findFirst({
      where: { id },
    });

    if (!existing) {
      throw new NotFoundException({
        error: 'PERSON_NOT_FOUND',
        message: 'Person not found',
      });
    }

    // La comprobación y la baja van en la misma transacción.
    const userId = this.tenantContext.getUserId();
    const { person: deleted, leadsDeleted } = await this.prisma.client.$transaction(async (tx: any) => {
      await lockForRemoval(tx, 'persons', existing.tenantId, id);
      await assertPersonRemovable(tx, id);
      return softDeletePerson(tx, id, userId, this.audit);
    });

    this.logger.log(`Person soft-deleted: personId=${id} leadsDeleted=${leadsDeleted}`);

    return deleted;
  }

  // ─── Restore ────────────────────────────────────────

  /**
   * Restaura una persona eliminada y lo que cayó con ella (ver `restorePersonInTx`). Devuelve la ficha al día y
   * el resumen de lo que volvió y lo que no.
   */
  async restore(id: string) {
    const tenantId = this.tenantContext.getTenantId()!;
    // A quien no lee documentos, ni el 409 por el CUIT de otra viva ni el aviso del DNI repetido le dicen quién es.
    const summary = await hideDocumentOwnerUnlessReadable(
      () =>
        this.prisma.client.$transaction(async (tx: any) =>
          restorePersonInTx(tx, this.audit, { tenantId, userId: this.tenantContext.getUserId() }, id),
        ),
      () => this.canReadDocuments(),
    );
    this.logger.log(
      `Person restored: personId=${id} leadsRestored=${summary.leadsRestored.length} profileRestored=${summary.providerProfileRestored}`,
    );
    return { ...dniTwinForReader(summary, await this.canReadDocuments()), person: await this.findOne(id) };
  }

  // ─── Role Management ───────────────────────────────

  async assignRole(personId: string, data: unknown) {
    const validated: any = parseOrThrow(AssignPersonRoleSchema, data, 'Invalid role data');

    // Check person exists
    const person = await this.prisma.client.person.findFirst({
      where: { id: personId, ...includeDeleted() },
    });

    if (!person) {
      throw new NotFoundException({
        error: 'PERSON_NOT_FOUND',
        message: 'Person not found',
      });
    }
    assertNotDeleted(person, 'person');

    // Check if role already assigned (unique constraint would catch it, but give a better error)
    const existing = await this.prisma.client.personRoleAssignment.findFirst({
      where: { personId, role: validated.role },
    });

    if (existing) {
      throw new BadRequestException({
        error: 'ROLE_ALREADY_ASSIGNED', params: { role: validated.role },
        message: `Person already has the ${validated.role} role`,
      });
    }

    const tenantId = this.tenantContext.getTenantId()!;

    // La asignación de rol es solo la etiqueta; la propiedad de un propietario
    // vive en PropertyOwnership y `propertyId` de la asignación ya no se escribe.
    const assignment = await this.prisma.client.$transaction(async (tx: any) => {
      const created = await ensureRole(tx, personId, validated.role, {
        guarantorForPersonId: validated.guarantorForPersonId ?? null,
      });
      if (validated.role === PersonRole.Propietario && validated.propertyId) {
        // También entre lo eliminado: así el error es PROPERTY_INACTIVE y no un 404.
        const property = await tx.property.findFirst({ where: { id: validated.propertyId, ...includeDeleted() } });
        if (!property) {
          throw new BadRequestException({
            error: 'PROPERTY_NOT_FOUND',
            message: `Property ${validated.propertyId} not found`,
          });
        }
        await assertPropertyActive(tx, validated.propertyId);
        await assertPersonsActive(tx, [personId]);
        await tx.propertyOwnership.create({
          data: { tenantId, propertyId: validated.propertyId, personId },
        });
      }
      return created;
    });

    this.logger.log(
      `Role assigned: personId=${personId} role=${validated.role}`,
    );

    return assignment;
  }

  async removeRole(personId: string, roleId: string) {
    const assignment = await this.prisma.client.personRoleAssignment.findFirst({
      where: { id: roleId, personId },
    });

    if (!assignment) {
      throw new NotFoundException({
        error: 'ROLE_ASSIGNMENT_NOT_FOUND',
        message: 'Role assignment not found',
      });
    }

    // Dejar de ser proveedor es la misma baja que `DELETE /providers/:id`: mismos bloqueos y misma auditoría.
    if (assignment.role === PersonRole.Proveedor) {
      const person = await this.prisma.client.person.findFirst({
        where: { id: personId },
        include: { providerProfile: true, roles: true },
      });
      const profileAlive = !!person?.providerProfile && !person.providerProfile.deletedAt;
      if (!profileAlive) {
        // Rol suelto, sin perfil vivo (dato anterior o rol agregado a mano): solo se quita el rol, con auditoría.
        await this.prisma.client.$transaction(async (tx: any) => {
          await lockForRemoval(tx, 'persons', this.tenantContext.getTenantId()!, personId);
          const removed = await tx.personRoleAssignment.update({
            where: { id: roleId },
            data: softDeleteData(this.tenantContext.getUserId()),
          });
          await this.audit.record(tx, {
            action: 'DELETE',
            entity: 'PersonRoleAssignment',
            entityId: roleId,
            before: auditJson(assignment),
            after: auditJson(removed),
            metadata: { operation: 'provider-role-without-profile', personId },
          });
        });
        return { deleted: true };
      }
      await removeProvider(
        this.prisma,
        this.audit,
        { tenantId: this.tenantContext.getTenantId()!, userId: this.tenantContext.getUserId() },
        personId,
        // Desde la ficha de la persona nunca se elimina a la persona: con Proveedor como único rol, 409.
        { profileOnly: true },
      );
      return { deleted: true };
    }

    // Quitar cualquier otro rol también bloquea antes la fila de la persona: una quita simultánea de Proveedor
    // recalcula sus roles con esta ya confirmada. Es una eliminación lógica (ADR-0020): la fila queda con quién y
    // cuándo, y asignar otra vez el rol la reactiva. El rol es la etiqueta de la persona: los contratos vigentes donde
    // figura no dependen de él y no cambian; sumarla a uno nuevo con ese rol sí lo exige.
    await this.prisma.client.$transaction(async (tx: any) => {
      await lockForRemoval(tx, 'persons', this.tenantContext.getTenantId()!, personId);
      await tx.personRoleAssignment.update({
        where: { id: roleId },
        data: softDeleteData(this.tenantContext.getUserId()),
      });
    });

    this.logger.log(
      `Role removed: personId=${personId} roleId=${roleId} role=${assignment.role}`,
    );

    return { deleted: true };
  }

  // ─── Documents ──────────────────────────────────────

  /**
   * Sube un documento de una persona (ADR-0024): el contenido se guarda cifrado en el almacén de archivos, sin
   * miniatura y sin dirección pública; la fila guarda el tipo y el vínculo al archivo. El tipo sale del contenido
   * (imagen o PDF reales, nunca el declarado) y las imágenes se recodifican. Un PDF entra salvo que
   * `FILES_PDF_UPLOADS=off`; con eso, 400 `PDF_UPLOADS_DISABLED`.
   * `fields` trae `kind` (obligatorio) y `sharedWith`; compartir con el portal exige poder abrir los archivos.
   */
  async uploadDocument(
    personId: string,
    file: { buffer: Buffer; mimetype: string; originalname: string },
    fields: unknown = {},
  ) {
    const input = parseOrThrow(UploadPersonDocumentSchema, fields ?? {}, 'Invalid document data');
    const person = await this.prisma.client.person.findFirst({
      where: { id: personId, ...includeDeleted() },
    });

    if (!person) {
      throw new NotFoundException({
        error: 'PERSON_NOT_FOUND',
        message: 'Person not found',
      });
    }
    assertNotDeleted(person, 'person');
    if (input.sharedWith.length) await this.assertCanShare();
    if (isPdf(file.buffer) && !pdfUploadsEnabled()) {
      throw new BadRequestException({
        error: 'PDF_UPLOADS_DISABLED',
        message: 'Los PDF están desactivados: subí una imagen del documento.',
      });
    }

    const tenantId = this.tenantContext.getTenantId()!;
    const stored = await this.files.store({
      purpose: 'PersonDocument',
      ownerId: personId,
      content: file.buffer,
      originalName: file.originalname,
      sharedWith: input.sharedWith,
    });
    try {
      const saved = await this.prisma.client.storedFile.findFirstOrThrow({
        where: { id: stored.id },
        select: { mimeType: true, sizeBytes: true },
      });
      const doc = await this.prisma.client.personDocument.create({
        data: {
          personId,
          tenantId,
          fileId: stored.id,
          kind: input.kind,
          // El nombre original va cifrado en el archivo: la fila no lo guarda.
          fileName: '',
          mimeType: saved.mimeType,
          sizeBytes: saved.sizeBytes,
        },
      });
      this.logger.log(`Document uploaded: personId=${personId} docId=${doc.id} kind=${input.kind}`);
      return { ...doc, fileId: stored.id, fileName: null, url: null, sharedWith: input.sharedWith, canOpen: await this.canOpenFiles() };
    } catch (err) {
      // El archivo quedó guardado pero la fila no: se retira para que no quede un objeto sin dueño.
      await this.files.remove(stored.id).catch(() => this.logger.warn(`Quedó un archivo sin documento (archivo=${stored.id})`));
      throw err;
    }
  }

  /** Cambia el tipo o con quién se comparte un documento. Un documento anterior al almacén solo cambia de tipo. */
  async updateDocument(personId: string, docId: string, body: unknown) {
    const input = parseOrThrow(UpdatePersonDocumentSchema, body, 'Invalid document data');
    const person = await this.prisma.client.person.findFirst({ where: { id: personId, ...includeDeleted() } });
    if (!person) {
      throw new NotFoundException({ error: 'PERSON_NOT_FOUND', message: 'Person not found' });
    }
    assertNotDeleted(person, 'person');
    const doc = await this.prisma.client.personDocument.findFirst({ where: { id: docId, personId } });
    if (!doc) {
      throw new NotFoundException({ error: 'DOCUMENT_NOT_FOUND', message: 'Document not found' });
    }
    if (input.sharedWith !== undefined) {
      if (!doc.fileId) {
        throw new ConflictException({
          error: 'DOCUMENT_NOT_SHAREABLE',
          message: 'Este documento todavía no está en el almacén cifrado: no se puede compartir.',
        });
      }
      await this.assertCanShare();
      await this.files.setSharedWith(doc.fileId, input.sharedWith);
    }
    if (input.kind !== undefined && input.kind !== doc.kind) {
      await this.prisma.client.personDocument.update({ where: { id: docId }, data: { kind: input.kind } });
    }
    this.logger.log(`Document updated: personId=${personId} docId=${docId}`);
    const [view] = (await this.withDocumentViews({ deletedAt: null, documents: [await this.prisma.client.personDocument.findFirstOrThrow({ where: { id: docId } })] })).documents!;
    return view;
  }

  /** Compartir un documento con el portal lo expone a otra persona: quien no puede abrir los archivos no lo decide. */
  private async assertCanShare(): Promise<void> {
    if (await this.canOpenFiles()) return;
    throw new ForbiddenException({
      error: 'READ_FORBIDDEN',
      params: { resource: 'persons.files' },
      message: 'Tu rol no tiene acceso de lectura a persons.files',
      resource: 'persons.files',
    });
  }

  async deleteDocument(personId: string, docId: string) {
    const person = await this.prisma.client.person.findFirst({ where: { id: personId, ...includeDeleted() } });
    if (!person) {
      throw new NotFoundException({ error: 'PERSON_NOT_FOUND', message: 'Person not found' });
    }
    assertNotDeleted(person, 'person');
    const doc = await this.prisma.client.personDocument.findFirst({
      where: { id: docId, personId },
    });

    if (!doc) {
      throw new NotFoundException({
        error: 'DOCUMENT_NOT_FOUND',
        message: 'Document not found',
      });
    }

    if (doc.fileId) {
      // Primero la fila: sin ella el archivo ya no se abre; después se lo marca eliminado (el objeto queda hasta la purga).
      // Todo en una transacción: si la marca falla, la fila vuelve y no se pierde la fila `Delete` del registro.
      const fileId = doc.fileId;
      await this.prisma.client.$transaction(async (tx) => {
        await tx.personDocument.delete({ where: { id: docId } });
        await this.files.remove(fileId, tx);
      });
      this.logger.log(`Document deleted: personId=${personId} docId=${docId}`);
      return { deleted: true };
    }

    // Fila anterior al almacén: se limpia el objeto en claro como hasta ahora.
    const tenantId = this.tenantContext.getTenantId()!;

    // Best-effort S3 cleanup. La clave sale de la URL guardada del documento: los subidos antes
    // de que la clave dejara de depender del nombre pueden tener una clave que no se puede
    // reconstruir (por ejemplo, con `./properties/x`), y ese objeto no puede quedar sin borrar.
    const docPrefix = `${tenantId}/persons/${personId}/${docId}`;
    const keys = new Set<string>();
    const storedKey = doc.url ? this.s3.keyFromObjectUrl(doc.url) : null;
    const ownsKey = (key: string) =>
      (key === docPrefix || key.startsWith(`${docPrefix}.`) || key.startsWith(`${docPrefix}/`)) &&
      !key.split('/').includes('..');
    if (storedKey && ownsKey(storedKey)) {
      keys.add(storedKey);
      if (storedKey.endsWith('/original.jpg')) keys.add(`${storedKey.slice(0, -'original.jpg'.length)}thumb.jpg`);
    } else if (doc.url) {
      this.logger.warn(`Document ${docId}: stored URL is not under its own prefix; not used to delete objects`);
    }
    keys.add(doc.mimeType.startsWith('image/') ? `${docPrefix}/original.jpg` : `${docPrefix}.pdf`);
    if (doc.mimeType.startsWith('image/')) keys.add(`${docPrefix}/thumb.jpg`);
    await Promise.all([...keys].map((key) => this.s3.delete(key)));

    await this.prisma.client.personDocument.delete({
      where: { id: docId },
    });

    this.logger.log(
      `Document deleted: personId=${personId} docId=${docId}`,
    );

    return { deleted: true };
  }

  // ─── Invitaciones al portal ─────────────────────────

  /**
   * Crea una invitación al portal para un inquilino. Devuelve el token con el
   * que la persona define su contraseña; vence a los 7 días. Las invitaciones
   * pendientes anteriores de la persona vencen en ese momento: solo la última sirve.
   */
  async createPortalInvitation(personId: string) {
    const person = await this.prisma.client.person.findFirst({
      where: { id: personId, ...includeDeleted() },
    });

    if (!person) {
      throw new NotFoundException({
        error: 'PERSON_NOT_FOUND',
        message: 'Person not found',
      });
    }
    assertNotDeleted(person, 'person');

    if (!person.email) {
      throw new BadRequestException({
        error: 'PERSON_NO_EMAIL',
        message: 'Person must have an email address to receive a portal invitation',
      });
    }

    const tenantId = this.tenantContext.getTenantId()!;
    const userId = this.tenantContext.getUserId()!;
    const token = crypto.randomUUID();
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    // Una invitación nueva deja sin efecto las pendientes anteriores de la persona, en la misma transacción y con la
    // persona bloqueada: dos invitaciones a la vez no quedan las dos vivas.
    const invitation = await this.prisma.baseClient.$transaction(async (tx: any) => {
      await tx.$queryRaw`
        -- incluye eliminados: bloqueo por id de la persona ya validada arriba (viva); solo ordena las invitaciones.
        SELECT id FROM persons WHERE id = ${personId} AND "tenantId" = ${tenantId} FOR UPDATE`;
      const now = new Date();
      await tx.portalInvitation.updateMany({
        where: { personId, acceptedAt: null, expiresAt: { gt: now } },
        data: { expiresAt: now },
      });
      return tx.portalInvitation.create({
        data: {
          personId,
          tenantId,
          invitedByUserId: userId,
          token,
          expiresAt,
        },
      });
    });

    this.logger.log(
      `Portal invitation created: personId=${personId} invitationId=${invitation.id} invitedBy=${userId}`,
    );

    return {
      id: invitation.id,
      personId,
      token: invitation.token,
      expiresAt: invitation.expiresAt,
    };
  }

  /** El acceso de la persona al portal de inquilinos: si tiene, si está activo y cuándo ingresó por última vez. Nada secreto. */
  async getPortalAccess(personId: string) {
    const tenantId = this.tenantContext.getTenantId()!;
    const person = await this.prisma.client.person.findFirst({ where: { id: personId, ...includeDeleted() }, select: { id: true } });
    if (!person) throw new NotFoundException({ error: 'PERSON_NOT_FOUND', message: 'Person not found' });
    const credential = await this.prisma.baseClient.inquilinoCredential.findFirst({
      where: { personId, tenantId },
      select: { isActive: true, lastLoginAt: true },
    });
    return { personId, hasAccess: Boolean(credential), isActive: credential?.isActive ?? false, lastLoginAt: credential?.lastLoginAt ?? null };
  }

  /**
   * Desactiva el acceso de la persona al portal de inquilinos (nada se borra): no puede volver a ingresar y sus sesiones
   * abiertas se revocan. Es lo que pide la unión de dos personas que tienen las dos su acceso (409 `MERGE_PORTAL_CREDENTIALS`).
   * Con auditoría; repetirlo no cambia nada.
   */
  async deactivatePortalAccess(personId: string) {
    const tenantId = this.tenantContext.getTenantId()!;
    const person = await this.prisma.client.person.findFirst({ where: { id: personId }, select: { id: true } });
    if (!person) throw new NotFoundException({ error: 'PERSON_NOT_FOUND', message: 'Person not found' });
    return this.prisma.client.$transaction(async (tx: any) => {
      const credential = await tx.inquilinoCredential.findFirst({ where: { personId, tenantId }, select: { id: true, isActive: true } });
      if (!credential) throw new NotFoundException({ error: 'PORTAL_ACCESS_NOT_FOUND', message: 'The person has no portal access' });
      if (!credential.isActive) return { personId, isActive: false, revokedSessions: 0 };
      await tx.inquilinoCredential.update({ where: { id: credential.id }, data: { isActive: false } });
      // Revocar en bloque también vence: la gracia del refresco no devuelve una sesión a un token así.
      const revoked = { count: await revokePortalSessions(tx, { personId, tenantId }) };
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'InquilinoCredential',
        entityId: credential.id,
        before: { isActive: true },
        after: { isActive: false },
        metadata: { operation: 'portal-access-deactivate', personId, revokedSessions: revoked.count },
      });
      return { personId, isActive: false, revokedSessions: revoked.count };
    });
  }
}
