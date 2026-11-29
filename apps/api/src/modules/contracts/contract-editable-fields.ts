import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ContractStatus } from '@realfy/shared';

/**
 * Campos que acepta `PATCH /contracts/:id` y los que cada estado deja corregir. La lista es
 * explícita: un campo nuevo en `UpdateContractSchema` tiene que clasificarse acá (una prueba
 * lo exige), en lugar de quedar editable en un contrato en curso por omisión.
 */
export const CONTRACT_PATCH_FIELDS = [
  'status',
  'propertyId',
  'contractType',
  'startDate',
  'endDate',
  'actualEndDate',
  'rentAmount',
  'rentCurrency',
  'adjustmentType',
  'adjustmentPeriod',
  'customAdjustmentPct',
  'notes',
  'externalRef',
  'liquidationRules',
] as const;

export type ContractPatchField = (typeof CONTRACT_PATCH_FIELDS)[number];

/**
 * Lo que sigue editable con el contrato en curso (Activo o Vencido): ni alquiler, ni inicio, ni reglas.
 * El estado lo gobierna la máquina de estados (`assertTransition`): activar va por su ruta.
 */
const IN_FORCE: readonly ContractPatchField[] = ['status', 'notes', 'endDate', 'actualEndDate', 'externalRef'];

export const EDITABLE_FIELDS_BY_STATUS: Readonly<Record<ContractStatus, readonly ContractPatchField[]>> = {
  [ContractStatus.Borrador]: CONTRACT_PATCH_FIELDS,
  [ContractStatus.Activo]: IN_FORCE,
  [ContractStatus.Vencido]: IN_FORCE,
  [ContractStatus.Rescindido]: ['status', 'notes'],
  [ContractStatus.Renovado]: ['status', 'notes'],
  [ContractStatus.Archivado]: ['status', 'notes'],
};

const CLOSED: readonly string[] = [ContractStatus.Rescindido, ContractStatus.Renovado, ContractStatus.Archivado];

/** 409 si alguno de los campos cambiados no se puede corregir en ese estado. */
export function assertFieldsEditable(status: string, changed: readonly string[]): void {
  const allowed = (EDITABLE_FIELDS_BY_STATUS[status as ContractStatus] ?? []) as readonly string[];
  const blocked = changed.filter((field) => !allowed.includes(field));
  if (blocked.length === 0) return;
  throw new ConflictException(
    CLOSED.includes(status)
      ? { error: 'CONTRACT_CLOSED', message: `A closed contract only accepts notes and status changes: ${blocked.join(', ')}`, fields: blocked }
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
 * activación corran a la vez.
 */
export async function lockContract(tx: any, tenantId: string, id: string, include?: Record<string, unknown>) {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM contracts WHERE id = ${id} AND "tenantId" = ${tenantId} FOR UPDATE`);
  return tx.contract.findFirst({ where: { id }, ...(include ? { include } : {}) });
}
