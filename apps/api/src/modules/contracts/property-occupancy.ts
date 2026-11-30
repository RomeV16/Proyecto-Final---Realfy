import {
  ContractStatus,
  ContractType,
  PropertyOperationType,
  PropertyState,
  findTransitionPath,
} from '@realfy/shared';
import { applyOperationTransition } from '../properties/operation-state';
import { lockPropertyRow, lockPropertyRowEvenIfDeleted } from '../properties/property-lock';
import { PENDING_HANDOVER } from './contract-end';

/** Qué operación ocupa cada tipo de contrato y en qué estado la deja. La venta no ocupa nada. */
const OCCUPATION: Partial<Record<string, { operationType: PropertyOperationType; state: PropertyState }>> = {
  [ContractType.Alquiler]: { operationType: PropertyOperationType.Alquiler, state: PropertyState.Alquilado },
  [ContractType.AlquilerTemporario]: { operationType: PropertyOperationType.Temporario, state: PropertyState.Ocupado },
};

/** El alquiler ocupa la operación de alquiler (Alquilado) y el alquiler temporario la temporaria (Ocupado). */
export function occupiesRentalOperation(contractType: string): boolean {
  return contractType in OCCUPATION;
}

/** Operación y estado que fija un contrato de ese tipo. */
export function occupationOf(contractType: string) {
  return OCCUPATION[contractType];
}

export type OccupyResult =
  | { outcome: 'created'; operationId: string }
  | { outcome: 'moved'; operationId: string; steps: PropertyState[] }
  | { outcome: 'unchanged' }
  | { outcome: 'unreachable'; from: PropertyState };

/**
 * Deja la operación de alquiler de la propiedad en Alquilado, recorriendo
 * transiciones válidas de la máquina de estados. Si no tenía operación de
 * alquiler la crea ya alquilada. No valida el contrato: eso es de quien llama
 * (la activación o el importador). `unreachable` es que la máquina no tiene
 * camino desde el estado actual (por ejemplo, archivada).
 */
export async function occupyRentalOperation(
  tx: any,
  tenantId: string,
  propertyId: string,
  contractType: string = ContractType.Alquiler,
): Promise<OccupyResult> {
  const target = OCCUPATION[contractType] ?? OCCUPATION[ContractType.Alquiler]!;
  // Se turna con los cambios de estado a mano y con otros contratos de la misma propiedad.
  await lockPropertyRow(tx, propertyId);
  const operation = await tx.propertyOperation.findFirst({
    where: { propertyId, operationType: target.operationType },
  });

  if (!operation) {
    const created = await tx.propertyOperation.create({
      data: {
        tenantId,
        propertyId,
        operationType: target.operationType,
        state: target.state,
      },
    });
    return { outcome: 'created', operationId: created.id };
  }

  const from = operation.state as PropertyState;
  const path = findTransitionPath(target.operationType, from, target.state);
  if (!path) return { outcome: 'unreachable', from };
  if (path.length === 0) return { outcome: 'unchanged' };

  let current: PropertyState = from;
  for (const step of path) {
    await applyOperationTransition(tx, { ...operation, state: current }, step);
    current = step;
  }
  return { outcome: 'moved', operationId: operation.id, steps: [from, ...path] };
}

/**
 * Devuelve la operación de alquiler a Disponible cuando el contrato que deja
 * de estar activo era el último alquiler activo de la propiedad. Si alguien ya
 * movió la operación a otro estado, se respeta. Devuelve la operación movida.
 */
export async function releaseRentalOperation(
  tx: any,
  contract: { id: string; propertyId: string; contractType: string },
): Promise<{ operationId: string; from: PropertyState } | null> {
  const target = OCCUPATION[contract.contractType];
  if (!target) return null;
  // Una propiedad eliminada (con un rescindido de antes, pendiente de entrega) también se libera, y bajo el mismo
  // bloqueo de su fila: si no, dos entregas simultáneas se verían ocupando la una a la otra y ninguna la liberaría,
  // y una restauración simultánea no se turnaría con la entrega.
  if (!(await lockPropertyRow(tx, contract.propertyId))) await lockPropertyRowEvenIfDeleted(tx, contract.propertyId);

  const stillActive = await tx.contract.count({
    where: {
      propertyId: contract.propertyId,
      contractType: contract.contractType,
      id: { not: contract.id },
      // Otro alquiler activo, o un rescindido cuyas llaves no volvieron, la sigue ocupando.
      OR: [{ status: ContractStatus.Activo }, PENDING_HANDOVER],
    },
  });
  if (stillActive > 0) return null;

  const operation = await tx.propertyOperation.findFirst({
    where: { propertyId: contract.propertyId, operationType: target.operationType },
  });
  if (!operation || operation.state !== target.state) return null;

  await applyOperationTransition(tx, operation, PropertyState.Disponible);
  return { operationId: operation.id, from: operation.state as PropertyState };
}
