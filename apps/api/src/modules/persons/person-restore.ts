import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { personName } from '@realfy/shared';
import { AuditService } from '../../common/audit/audit.service';
import { lockForRemoval } from '../../common/errors/assert-person-removable';
import { includeDeleted, onlyDeleted, restoreData } from '../../common/prisma/soft-delete';

/** Por qué un interesado de la persona no volvió con ella. */
export type LeadNotRestoredReason = 'deleted-separately';

/** Lo que devuelve la restauración de una persona: qué volvió y qué no. */
export interface PersonRestoreSummary {
  personId: string;
  /** Interesados que habían caído con la persona (`deletedVia`) y volvieron. */
  leadsRestored: Array<{ id: string }>;
  /** Interesados de la persona que siguen eliminados, con el motivo. */
  leadsNotRestored: Array<{ id: string; reason: LeadNotRestoredReason }>;
  /** El perfil de proveedor que había caído con la persona (misma `deletedAt`) volvió. */
  providerProfileRestored: boolean;
  /** El perfil volvió pausado (la pausa no se toca al eliminar ni al restaurar). */
  providerProfilePaused: boolean;
  /**
   * El acceso al portal no vuelve solo: la credencial sigue inactiva y las invitaciones vencidas no se
   * reactivan. `needs-invite` si la persona tenía credencial o invitaciones; `none` si nunca tuvo.
   */
  portalAccess: 'needs-invite' | 'none';
}

/** Lo que se guarda de la persona en la auditoría de la restauración: sin documento, cuentas ni contacto. */
function snapshot(person: { id: string; deletedAt: Date | null; deletedById: string | null; isActive: boolean }) {
  return { id: person.id, deletedAt: person.deletedAt, deletedById: person.deletedById, isActive: person.isActive };
}

const notDeleted = (personId: string) =>
  new ConflictException({
    error: 'PERSON_NOT_DELETED',
    message: 'La persona no está eliminada: no hay nada que restaurar.',
    personId,
  });

/**
 * Otra persona viva de la inmobiliaria ya usa el CUIT o el DNI de la que se quiere restaurar (por ejemplo,
 * cargada antes de que el alta mirara a las eliminadas, o con el número escrito de otra forma). No se
 * restaura nada: primero hay que resolver el duplicado (unirlas o corregir el dato).
 */
async function assertNoLiveTwin(
  tx: any,
  tenantId: string,
  person: { id: string; cuit: string | null; dni: string | null },
): Promise<void> {
  const cuit = (person.cuit ?? '').replace(/\D/g, '');
  const dni = (person.dni ?? '').replace(/\D/g, '');
  if (!cuit && !dni) return;
  const rows: Array<{ id: string; firstName: string; lastName: string; field: 'cuit' | 'dni' }> = await tx.$queryRaw(Prisma.sql`
    SELECT id, "firstName", "lastName",
           CASE WHEN ${cuit} <> '' AND regexp_replace(coalesce(cuit, ''), '[^0-9]', '', 'g') = ${cuit} THEN 'cuit' ELSE 'dni' END AS field
    FROM persons
    WHERE "tenantId" = ${tenantId}
      AND id <> ${person.id}
      AND "deletedAt" IS NULL
      AND (
        (${cuit} <> '' AND regexp_replace(coalesce(cuit, ''), '[^0-9]', '', 'g') = ${cuit})
        OR (${dni} <> '' AND regexp_replace(coalesce(dni, ''), '[^0-9]', '', 'g') = ${dni})
      )
    ORDER BY (CASE WHEN ${cuit} <> '' AND regexp_replace(coalesce(cuit, ''), '[^0-9]', '', 'g') = ${cuit} THEN 0 ELSE 1 END), id
    LIMIT 1`);
  if (rows.length === 0) return;
  const twin = rows[0];
  throw new ConflictException({
    error: 'PERSON_RESTORE_CONFLICT',
    message:
      twin.field === 'cuit'
        ? 'Otra persona activa ya tiene ese CUIT: resolvé el duplicado antes de restaurar.'
        : 'Otra persona activa ya tiene ese DNI: resolvé el duplicado antes de restaurar.',
    field: twin.field,
    conflictingPerson: { id: twin.id, name: personName(twin) },
  });
}

/**
 * Restaura una persona eliminada (ADR-0020) dentro de la transacción que recibe, y con ella exactamente lo
 * que cayó por su baja (`softDeletePerson`):
 *
 * - la persona vuelve viva (`deletedAt`, `deletedById` en nulo y, por la escritura doble, `isActive = true`;
 *   si no, la reparación del arranque la volvería a dar por eliminada);
 * - su perfil de proveedor vuelve si su `deletedAt` es el de la persona (cayó con ella). Uno dado de baja antes
 *   (dejó de ser proveedor con otra fecha) sigue de baja, salvo que quien llama lo pida (`restoreProfile:
 *   'always'`, la restauración de un proveedor). La pausa del perfil no se toca;
 * - sus interesados con `deletedVia` = la persona vuelven; los que se habían eliminado por separado no, y se
 *   informan;
 * - el acceso al portal NO vuelve: la credencial sigue inactiva y las invitaciones vencidas no se reactivan.
 *   Hay que volver a invitarla.
 *
 * Bloquea primero la fila de la persona (FOR UPDATE, el mismo bloqueo y en el mismo orden que la baja): una baja,
 * otra restauración o un vínculo nuevo simultáneos esperan, y la lectura que sigue ya ve lo confirmado. Así dos
 * clics seguidos no restauran dos veces: el segundo ve a la persona viva y responde 409 `PERSON_NOT_DELETED`.
 *
 * No restaura una persona unida con otra (409 `PERSON_MERGED`) ni una cuyo CUIT o DNI ya usa otra persona viva
 * (409 `PERSON_RESTORE_CONFLICT`). Otra inmobiliaria: 404.
 */
export async function restorePersonInTx(
  tx: any,
  audit: AuditService,
  ids: { tenantId: string; userId: string | null | undefined },
  personId: string,
  options: { restoreProfile?: 'same-date' | 'always'; operation?: string } = {},
): Promise<PersonRestoreSummary> {
  await lockForRemoval(tx, 'persons', ids.tenantId, personId);
  const person = await tx.person.findFirst({
    where: { id: personId, ...includeDeleted() },
    include: { providerProfile: true },
  });
  if (!person) throw new NotFoundException({ error: 'PERSON_NOT_FOUND', message: 'Person not found' });
  if (!person.deletedAt) throw notDeleted(personId);
  if (person.mergedIntoId) {
    const into = await tx.person.findFirst({
      where: { id: person.mergedIntoId, ...includeDeleted() },
      select: { id: true, firstName: true, lastName: true },
    });
    throw new ConflictException({
      error: 'PERSON_MERGED',
      message: 'La persona se unió con otra: no se restaura. Sus datos están en la persona con la que se unió.',
      mergedIntoId: person.mergedIntoId,
      mergedInto: into ? { id: into.id, name: personName(into) } : null,
    });
  }
  await assertNoLiveTwin(tx, ids.tenantId, person);

  try {
    await tx.person.update({ where: { id: personId, ...includeDeleted() }, data: { ...restoreData(), isActive: true } });
  } catch (err) {
    // Defensa: el alta ya bloquea el CUIT y la referencia de una persona eliminada, así que esto no debería pasar.
    if ((err as { code?: string })?.code === 'P2002') {
      throw new ConflictException({
        error: 'RESTORE_CONFLICT',
        message: 'Otro registro activo ya usa un dato único de esta persona.',
        field: (err as { meta?: { target?: unknown } }).meta?.target ?? null,
      });
    }
    throw err;
  }

  // Perfil de proveedor: vuelve el que cayó con ella (misma fecha), o siempre si lo pide la restauración del proveedor.
  const profile = person.providerProfile;
  const profileFell =
    !!profile?.deletedAt &&
    (options.restoreProfile === 'always' || profile.deletedAt.getTime() === person.deletedAt.getTime());
  if (profileFell) {
    await tx.providerProfile.update({ where: { id: profile.id, ...includeDeleted() }, data: restoreData() });
  }

  // Interesados: vuelven los que arrastró la baja de la persona; los demás eliminados se informan.
  const deletedLeads: Array<{ id: string; deletedVia: string | null }> = await tx.lead.findMany({
    where: { personId, ...onlyDeleted() },
    select: { id: true, deletedVia: true },
    orderBy: { id: 'asc' },
  });
  const dragged = deletedLeads.filter((l) => l.deletedVia === personId);
  const separate = deletedLeads.filter((l) => l.deletedVia !== personId);
  if (dragged.length > 0) {
    await tx.lead.updateMany({
      where: { id: { in: dragged.map((l) => l.id) }, ...onlyDeleted() },
      data: { ...restoreData({ clearVia: true }), isActive: true },
    });
  }

  const [credential, invitations] = await Promise.all([
    tx.inquilinoCredential.findFirst({ where: { personId }, select: { id: true } }),
    tx.portalInvitation.count({ where: { personId } }),
  ]);

  const summary: PersonRestoreSummary = {
    personId,
    leadsRestored: dragged.map((l) => ({ id: l.id })),
    leadsNotRestored: separate.map((l) => ({ id: l.id, reason: 'deleted-separately' as const })),
    providerProfileRestored: profileFell,
    providerProfilePaused: profileFell ? profile.isActive === false : false,
    portalAccess: credential || invitations > 0 ? 'needs-invite' : 'none',
  };

  await audit.record(tx, {
    action: 'UPDATE',
    entity: 'Person',
    entityId: personId,
    before: snapshot(person),
    after: { id: personId, deletedAt: null, deletedById: null, isActive: true },
    metadata: {
      operation: options.operation ?? 'persons.restore',
      leadsRestored: summary.leadsRestored.map((l) => l.id),
      leadsNotRestored: summary.leadsNotRestored,
      providerProfileId: profileFell ? profile.id : null,
      portalAccess: summary.portalAccess,
    },
  });
  return summary;
}
