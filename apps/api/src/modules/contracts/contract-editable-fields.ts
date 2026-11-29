import { ConflictException, HttpException, ServiceUnavailableException, BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import Decimal from 'decimal.js';
import { ContractStatus } from '@realfy/shared';

/**
 * Clase de cada campo que acepta `PATCH /contracts/:id`:
 * - `draft`: solo se corrige en Borrador (mueve liquidaciones, reglas o piezas derivadas);
 * - `inForce`: se corrige también con el contrato activo (un vencido se regulariza con prórroga o renovación);
 * - `always`: se corrige en cualquier estado (notas);
 * - `archive`: el PATCH solo acepta el paso a Archivado; rescindir es `terminate` y Renovado lo fija la renovación;
 * - `dedicated`: nunca por PATCH, tiene su propia acción (la prórroga de palabra).
 */
export type FieldClass = 'draft' | 'inForce' | 'always' | 'archive' | 'dedicated';

interface FieldSpec {
  cls: FieldClass;
  /** El pedido trae un valor distinto del guardado. */
  changed: (validated: any, existing: any) => boolean;
  /** Lo que se escribe en la fila del contrato cuando el campo cambió. */
  toData: (validated: any) => Record<string, unknown>;
}

const time = (value: Date | string | null | undefined): number | null => (value ? new Date(value).getTime() : null);
const sameDate = (a: Date | string | null | undefined, b: Date | string | null | undefined) => time(a) === time(b);
const plain = (key: string) => (validated: any) => ({ [key]: validated[key] });
const asDate = (key: string) => (validated: any) => ({ [key]: validated[key] ? new Date(validated[key]) : null });
const differs = (key: string) => (validated: any, existing: any) => (validated[key] ?? null) !== (existing[key] ?? null);

/**
 * Una entrada por cada campo del esquema de edición, con su clase, cómo se sabe que cambió y qué
 * se escribe. Una prueba exige que todo campo del esquema figure acá: uno nuevo no queda editable
 * ni se escribe por omisión.
 */
export const CONTRACT_FIELD_SPECS: Record<string, FieldSpec> = {
  status: { cls: 'archive', changed: differs('status'), toData: plain('status') },
  propertyId: { cls: 'draft', changed: differs('propertyId'), toData: plain('propertyId') },
  contractType: { cls: 'draft', changed: differs('contractType'), toData: plain('contractType') },
  startDate: { cls: 'draft', changed: (v, e) => !sameDate(v.startDate, e.startDate), toData: asDate('startDate') },
  endDate: { cls: 'inForce', changed: (v, e) => !sameDate(v.endDate, e.endDate), toData: asDate('endDate') },
  actualEndDate: {
    cls: 'dedicated',
    changed: (v, e) => !sameDate(v.actualEndDate, e.actualEndDate),
    toData: asDate('actualEndDate'),
  },
  rentAmount: {
    cls: 'draft',
    changed: (v, e) => !new Decimal(v.rentAmount).equals(e.rentAmount.toString()),
    toData: plain('rentAmount'),
  },
  rentCurrency: { cls: 'draft', changed: differs('rentCurrency'), toData: plain('rentCurrency') },
  adjustmentType: { cls: 'draft', changed: differs('adjustmentType'), toData: plain('adjustmentType') },
  adjustmentPeriod: { cls: 'draft', changed: differs('adjustmentPeriod'), toData: plain('adjustmentPeriod') },
  customAdjustmentPct: {
    cls: 'draft',
    changed: (v, e) => String(v.customAdjustmentPct ?? '') !== String(e.customAdjustmentPct ?? ''),
    toData: plain('customAdjustmentPct'),
  },
  notes: { cls: 'always', changed: differs('notes'), toData: plain('notes') },
  externalRef: { cls: 'draft', changed: differs('externalRef'), toData: plain('externalRef') },
  // Las convenciones de liquidación no son columnas del contrato: viajan a su versión inicial.
  liquidationRules: {
    cls: 'draft',
    changed: (v) => !!v.liquidationRules && Object.keys(v.liquidationRules).length > 0,
    toData: () => ({}),
  },
};

export const CONTRACT_PATCH_FIELDS = Object.keys(CONTRACT_FIELD_SPECS) as ContractPatchField[];
export type ContractPatchField = keyof typeof CONTRACT_FIELD_SPECS;

const CLOSED: readonly string[] = [ContractStatus.Rescindido, ContractStatus.Renovado, ContractStatus.Archivado];

/** Campos que un estado deja corregir por PATCH (la acción `dedicated` nunca figura). */
export function editableFieldsOf(status: string): string[] {
  return CONTRACT_PATCH_FIELDS.filter((field) => {
    const cls = CONTRACT_FIELD_SPECS[field].cls;
    if (cls === 'dedicated') return false;
    if (cls === 'always') return true;
    if (cls === 'archive') return status !== ContractStatus.Activo && status !== ContractStatus.Archivado;
    if (cls === 'inForce') return status === ContractStatus.Borrador || status === ContractStatus.Activo;
    return status === ContractStatus.Borrador;
  });
}

export const EDITABLE_FIELDS_BY_STATUS: Readonly<Record<ContractStatus, readonly string[]>> = Object.fromEntries(
  Object.values(ContractStatus).map((status) => [status, editableFieldsOf(status)]),
) as unknown as Record<ContractStatus, readonly string[]>;

/** Los campos del pedido que cambian algo respecto de lo guardado. */
export function changedFieldsOf(validated: any, existing: any): string[] {
  return CONTRACT_PATCH_FIELDS.filter(
    (field) => validated[field] !== undefined && CONTRACT_FIELD_SPECS[field].changed(validated, existing),
  );
}

/** Lo que se escribe en el contrato: solo los campos que cambiaron y que su clase deja tocar. */
export function dataToWrite(validated: any, changed: readonly string[]): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const field of changed) {
    if (field === 'liquidationRules') continue;
    Object.assign(data, CONTRACT_FIELD_SPECS[field].toData(validated));
  }
  return data;
}

/**
 * 409 si alguno de los campos cambiados no se puede corregir en ese estado; `actualEndDate` va
 * siempre por la prórroga de palabra.
 */
export function assertFieldsEditable(status: string, changed: readonly string[]): void {
  const dedicated = changed.filter((f) => CONTRACT_FIELD_SPECS[f]?.cls === 'dedicated');
  if (dedicated.length > 0) {
    throw new BadRequestException({
      error: 'USE_DEDICATED_ENDPOINT',
      message: 'The oral extension is registered with POST /contracts/:id/oral-extension, not with a PATCH',
      fields: dedicated,
    });
  }
  const allowed = editableFieldsOf(status);
  const blocked = changed.filter((field) => !allowed.includes(field));
  if (blocked.length === 0) return;
  throw new ConflictException(
    CLOSED.includes(status)
      ? { error: 'CONTRACT_CLOSED', message: `A closed contract only accepts notes and the move to Archivado: ${blocked.join(', ')}`, fields: blocked }
      : {
          error: 'CONTRACT_NOT_DRAFT',
          message: `These fields can only be edited while the contract is a draft: ${blocked.join(', ')}`,
          fields: blocked,
        },
  );
}

/**
 * Bloquea la fila del contrato hasta el fin de la transacción y la vuelve a leer: la validación
 * de estado y lo que se escribe después ven el mismo contrato, aunque otra edición o la
 * activación corran a la vez. Es el PRIMER paso de toda transacción que escribe el contrato o
 * sus piezas; el orden de bloqueo es siempre el contrato primero y después lo demás. Si otra
 * transacción lo retiene más de 15 s no se espera sin fin: se responde 409 para reintentar.
 */
export async function lockContract(tx: any, tenantId: string, id: string, include?: Record<string, unknown>) {
  await tx.$queryRaw(Prisma.sql`SELECT set_config('lock_timeout', ${`${lockTimeoutMs()}ms`}, true)`);
  try {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM contracts WHERE id = ${id} AND "tenantId" = ${tenantId} FOR UPDATE`);
  } catch (err) {
    // La contención por el CONTRATO se responde acá, con su código: CONTRACT_BUSY. (Ver «Criterio de bloqueos».)
    if (isRawLockConflict(err)) throw contractBusy();
    throw err;
  }
  return tx.contract.findFirst({ where: { id }, ...(include ? { include } : {}) });
}

/** Cuánto espera un pedido el bloqueo del contrato (15 s; `CONTRACT_LOCK_TIMEOUT_MS` lo acorta en las pruebas). */
export function lockTimeoutMs(): number {
  const configured = Number(process.env.CONTRACT_LOCK_TIMEOUT_MS);
  return Number.isFinite(configured) && configured > 0 ? configured : 15_000;
}

const isTransactionError = (err: unknown) => `${(err as any)?.code ?? ''} ${(err as any)?.meta?.code ?? ''}`.includes('P2028');

/** Interbloqueo (40P01), tiempo de espera de un bloqueo (55P03) o conflicto de escritura (P2034): lo que Postgres aborta. */
function isRawLockConflict(err: unknown): boolean {
  const text = `${(err as any)?.code ?? ''} ${(err as any)?.meta?.code ?? ''} ${(err as any)?.message ?? ''}`;
  return /40P01|55P03|P2034|deadlock detected|lock timeout|could not obtain lock/i.test(text);
}

const contractBusy = () =>
  new ConflictException({ error: 'CONTRACT_BUSY', message: 'The contract is being changed by another request: try again' });

/**
 * El error es de contención: un conflicto de bloqueo de Postgres o una transacción que venció esperando (el tiempo de
 * la transacción corrió mientras otra tenía el bloqueo). Los demás P2028 (no se pudo abrir la transacción a tiempo,
 * transacción inexistente) no son contención.
 */
export function isLockContention(err: unknown): boolean {
  if (isRawLockConflict(err)) return true;
  const text = `${(err as any)?.message ?? ''}`;
  return isTransactionError(err) && /timeout for this transaction|expired transaction|Transaction already closed/i.test(text);
}

/**
 * Una sola conversión de errores de bloqueo, un código por recurso (ambos 409 y traducidos):
 * - `CONTRACT_BUSY`: se esperó el bloqueo del CONTRATO (lo lanza `lockContract`) o la transacción venció esperando;
 * - `LOCK_CONFLICT`: cualquier otro conflicto de bloqueo (la fila de la propiedad, una persona, una liquidación): el
 *   error crudo sigue de largo y el filtro global de excepciones lo responde.
 * Un P2028 que no es contención responde 503 `TRANSACTION_UNAVAILABLE`. Nunca 500.
 */
export function rethrowLockContention(err: unknown): never {
  if (err instanceof HttpException) throw err;
  if (isLockContention(err) && !isRawLockConflict(err)) throw contractBusy();
  if (isTransactionError(err)) {
    // No es contención sino que no se pudo abrir la transacción: su propio aviso, no «contrato ocupado».
    throw new ServiceUnavailableException({
      error: 'TRANSACTION_UNAVAILABLE',
      message: 'The operation could not start in time: try again in a moment',
    });
  }
  throw err;
}

/** Un contrato Rescindido, Renovado o Archivado no acepta locadores, convenios, depósito ni ajustes. */
export function assertContractOpen(status: string): void {
  if (CLOSED.includes(status)) {
    throw new ConflictException({
      error: 'CONTRACT_CLOSED',
      message: 'The contract is closed and does not accept this change',
    });
  }
}

/** Corre una transacción con el contrato ya bloqueado como primer paso; un bloqueo disputado se responde 409. */
export async function runLocked<T>(prisma: any, fn: (tx: any) => Promise<T>): Promise<T> {
  try {
    return await prisma.client.$transaction(fn, { timeout: 30_000 });
  } catch (err) {
    return rethrowLockContention(err);
  }
}
