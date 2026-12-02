import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PersonRole, personName } from '@realfy/shared';
import { AuditService } from '../../common/audit/audit.service';
import { lockForRemoval } from '../../common/errors/assert-person-removable';
import { includeDeleted, onlyDeleted, restoreData } from '../../common/prisma/soft-delete';
import { lockCuitIndex } from './person-write';
import { lockLivePipeline } from '../pipelines/pipeline-lock';
import { byCode } from '../../common/compare';

/**
 * Por qué un interesado de la persona no volvió con ella: se había eliminado por separado, o su embudo se eliminó
 * después (un embudo se elimina con interesados eliminados adentro, ADR-0020).
 */
export type LeadNotRestoredReason = 'deleted-separately' | 'pipeline-deleted';

/** Lo que devuelve la restauración de una persona: qué volvió y qué no. */
export interface PersonRestoreSummary {
  personId: string;
  /**
   * Interesados que habían caído con la persona (`deletedVia`) y volvieron. `stageChanged`: su etapa se había
   * eliminado y volvió en la etapa por defecto de su embudo.
   */
  leadsRestored: Array<{ id: string; stageChanged?: true }>;
  /** Interesados de la persona que siguen eliminados, con el motivo. */
  leadsNotRestored: Array<{ id: string; reason: LeadNotRestoredReason }>;
  /** La persona vuelve como proveedor: su perfil volvió y tiene el rol `Proveedor`. */
  providerProfileRestored: boolean;
  /** El perfil volvió pausado (la pausa no se toca al eliminar ni al restaurar). */
  providerProfilePaused: boolean;
  /**
   * El acceso al portal no vuelve solo: la credencial sigue inactiva y las invitaciones vencidas no se
   * reactivan. `needs-invite` si la persona tenía credencial o invitaciones; `none` si nunca tuvo.
   */
  portalAccess: 'needs-invite' | 'none';
  /**
   * Otra persona viva con el mismo DNI (comparado por dígitos, desde seis). El DNI no es único, así que no impide
   * restaurar: se informa para revisar si son la misma persona y unirlas.
   */
  dniTwin: { id: string; name: string } | null;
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
 * La nota que deja la unión de personas: «Unida con {apellido}, {nombre} ({id}) el {aaaa-mm-dd}». Las uniones
 * anteriores a `mergedIntoId` solo dejaron la nota; con este formato exacto se sabe con quién se unió.
 */
const MERGE_NOTE = /^Unida con .+ \(([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\) el \d{4}-\d{2}-\d{2}$/m;

/** Con quién se unió la persona: `mergedIntoId` o, en una unión anterior a ese campo, la nota de la unión. */
export function mergedIntoOf(person: { mergedIntoId?: string | null; notes?: string | null }): string | null {
  return person.mergedIntoId ?? MERGE_NOTE.exec(person.notes ?? '')?.[1] ?? null;
}

type TwinRow = { id: string; firstName: string; lastName: string };

/** Otra persona viva de la inmobiliaria con el mismo índice ciego de CUIT (`cuitBidx`) o de DNI (`dniBidx`), o `null`. */
async function liveTwin(tx: any, tenantId: string, personId: string, field: 'cuit' | 'dni', index: string | null): Promise<TwinRow | null> {
  if (!index) return null;
  const rows: TwinRow[] =
    field === 'cuit'
      ? await tx.$queryRaw(Prisma.sql`
          SELECT id, "firstName", "lastName" FROM persons
          WHERE "tenantId" = ${tenantId} AND id <> ${personId} AND "deletedAt" IS NULL AND "cuitBidx" = ${index}
          ORDER BY id LIMIT 1`)
      : await tx.$queryRaw(Prisma.sql`
          SELECT id, "firstName", "lastName" FROM persons
          WHERE "tenantId" = ${tenantId} AND id <> ${personId} AND "deletedAt" IS NULL AND "dniBidx" = ${index}
          ORDER BY id LIMIT 1`);
  return rows[0] ?? null;
}

/**
 * Otra persona viva ya tiene el CUIT de la que se quiere restaurar (por ejemplo, cargada antes de que el alta mirara a
 * las eliminadas, o con el número escrito de otra forma). El CUIT es único: no se restaura nada. La unión no acepta
 * a una persona eliminada, así que el camino es corregir el CUIT que esté mal o, si es la misma persona, quitárselo
 * a la viva, restaurar y unirlas después.
 */
function cuitConflict(twin: TwinRow): ConflictException {
  const name = personName(twin);
  return new ConflictException({
    error: 'PERSON_RESTORE_CONFLICT',
    message:
      `${name} ya tiene ese CUIT. Si es otra persona, corregí el CUIT que esté mal; si es la misma, quitale el CUIT ` +
      `a ${name} desde su ficha, restaurá esta y uní las dos desde Calidad de datos.`,
    field: 'cuit',
    conflictingPerson: { id: twin.id, name },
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
 *   'always'`: la restauración de un proveedor que conserva el rol). La pausa del perfil y los roles no se tocan;
 * - sus interesados con `deletedVia` = la persona vuelven; los que se habían eliminado por separado no, y se
 *   informan. Tampoco los de un embudo eliminado después (`pipeline-deleted`); uno en una etapa eliminada de un
 *   embudo vivo vuelve en la etapa por defecto, como en la restauración de un interesado;
 * - el acceso al portal NO vuelve: la credencial sigue inactiva y las invitaciones vencidas no se reactivan.
 *   Hay que volver a invitarla.
 *
 * Bloquea primero la fila de la persona (FOR UPDATE, el mismo bloqueo y en el mismo orden que la baja): una baja,
 * otra restauración o un vínculo nuevo simultáneos esperan, y la lectura que sigue ya ve lo confirmado. Así dos
 * clics seguidos no restauran dos veces: el segundo ve a la persona viva y responde 409 `PERSON_NOT_DELETED`.
 * Después toma el bloqueo de aviso de los dígitos de su CUIT ({@link lockCuitIndex}) antes de buscar a otra viva con
 * él: dos restauraciones de dos fichas eliminadas con el mismo CUIT se turnan y la segunda responde 409. Antes de
 * tocar a los interesados toma vivo (FOR SHARE) cada embudo de los arrastrados, en orden de id: el orden persona →
 * embudos → interesados, el mismo de la restauración de un interesado; la baja de un embudo o de una etapa a la vez
 * espera, o la restauración la espera a ella y ve el embudo eliminado.
 *
 * No restaura una persona unida con otra (409 `PERSON_MERGED`, también si solo lo dice la nota de una unión
 * anterior a `mergedIntoId`) ni una cuyo CUIT ya usa otra persona viva (409 `PERSON_RESTORE_CONFLICT`). Un DNI
 * repetido no impide restaurar: se informa en `dniTwin`. Otra inmobiliaria: 404.
 */
export async function restorePersonInTx(
  tx: any,
  audit: AuditService,
  ids: { tenantId: string; userId: string | null | undefined },
  personId: string,
  options: { restoreProfile?: 'same-date' | 'always'; operation?: string } = {},
): Promise<PersonRestoreSummary> {
  const operation = options.operation ?? 'persons.restore';
  await lockForRemoval(tx, 'persons', ids.tenantId, personId);
  const person = await tx.person.findFirst({
    where: { id: personId, ...includeDeleted() },
    include: { providerProfile: true, roles: { select: { role: true } } },
  });
  if (!person) throw new NotFoundException({ error: 'PERSON_NOT_FOUND', message: 'Person not found' });
  if (!person.deletedAt) throw notDeleted(personId);
  // Una ficha suprimida a pedido de su titular (Ley 25.326, art. 16) no vuelve: lo que la hacía útil ya se borró.
  if (person.erasedAt) {
    throw new ConflictException({
      error: 'PERSON_ERASED',
      message: 'La persona pidió que se suprimieran sus datos: no se restaura.',
    });
  }
  const mergedIntoId = mergedIntoOf(person);
  if (mergedIntoId) {
    const into = await tx.person.findFirst({
      where: { id: mergedIntoId, ...includeDeleted() },
      select: { id: true, firstName: true, lastName: true },
    });
    throw new ConflictException({
      error: 'PERSON_MERGED',
      message: 'La persona se unió con otra: no se restaura. Sus datos están en la persona con la que se unió.',
      mergedIntoId,
      mergedInto: into ? { id: into.id, name: personName(into) } : null,
    });
  }

  // Los índices ciegos de la ficha (la lectura global los omite): el CUIT y el DNI no viajan en las consultas.
  const [indexes]: Array<{ cuitBidx: string | null; dniBidx: string | null }> = await tx.$queryRaw(
    Prisma.sql`-- incluye eliminados: la ficha que se restaura está eliminada.
      SELECT "cuitBidx", "dniBidx" FROM persons WHERE id = ${personId}`,
  );
  await lockCuitIndex(tx, ids.tenantId, indexes?.cuitBidx);
  const cuitTwin = await liveTwin(tx, ids.tenantId, personId, 'cuit', indexes?.cuitBidx ?? null);
  if (cuitTwin) throw cuitConflict(cuitTwin);
  const dniTwin = await liveTwin(tx, ids.tenantId, personId, 'dni', indexes?.dniBidx ?? null);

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
  // Vuelve como estaba antes de la baja; la persona solo «vuelve como proveedor» si además tiene el rol.
  const profile = person.providerProfile;
  const profileFell =
    !!profile?.deletedAt &&
    (options.restoreProfile === 'always' || profile.deletedAt.getTime() === person.deletedAt.getTime());
  const isProvider = person.roles.some((r: { role: string }) => r.role === PersonRole.Proveedor);
  if (profileFell) {
    await tx.providerProfile.update({ where: { id: profile.id, ...includeDeleted() }, data: restoreData() });
    await audit.record(tx, {
      action: 'UPDATE',
      entity: 'ProviderProfile',
      entityId: profile.id,
      before: { id: profile.id, deletedAt: profile.deletedAt, deletedById: profile.deletedById, isActive: profile.isActive },
      after: { id: profile.id, deletedAt: null, deletedById: null, isActive: profile.isActive },
      metadata: { operation: `${operation}-cascade`, personId },
    });
  }

  // Interesados: vuelven los que arrastró la baja de la persona; los demás eliminados se informan.
  const deletedLeads: Array<{ id: string; deletedVia: string | null }> = await tx.lead.findMany({
    where: { personId, ...onlyDeleted() },
    select: { id: true, deletedVia: true },
    orderBy: { id: 'asc' },
  });
  const dragged = deletedLeads.filter((l) => l.deletedVia === personId);
  const separate = deletedLeads.filter((l) => l.deletedVia !== personId);
  const { restored, pipelineDeleted } = await restoreDraggedLeads(tx, ids.tenantId, dragged.map((l) => l.id));

  const [credential, invitations, links] = await Promise.all([
    tx.portalCredential.findFirst({ where: { personId }, select: { id: true } }),
    tx.portalInvitation.count({ where: { personId } }),
    tx.accessLink.count({ where: { personId, purpose: { in: ['PortalInvitation', 'PortalPasswordReset'] } } }),
  ]);

  const summary: PersonRestoreSummary = {
    personId,
    leadsRestored: restored,
    leadsNotRestored: [
      ...separate.map((l) => ({ id: l.id, reason: 'deleted-separately' as const })),
      ...pipelineDeleted.map((id) => ({ id, reason: 'pipeline-deleted' as const })),
    ],
    providerProfileRestored: profileFell && isProvider,
    providerProfilePaused: profileFell && isProvider ? profile.isActive === false : false,
    portalAccess: credential || invitations > 0 || links > 0 ? 'needs-invite' : 'none',
    dniTwin: dniTwin ? { id: dniTwin.id, name: personName(dniTwin) } : null,
  };

  await audit.record(tx, {
    action: 'UPDATE',
    entity: 'Person',
    entityId: personId,
    before: snapshot(person),
    after: { id: personId, deletedAt: null, deletedById: null, isActive: true },
    metadata: {
      operation,
      leadsRestored: summary.leadsRestored.map((l) => l.id),
      leadsNotRestored: summary.leadsNotRestored,
      providerProfileId: profileFell ? profile.id : null,
      portalAccess: summary.portalAccess,
      dniTwinId: summary.dniTwin?.id ?? null,
    },
  });
  return summary;
}

/**
 * Restaura los interesados que cayeron con la persona, con cada embudo tomado vivo (FOR SHARE, en orden de id). Los de
 * un embudo eliminado (o sin etapas) siguen eliminados y se informan; los de una etapa eliminada de un embudo vivo
 * vuelven en la etapa por defecto (o la primera). El embudo de un interesado no cambia nunca, así que se lee antes de
 * bloquear.
 */
async function restoreDraggedLeads(
  tx: any,
  tenantId: string,
  leadIds: string[],
): Promise<{ restored: Array<{ id: string; stageChanged?: true }>; pipelineDeleted: string[] }> {
  if (leadIds.length === 0) return { restored: [], pipelineDeleted: [] };
  const leads: Array<{ id: string; pipelineId: string; currentStageId: string }> = await tx.lead.findMany({
    where: { id: { in: leadIds }, ...onlyDeleted() },
    select: { id: true, pipelineId: true, currentStageId: true },
    orderBy: { id: 'asc' },
  });
  const stagesOf = new Map<string, Array<{ id: string; isDefault: boolean; sortOrder: number }>>();
  for (const pipelineId of [...new Set(leads.map((l) => l.pipelineId))].sort(byCode)) {
    if (!(await lockLivePipeline(tx, pipelineId, tenantId))) continue;
    const pipeline = await tx.pipeline.findFirst({
      where: { id: pipelineId },
      include: { stages: { select: { id: true, isDefault: true, sortOrder: true }, orderBy: { sortOrder: 'asc' } } },
    });
    if (pipeline && pipeline.stages.length > 0) stagesOf.set(pipelineId, pipeline.stages);
  }

  const restored: Array<{ id: string; stageChanged?: true }> = [];
  const pipelineDeleted: string[] = [];
  const keepStage: string[] = [];
  for (const lead of leads) {
    const stages = stagesOf.get(lead.pipelineId);
    if (!stages) {
      pipelineDeleted.push(lead.id);
      continue;
    }
    if (stages.some((s) => s.id === lead.currentStageId)) {
      keepStage.push(lead.id);
      restored.push({ id: lead.id });
      continue;
    }
    const fallback = stages.find((s) => s.isDefault) ?? stages[0];
    await tx.lead.update({
      where: { id: lead.id, ...onlyDeleted() },
      data: { ...restoreData({ clearVia: true }), isActive: true, currentStageId: fallback.id },
    });
    restored.push({ id: lead.id, stageChanged: true });
  }
  if (keepStage.length > 0) {
    await tx.lead.updateMany({
      where: { id: { in: keepStage }, ...onlyDeleted() },
      data: { ...restoreData({ clearVia: true }), isActive: true },
    });
  }
  return { restored, pipelineDeleted };
}
