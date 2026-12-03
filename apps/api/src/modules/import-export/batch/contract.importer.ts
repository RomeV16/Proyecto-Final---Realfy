import { byCode } from '../../../common/compare';
import { cbuKey } from '../../../common/pii/identity-keys';
import {
  UNDECIDED_EXPIRED,
  OCCUPYING_STATUSES,
  activeOccupancyEnd,
  isOpenActive,
  dayIso as dayOnly,
  deducedDelivery,
  nextDay,
  occupiedUntil,
  occupyingRentalsWhere,
} from '../../contracts/contract-end';
import Decimal from 'decimal.js';
import {
  ContractPeriodKind,
  ContractStatus,
  ContractType,
  ImportContractSchema,
  contractMachine,
  isClosedStatus,
  ImportEntity,
  CommissionType,
  PaymentFlow,
  PersonRole,
  PropertyOperationType,
} from '@realfy/shared';
import type { ImportContractRow, ImportRowErrorDetail } from '@realfy/shared';
import { auditJson } from '../../cash/cash.errors';
import { lockContract, editableFieldsOf } from '../../contracts/contract-editable-fields';
import { ensureRole } from '../../persons/person-roles.service';
import { occupiesRentalOperation, occupyRentalOperation, releaseRentalOperation } from '../../contracts/property-occupancy';
import {
  IMPORTED_NOTE,
  adjustmentPercentage,
  assertContractRow,
  importedSchedule,
  misplacedImportedAdjustments,
  planScheduleSync,
} from './contract-import-rules';
import {
  assertDeletedRefsKept,
  changedKeys,
  dayIso,
  dec,
  Db,
  DeletedRefs,
  EntityImporter,
  ImportContext,
  ImportRowError,
  ImportRowNotice,
  resolveRef,
  RowOutcome,
} from './import-types';

type History = ReturnType<typeof assertContractRow>;

interface ResolvedLessor {
  personId: string;
  capacity: string;
  payoutPct: string;
  payeePersonId: string | null;
  bankAccountId: string | null;
  needsReview: boolean;
}

const sameValue = (_k: string, a: unknown, b: unknown): boolean => {
  if (a instanceof Date || b instanceof Date) return dayIso(a as Date) === dayIso(b as Date);
  if (typeof b === 'number') return dec(a, 4) === dec(b, 4);
  return a === b;
};

async function resolveLessors(db: Db, ctx: ImportContext, row: ImportContractRow, deleted: DeletedRefs): Promise<ResolvedLessor[]> {
  const out: ResolvedLessor[] = [];
  for (const [i, l] of (row.lessors ?? []).entries()) {
    const field = `lessors[${i}]`;
    const personId = await resolveRef(db, 'person', ctx, l.personExternalRef, `${field}.personExternalRef`, { refs: deleted, role: 'Locador' });
    const payeePersonId = l.payeeExternalRef
      ? await resolveRef(db, 'person', ctx, l.payeeExternalRef, `${field}.payeeExternalRef`, { refs: deleted, role: 'Cobrador' })
      : null;
    let bankAccountId: string | null = null;
    if (l.bankAccountCbu) {
      // El CBU está cifrado: se comparan en memoria las cuentas de esa persona (son pocas) sobre lo descifrado.
      const wanted = cbuKey(l.bankAccountCbu);
      const accounts = await db.personBankAccount.findMany({ where: { tenantId: ctx.tenantId, personId }, select: { id: true, cbu: true } });
      const account = accounts.find((a: { cbu: string | null }) => a.cbu === l.bankAccountCbu || (wanted !== null && cbuKey(a.cbu) === wanted));
      if (!account) {
        // Ni el mensaje ni el detalle repiten el CBU: se guardan en import_row_logs.errors, que no está sellado.
        throw new ImportRowError('REFERENCE_NOT_FOUND', `The lessor has no bank account with CBU ending ${l.bankAccountCbu.slice(-4)}`, `${field}.bankAccountCbu`, { kind: 'lessorBankAccount' });
      }
      bankAccountId = account.id;
    }
    out.push({
      personId,
      capacity: l.capacity,
      payoutPct: l.payoutPct.toFixed(4),
      payeePersonId,
      bankAccountId,
      needsReview: l.needsReview ?? false,
    });
  }
  return out;
}

async function resolveParties(db: Db, ctx: ImportContext, row: ImportContractRow, deleted: DeletedRefs) {
  const parties: Array<{ role: PersonRole; personId: string }> = [];
  for (const [role, refs, name] of [
    [PersonRole.Inquilino, row.tenants, 'tenants'],
    [PersonRole.Garante, row.guarantors, 'guarantors'],
  ] as const) {
    for (const [i, ref] of (refs ?? []).entries()) {
      parties.push({ role, personId: await resolveRef(db, 'person', ctx, ref, `${name}[${i}]`, { refs: deleted, role }) });
    }
  }
  return parties;
}

const partyKey = (p: { role: string; personId: string }) => `${p.role}|${p.personId}`;
const lessorKey = (l: ResolvedLessor) =>
  [l.personId, l.capacity, dec(l.payoutPct, 4), l.payeePersonId, l.bankAccountId, l.needsReview].join('|');

/**
 * Un vencido sin decisión de la base cuya propiedad tiene un contrato posterior: el inquilino de hecho se fue. Se le
 * completa la entrega y el fin real con el menor entre su fin pactado y el día anterior al inicio de ese contrato (la
 * misma deducción que la migración de los vencidos), con auditoría, y la fila lo informa. Nunca se cierra un vencido sin
 * un contrato posterior en el lote o en la base.
 */
async function deduceDelivery(
  db: Db,
  ctx: ImportContext,
  previous: { id: string; externalRef: string | null; endDate: Date },
  next: { externalRef: string | null; startDate: Date },
): Promise<ImportRowNotice> {
  const delivered = deducedDelivery(new Date(previous.endDate), new Date(next.startDate));
  await db.contract.update({ where: { id: previous.id }, data: { deliveredAt: delivered, actualEndDate: delivered } });
  await ctx.audit.record(db, {
    action: 'UPDATE',
    entity: 'Contract',
    entityId: previous.id,
    before: auditJson({ deliveredAt: null, actualEndDate: null }),
    after: auditJson({ deliveredAt: delivered, actualEndDate: delivered }),
    metadata: { operation: 'import.contract.expired-delivery-deduced', batchId: ctx.batchId, nextContract: next.externalRef, nextStart: dayOnly(new Date(next.startDate)) },
  });
  return {
    code: 'EXPIRED_DELIVERY_DEDUCED',
    message: `Expired contract ${previous.externalRef ?? previous.id} had no handover: delivered on ${dayOnly(delivered)}, deduced from the next contract ${next.externalRef ?? ''} starting on ${dayOnly(new Date(next.startDate))}`.trim(),
    field: 'deliveredAt',
  };
}

async function assertNoOverlap(
  db: Db,
  ctx: ImportContext,
  row: ImportContractRow,
  propertyId: string,
  selfId: string | null,
): Promise<ImportRowNotice[]> {
  if (row.contractType !== ContractType.Alquiler) return [];
  if (row.status !== ContractStatus.Activo) {
    await assertClosedRowFree(db, ctx, row, propertyId, selfId);
    return [];
  }
  // El contrato de esta fila es posterior a los vencidos sin decisión de la propiedad: se deduce su entrega.
  const start = new Date(row.startDate);
  const undecided = await db.contract.findMany({
    where: {
      tenantId: ctx.tenantId,
      propertyId,
      contractType: row.contractType,
      ...(selfId ? { id: { not: selfId } } : {}),
      ...UNDECIDED_EXPIRED,
      startDate: { lt: start },
    },
    select: { id: true, externalRef: true, endDate: true },
    orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
  });
  const notices: ImportRowNotice[] = [];
  for (const previous of undecided) notices.push(await deduceDelivery(db, ctx, previous, { externalRef: row.externalRef, startDate: start }));
  // La misma regla que activar o crear por la API: los activos en esas fechas, los rescindidos cuyas llaves no volvieron
  // (siguen ocupando la propiedad hasta «Registrar entrega») y los cerrados hasta su entrega.
  const clash = await db.contract.findFirst({
    where: {
      tenantId: ctx.tenantId,
      ...occupyingRentalsWhere({
        id: selfId,
        propertyId,
        contractType: ContractType.Alquiler,
        startDate: new Date(row.startDate),
        // Un activo sin fin real se sigue liquidando hasta que alguien decide su final: ocupa sin fin.
        endDate: activeOccupancyEnd(row.actualEndDate ? new Date(row.actualEndDate) : null),
      }),
    },
    select: { externalRef: true, status: true, endDate: true, actualEndDate: true, deliveredAt: true, terminationDate: true, closedAt: true, isActive: true },
    orderBy: { startDate: 'asc' },
  });
  if (clash) {
    const until = occupiedUntil(clash);
    const ref = clash.externalRef ?? 'the other contract';
    // Del final de un activo no se deduce nada: lo decide la inmobiliaria (fin real, entrega o rescisión).
    const when = isOpenActive(clash)
      ? `: ${ref} is active with no real end date, so it is still billed every month: set its real end (or register its handover) before importing a later contract`
      : until
        ? `: the other contract occupies it until ${dayOnly(until)} inclusive: this one can start on ${dayOnly(nextDay(until))}`
        : ': the other contract occupies it with no end until it is closed (handover or termination)';
    throw new ImportRowError(
      'OVERLAPPING_ACTIVE_CONTRACT',
      `The property is already occupied in those dates${clash.externalRef ? ` by ${clash.externalRef}` : ''}${when}`,
      'propertyExternalRef',
      isOpenActive(clash)
        ? { kind: 'openActive', ref }
        : until
          ? { kind: 'untilDate', ref, untilDate: dayOnly(until), nextDate: dayOnly(nextDay(until)) }
          : { kind: 'noEnd', ref },
    );
  }
  return notices;
}

/**
 * Una fila nueva Vencida o Rescindida con fin real o entrega ocupa la propiedad (y se factura) hasta la posterior entre
 * las dos, con la regla de `occupiedUntil`: pasa por el mismo control que un activo, para no quedar encima de otro
 * contrato de la base o del lote. Un vencido sin fechas entra sin decisión y lo resuelve la deducción de la entrega.
 */
async function assertClosedRowFree(db: Db, ctx: ImportContext, row: ImportContractRow, propertyId: string, selfId: string | null): Promise<void> {
  if (selfId || (row.status !== ContractStatus.Vencido && row.status !== ContractStatus.Rescindido)) return;
  if (!row.actualEndDate && !row.deliveredAt) return;
  const until = occupiedUntil({
    status: row.status,
    endDate: new Date(row.endDate),
    actualEndDate: row.actualEndDate ? new Date(row.actualEndDate) : null,
    deliveredAt: row.deliveredAt ? new Date(row.deliveredAt) : null,
    terminationDate: null,
    // Como entra: un rescindido histórico cerrado; un vencido con fechas, decidido.
    closedAt: row.status === ContractStatus.Rescindido ? new Date(row.actualEndDate ?? row.endDate) : null,
    isActive: row.status !== ContractStatus.Rescindido,
  });
  if (!until) return;
  const clash = await db.contract.findFirst({
    where: {
      tenantId: ctx.tenantId,
      ...occupyingRentalsWhere({ id: null, propertyId, contractType: ContractType.Alquiler, startDate: new Date(row.startDate), endDate: until }),
    },
    select: { externalRef: true, startDate: true },
    orderBy: { startDate: 'asc' },
  });
  if (clash) {
    throw new ImportRowError(
      'OVERLAPPING_ACTIVE_CONTRACT',
      `The property is already occupied in those dates${clash.externalRef ? ` by ${clash.externalRef}` : ''}: this ${row.status} contract occupies it until ${dayOnly(until)} inclusive (its real end or handover, the later): it must end before ${dayOnly(new Date(clash.startDate))}`,
      row.deliveredAt ? 'deliveredAt' : 'actualEndDate',
      {
        kind: 'closedRow',
        ref: clash.externalRef ?? '',
        status: String(row.status),
        untilDate: dayOnly(until),
        beforeDate: dayOnly(new Date(clash.startDate)),
      },
    );
  }
}

/** Reemplaza el conjunto de partes o de locadores del contrato si difiere; devuelve si cambió. */
async function syncParties(db: Db, ctx: ImportContext, contractId: string, row: ImportContractRow, parties: Array<{ role: PersonRole; personId: string }>, existing: any[]) {
  const roles = new Set<string>();
  if (row.tenants) roles.add(PersonRole.Inquilino);
  if (row.guarantors) roles.add(PersonRole.Garante);
  if (roles.size === 0) return false;

  const current = existing.filter((p) => roles.has(p.role));
  const desired = new Set(parties.map(partyKey));
  if (current.length === desired.size && current.every((p) => desired.has(partyKey(p)))) return false;

  const removed = existing.filter((p) => roles.has(p.role));
  await db.contractPerson.deleteMany({ where: { contractId, role: { in: [...roles] } } });
  for (const p of parties) {
    await db.contractPerson.create({ data: { tenantId: ctx.tenantId, contractId, ...p } });
    await ensureRole(db, p.personId, p.role);
  }
  // Una carga inicial no quita nada: sólo hay rastro que dejar si había filas que reemplazar.
  if (removed.length > 0) {
    await ctx.audit.record(db, {
      action: 'UPDATE',
      entity: 'Contract',
      entityId: contractId,
      before: auditJson(removed),
      after: auditJson(parties),
      metadata: { operation: 'import.contract.parties.replace', collection: 'ContractPerson', roles: [...roles], batchId: ctx.batchId },
    });
  }
  return true;
}

async function syncLessors(db: Db, ctx: ImportContext, contractId: string, start: Date, lessors: ResolvedLessor[], existing: any[]) {
  const current = existing.map((l) => lessorKey({ ...l, payoutPct: String(l.payoutPct), needsReview: l.needsReview })).sort((a, b) => a.localeCompare(b));
  const desired = lessors.map(lessorKey).sort((a, b) => a.localeCompare(b));
  if (current.length === desired.length && current.every((k, i) => k === desired[i])) return false;

  const removed = await db.contractLessor.findMany({ where: { contractId }, orderBy: [{ validFrom: 'asc' }, { id: 'asc' }] });
  await db.contractLessor.deleteMany({ where: { contractId } });
  for (const l of lessors) {
    await db.contractLessor.create({
      data: { tenantId: ctx.tenantId, contractId, ...l, validFrom: start, validTo: null },
    });
    await ensureRole(db, l.personId, PersonRole.Propietario);
  }
  if (removed.length > 0) {
    await ctx.audit.record(db, {
      action: 'UPDATE',
      entity: 'Contract',
      entityId: contractId,
      before: auditJson(removed),
      after: auditJson(lessors),
      metadata: { operation: 'import.contract.lessors.replace', collection: 'ContractLessor', batchId: ctx.batchId },
    });
  }
  return true;
}

/** Versión de reglas vigente desde el inicio del contrato. El rezago de un contrato ya cargado no se pisa con el por defecto. */
async function syncTerms(db: Db, ctx: ImportContext, contractId: string, row: ImportContractRow, existing: any | null) {
  const t = row.terms;
  const data = {
    adjustmentType: t.adjustmentType,
    adjustmentPeriod: t.adjustmentPeriod,
    adjustmentBase: t.adjustmentBase,
    indexLagMonths: t.indexLagMonths ?? existing?.indexLagMonths ?? ctx.defaults.ipcLagMonths,
    fixedInitialMonths: t.fixedInitialMonths,
    customPct: t.customPct ?? null,
    dueDay: t.dueDay ?? existing?.dueDay ?? ctx.defaults.dueDay,
    paymentFlow: row.selfManaged ? PaymentFlow.TodoLocador : t.paymentFlow,
  };
  const validFrom = new Date(row.startDate);
  if (!existing) {
    await db.contractTermsVersion.create({ data: { tenantId: ctx.tenantId, contractId, validFrom, ...data } });
    return true;
  }
  const diff = changedKeys(existing, data, sameValue);
  if (diff.length === 0) return false;
  await db.contractTermsVersion.update({ where: { id: existing.id }, data });
  return true;
}

async function syncPeriod(db: Db, ctx: ImportContext, contractId: string, row: ImportContractRow, history: History, existing: any | null) {
  const data = {
    startDate: new Date(row.startDate),
    endDate: new Date(row.endDate),
    initialRent: row.initialRent ?? history[0]?.previousAmount ?? row.rentAmount,
  };
  if (!existing) {
    await db.contractPeriod.create({
      data: { tenantId: ctx.tenantId, contractId, seq: 1, kind: ContractPeriodKind.Original, ...data },
    });
    return true;
  }
  if (changedKeys(existing, data, sameValue).length === 0) return false;
  await db.contractPeriod.update({ where: { id: existing.id }, data });
  return true;
}

async function syncCommission(db: Db, ctx: ImportContext, contractId: string, row: ImportContractRow, existing: any | null) {
  if (!row.commission && !row.selfManaged) return false;
  const c = row.commission;
  // Autoadministrado: sólo la comisión inicial, sin porcentaje mensual.
  const data = row.selfManaged
    ? { type: CommissionType.FixedAmount, percentage: null, fixedAmount: c?.fixedAmount ?? null, adminFee: null }
    : { type: c!.type, percentage: c!.percentage ?? null, fixedAmount: c!.fixedAmount ?? null, adminFee: c!.adminFee ?? null };
  const full = { ...data, currency: row.currency };
  if (!existing) {
    await db.contractCommission.create({ data: { tenantId: ctx.tenantId, contractId, ...full } });
    return true;
  }
  if (changedKeys(existing, full, sameValue).length === 0) return false;
  await db.contractCommission.update({ where: { contractId }, data: full });
  return true;
}

async function syncAdjustments(db: Db, ctx: ImportContext, contractId: string, row: ImportContractRow, history: History, current: any[]) {
  let changed = false;
  // Un ajuste cargado antes con otro número de período que el de su fecha se rehace en el que le toca.
  const misplaced = new Set(misplacedImportedAdjustments(current, history));
  if (misplaced.size > 0) {
    await db.contractAdjustment.deleteMany({ where: { id: { in: [...misplaced] } } });
    changed = true;
  }
  const existing = current.filter((e) => !misplaced.has(e.id));
  for (const h of history) {
    const data = {
      adjustmentDate: new Date(h.appliedAt),
      previousAmount: h.previousAmount,
      newAmount: h.newAmount,
      percentage: adjustmentPercentage(h),
      currency: row.currency,
      indexType: row.terms.adjustmentType,
      indexValues: h.factor !== undefined ? { factor: h.factor } : null,
      appliedAt: new Date(h.appliedAt),
    };
    const found = existing.find((e) => e.periodNumber === h.periodNumber && !e.isProvisional);
    if (!found) {
      await db.contractAdjustment.create({
        data: { tenantId: ctx.tenantId, contractId, periodNumber: h.periodNumber, calculatedAt: data.appliedAt, notes: IMPORTED_NOTE, ...data },
      });
      changed = true;
      continue;
    }
    const { indexValues: _iv, ...comparable } = data;
    const factorSame = JSON.stringify(found.indexValues ?? null) === JSON.stringify(data.indexValues);
    if (changedKeys(found, comparable, sameValue).length > 0 || !factorSame) {
      await db.contractAdjustment.update({ where: { id: found.id }, data });
      changed = true;
    }
  }
  return changed;
}

/**
 * Deja el cronograma como lo indica el lote: crea los períodos que faltan,
 * corrige fecha y estado de los pendientes y salteados (un período con ajuste
 * pasa a aplicado, uno atrasado a pendiente, uno de otro período de ajuste a su
 * fecha nueva) y quita los pendientes que sobran. Los aplicados con ajuste no se tocan.
 */
async function syncSchedule(db: Db, ctx: ImportContext, contractId: string, row: ImportContractRow) {
  const adjustments = await db.contractAdjustment.findMany({ where: { contractId }, select: { periodNumber: true } });
  const applied = new Set<number>(adjustments.map((a: { periodNumber: number }) => a.periodNumber));
  const desired = importedSchedule(
    new Date(row.startDate),
    new Date(row.actualEndDate ?? row.endDate),
    row.terms.adjustmentPeriod,
    applied,
    new Date(),
  );
  const existing = await db.adjustmentSchedule.findMany({
    where: { contractId },
    select: { id: true, periodNumber: true, nextAdjustmentDate: true, status: true },
  });
  const plan = planScheduleSync(existing, desired, applied);

  if (plan.remove.length > 0) await db.adjustmentSchedule.deleteMany({ where: { id: { in: plan.remove } } });
  for (const u of plan.update) {
    await db.adjustmentSchedule.update({ where: { id: u.id }, data: { nextAdjustmentDate: u.date, status: u.status } });
  }
  for (const e of plan.create) {
    await db.adjustmentSchedule.create({
      data: { tenantId: ctx.tenantId, contractId, nextAdjustmentDate: e.date, periodNumber: e.periodNumber, status: e.status },
    });
  }
  return plan.create.length + plan.update.length + plan.remove.length > 0;
}

const reject = (message: string, field?: string, params?: ImportRowErrorDetail['params']) => new ImportRowError('CONTRACT_NOT_DRAFT', message, field, params);

/** Campo del lote → campo de la tabla de edición del contrato (`contract-editable-fields`). */
const PATCH_FIELD_OF: Record<string, string> = {
  propertyId: 'propertyId',
  contractType: 'contractType',
  startDate: 'startDate',
  endDate: 'endDate',
  actualEndDate: 'actualEndDate',
  rentAmount: 'rentAmount',
  rentCurrency: 'rentCurrency',
  depositAmount: 'rentAmount',
  notes: 'notes',
  adjustmentType: 'adjustmentType',
  adjustmentPeriod: 'adjustmentPeriod',
  customAdjustmentPct: 'customAdjustmentPct',
};

/**
 * Un contrato que ya no es borrador sigue las mismas reglas que la edición: la tabla de campos por estado, la máquina
 * de estados (un cerrado no se reabre) y, para el alquiler, solo una entrada nueva del historial de ajustes. Lo que no
 * cumple es una fila rechazada con su motivo; el resto del lote sigue.
 */
async function assertImportAllowed(
  db: Db,
  existing: any,
  row: ImportContractRow,
  fields: Record<string, unknown>,
  parties: Array<{ role: PersonRole; personId: string }>,
): Promise<void> {
  if (existing.status === ContractStatus.Borrador) {
    // Un borrador se activa o se archiva por lote; no se cierra por atajo (rescindir y entregar tienen sus acciones).
    if ([ContractStatus.Rescindido, ContractStatus.Vencido, ContractStatus.Renovado].includes(row.status as ContractStatus)) {
      throw reject(`A draft contract cannot become ${row.status} by an import`, 'status', { kind: 'draftStatus', status: row.status });
    }
    return;
  }
  const closed = isClosedStatus(existing.status);

  // Estado: por lote un contrato existente solo puede archivarse. Rescindir y registrar la entrega tienen sus acciones
  // (con sus efectos), y un contrato cerrado no se reabre.
  if (row.status !== existing.status) {
    if (row.status !== ContractStatus.Archivado || !contractMachine.canTransition(existing.status as ContractStatus, ContractStatus.Archivado)) {
      throw reject(
        `A ${existing.status} contract only moves to Archivado by an import: use terminate or the handover action to close it`,
        'status',
        { kind: 'onlyArchive', status: existing.status },
      );
    }
  }

  const allowed = editableFieldsOf(existing.status);
  const changedRaw = changedKeys(existing, fields, sameValue).filter((k) => k !== 'status');
  const blocked: string[] = [];
  for (const key of changedRaw) {
    const field = PATCH_FIELD_OF[key];
    if (key === 'rentAmount') continue; // se decide abajo con el historial
    if (!field || !allowed.includes(field)) blocked.push(key);
  }
  // El fin pactado de un contrato activo solo se alarga: acortarlo pasa por el piso de la edición.
  if (changedRaw.includes('endDate') && new Date(row.endDate).getTime() < existing.endDate.getTime()) blocked.push('endDate');
  if (blocked.length > 0) {
    throw reject(
      `A contract that is ${existing.status} does not change ${blocked.join(', ')} by an import: use an adjustment, an agreement, an extension or a renewal`,
      blocked[0],
      { kind: 'fieldsLocked', status: existing.status, fields: blocked },
    );
  }

  // Inquilinos: no cambian con el contrato en curso, ni nada de las partes con el contrato cerrado.
  const tenants = (list: Array<{ role: string; personId: string }>) =>
    list
      .filter((p) => p.role === PersonRole.Inquilino)
      .map((p) => p.personId)
      .sort(byCode)
      .join(',');
  if (row.tenants && tenants(existing.persons) !== tenants(parties)) throw reject('The tenants of a contract in force do not change by an import', 'tenants', { kind: 'tenantsLocked' });

  // Alquiler: las entradas previas del historial no cambian; una nueva solo si es posterior al último ajuste aplicado y
  // al último período liquidado, y el alquiler nuevo es el que ella trae.
  const history = row.adjustmentsHistory ?? [];
  const stored: any[] = existing.adjustments ?? [];
  // Todo ajuste guardado es inmutable para el lote, provisorio o no (el provisorio se corrige con su corrección).
  const provisional = new Set(stored.filter((e) => e.isProvisional).map((e) => e.periodNumber));
  for (const entry of history) {
    if (provisional.has(entry.periodNumber)) {
      throw reject(`Period ${entry.periodNumber} has a provisional adjustment: it is corrected with the true-up, not by an import`, 'adjustmentsHistory', { kind: 'provisional', period: entry.periodNumber });
    }
  }
  for (const entry of stored.filter((e) => !e.isProvisional && e.appliedAt)) {
    const sent = history.find((h) => h.periodNumber === entry.periodNumber);
    if (
      sent &&
      (dayIso(new Date(sent.appliedAt)) !== dayIso(entry.adjustmentDate) ||
        dec(sent.previousAmount, 2) !== dec(entry.previousAmount, 2) ||
        dec(sent.newAmount, 2) !== dec(entry.newAmount, 2))
    ) {
      throw reject(`The applied adjustment of period ${entry.periodNumber} does not change by an import`, 'adjustmentsHistory', { kind: 'appliedLocked', period: entry.periodNumber });
    }
  }
  const known = new Set(stored.map((e) => e.periodNumber));
  const fresh = history.filter((h) => !known.has(h.periodNumber));
  const rentChanged = new Decimal(existing.rentAmount.toString()).cmp(new Decimal(row.rentAmount)) !== 0;
  if (fresh.length > 0 || rentChanged) {
    if (closed) throw reject('A closed contract does not take new adjustments by an import', 'adjustmentsHistory', { kind: 'closedNoAdjustments' });
    const last = fresh[fresh.length - 1];
    if (rentChanged && (!last || new Decimal(last.newAmount).cmp(new Decimal(row.rentAmount)) !== 0)) {
      throw reject('The rent of a contract in force changes only with a new entry of the adjustment history', 'rentAmount', { kind: 'rentViaHistory' });
    }
    const [lastApplied, lastBilled] = await Promise.all([
      db.contractAdjustment.findFirst({ where: { contractId: existing.id, appliedAt: { not: null } }, orderBy: { adjustmentDate: 'desc' } }),
      db.liquidacion.findFirst({ where: { contractId: existing.id, status: { notIn: ['Borrador', 'Anulada'] } }, orderBy: { period: 'desc' } }),
    ]);
    const floor = Math.max(
      lastApplied ? new Date(lastApplied.adjustmentDate).getTime() : 0,
      lastBilled ? Date.UTC(new Date(lastBilled.period).getUTCFullYear(), new Date(lastBilled.period).getUTCMonth() + 1, 0) : 0,
    );
    for (const entry of fresh) {
      if (new Date(entry.appliedAt).getTime() <= floor) {
        throw reject('A new adjustment must be dated after the last applied adjustment and the last settled period', 'adjustmentsHistory', { kind: 'adjustmentDate' });
      }
    }
  }
}

async function upsertContract(db: Db, ctx: ImportContext, row: ImportContractRow): Promise<RowOutcome> {
  const history = assertContractRow(row);

  // El contrato se bloquea primero (antes de leer o bloquear personas y propiedades: un solo orden en toda la
  // aplicación): una edición, una rescisión o una prórroga a la vez esperan.
  const found = await db.contract.findFirst({
    where: { tenantId: ctx.tenantId, externalRef: row.externalRef },
    select: { id: true },
  });
  const include = { persons: true, lessors: true, commission: true, adjustments: true };
  // Por fila el bloqueo se libera con la fila; en el modo todo o nada se retiene hasta el final del lote, y en un ensayo
  // (que no escribe nada) no se toma.
  const existing = found
    ? ctx.dryRun
      ? await db.contract.findFirst({ where: { id: found.id }, include })
      : await lockContract(db, ctx.tenantId, found.id, include)
    : null;

  const deleted: DeletedRefs = new Map();
  const propertyId = await resolveRef(db, 'property', ctx, row.propertyExternalRef, 'propertyExternalRef', { refs: deleted, role: 'Propiedad' });
  const parties = await resolveParties(db, ctx, row, deleted);
  const lessors = await resolveLessors(db, ctx, row, deleted);

  // Reenviar un contrato ya cargado opera sobre lo existente: puede seguir nombrando a la
  // propiedad, las partes o los locadores eliminados que ya tenía; un vínculo nuevo, no.
  // De los locadores cuentan solo las filas vigentes: el reenvío no revive como vigente a un
  // locador eliminado cuya fila ya estaba cerrada.
  const now = Date.now();
  const current = (existing?.lessors ?? []).filter(
    (l: { validTo: Date | null }) => !l.validTo || l.validTo.getTime() > now,
  );
  assertDeletedRefsKept(deleted, [
    [existing?.propertyId, 'Propiedad'],
    ...(existing?.persons ?? []).map((p: { personId: string; role: string }) => [p.personId, p.role] as const),
    ...current.flatMap((l: { personId: string; payeePersonId: string | null }) => [
      [l.personId, 'Locador'] as const,
      [l.payeePersonId, 'Cobrador'] as const,
    ]),
  ]);
  const notices = await assertNoOverlap(db, ctx, row, propertyId, existing?.id ?? null);

  const fields = {
    propertyId,
    contractType: row.contractType,
    status: row.status,
    startDate: new Date(row.startDate),
    endDate: new Date(row.endDate),
    actualEndDate: row.actualEndDate ? new Date(row.actualEndDate) : undefined,
    deliveredAt: row.deliveredAt ? new Date(row.deliveredAt) : undefined,
    rentAmount: row.rentAmount,
    rentCurrency: row.currency,
    depositAmount: row.depositAmount,
    notes: row.notes,
    adjustmentType: row.terms.adjustmentType,
    adjustmentPeriod: row.terms.adjustmentPeriod,
    customAdjustmentPct: row.terms.customPct,
  };
  if (existing) await assertImportAllowed(db, existing, row, fields, parties);

  let contractId: string;
  let created = false;
  let changed = false;
  if (!existing) {
    const data = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
    // Un contrato histórico ya cerrado (Rescindido, Renovado o Archivado) entra con los efectos de un cerrado: inactivo y con
    // su fecha de cierre. Un Vencido heredado entra «sin decisión»: sigue activo y sin fecha de cierre, a la vista en
    // Vencimientos y en calidad de datos, hasta que se prorrogue, renueve, entregue o rescinda.
    const closedNow = isClosedStatus(row.status) && row.status !== ContractStatus.Vencido;
    const contract = await db.contract.create({
      data: {
        ...data,
        tenantId: ctx.tenantId,
        externalRef: row.externalRef,
        ...(closedNow && { isActive: false, closedAt: new Date(row.actualEndDate ?? row.endDate) }),
      },
    });
    contractId = contract.id;
    created = true;
  } else {
    contractId = existing.id;
    const diff = changedKeys(existing, fields, sameValue);
    if (diff.length > 0) {
      await db.contract.update({
        where: { id: contractId },
        data: {
          ...Object.fromEntries(diff.map((k) => [k, (fields as Record<string, unknown>)[k]])),
          // Archivar cierra el contrato: inactivo, con fecha de cierre y sin cronograma pendiente.
          ...(diff.includes('status') && row.status === ContractStatus.Archivado && { isActive: false, closedAt: existing.closedAt ?? new Date() }),
        },
      });
      if (diff.includes('status') && row.status === ContractStatus.Archivado) {
        await db.adjustmentSchedule.updateMany({ where: { contractId, status: 'Pending' }, data: { status: 'Skipped' } });
      }
      changed = true;
    }
  }

  const start = new Date(row.startDate);
  const terms = existing
    ? await db.contractTermsVersion.findFirst({ where: { contractId, validFrom: start } })
    : null;
  const period = existing ? await db.contractPeriod.findFirst({ where: { contractId, seq: 1 } }) : null;
  const steps = [
    await syncTerms(db, ctx, contractId, row, terms),
    await syncPeriod(db, ctx, contractId, row, history, period),
    await syncParties(db, ctx, contractId, row, parties, existing?.persons ?? []),
    row.lessors ? await syncLessors(db, ctx, contractId, start, lessors, existing?.lessors ?? []) : false,
    await syncCommission(db, ctx, contractId, row, existing?.commission ?? null),
    await syncAdjustments(db, ctx, contractId, row, history, existing?.adjustments ?? []),
    row.status === ContractStatus.Activo ? await syncSchedule(db, ctx, contractId, row) : false,
  ];
  // Un contrato cerrado no recibe cambios de piezas por un lote (la fila se deshace con su punto de guardado).
  if (existing && isClosedStatus(existing.status) && steps.some(Boolean)) {
    throw reject(`A ${existing.status} contract does not change by an import`, undefined, { kind: 'noChange', status: existing.status });
  }
  if (created || steps.some(Boolean)) changed = true;

  // El estado de la propiedad sólo se mueve cuando cambia el del contrato; no se envía ningún aviso.
  const wasActive = existing?.status === ContractStatus.Activo && existing.propertyId === propertyId;
  if (row.status === ContractStatus.Activo && !wasActive && occupiesRentalOperation(row.contractType)) {
    const result = await occupyRentalOperation(db, ctx.tenantId, propertyId, row.contractType);
    if (result.outcome === 'unreachable') {
      throw new ImportRowError(
        'PROPERTY_STATE_CONFLICT',
        `The ${PropertyOperationType.Alquiler} operation of the property is ${result.from} and cannot become rented`,
        'propertyExternalRef',
        { kind: 'operationState', from: result.from },
      );
    }
  } else if (existing?.status === ContractStatus.Activo && row.status !== ContractStatus.Activo) {
    await releaseRentalOperation(db, { id: contractId, propertyId: existing.propertyId, contractType: existing.contractType });
  }

  // Un vencido sin fechas de fin ni de entrega entra sin decisión (ocupa la propiedad), salvo que la base ya tenga un
  // contrato posterior de la misma propiedad: entonces se deduce su entrega. Si el posterior viene después en el lote,
  // lo deduce esa fila.
  if (row.status === ContractStatus.Vencido && !row.actualEndDate && !row.deliveredAt) {
    const undecided = await db.contract.findFirst({ where: { id: contractId, ...UNDECIDED_EXPIRED }, select: { id: true, externalRef: true, endDate: true, startDate: true } });
    const next = undecided
      ? await db.contract.findFirst({
          where: {
            tenantId: ctx.tenantId,
            propertyId,
            contractType: row.contractType,
            id: { not: contractId },
            // Un posterior que estuvo vigente: nunca un borrador ni un archivado (un borrador descartado).
            status: { in: OCCUPYING_STATUSES },
            startDate: { gt: undecided.startDate },
          },
          select: { externalRef: true, startDate: true },
          orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
        })
      : null;
    if (undecided && next) {
      notices.push(await deduceDelivery(db, ctx, undecided, next));
      changed = true;
    }
  }

  return {
    action: created ? 'Creado' : changed ? 'Actualizado' : 'SinCambios',
    entityId: contractId,
    ...(notices.length > 0 ? { notices } : {}),
  };
}

export const contractImporter: EntityImporter<typeof ImportContractSchema> = {
  entity: ImportEntity.Contrato,
  schema: ImportContractSchema,
  upsert: upsertContract,
};
