import { ConflictException } from '@nestjs/common';
import { ContractStatus, ContractType, PropertyOperationType, PropertyState } from '@realfy/shared';

/** Contrato que ocupa cada tipo de operación (la venta no se ocupa con un contrato). */
const OCCUPYING_CONTRACT: Partial<Record<string, ContractType>> = {
  [PropertyOperationType.Alquiler]: ContractType.Alquiler,
  [PropertyOperationType.Temporario]: ContractType.AlquilerTemporario,
};

/** Contrato que retiene a cada operación para archivarla: el que la ocupa o, en la venta, el de venta. */
const ARCHIVE_HOLDING_CONTRACT: Partial<Record<string, ContractType>> = {
  ...OCCUPYING_CONTRACT,
  [PropertyOperationType.Venta]: ContractType.Venta,
};

const OCCUPIED_STATES: readonly string[] = [PropertyState.Alquilado, PropertyState.Ocupado];

async function activeContracts(db: any, propertyId: string, contractType?: ContractType) {
  return db.contract.findMany({
    where: { propertyId, status: ContractStatus.Activo, ...(contractType ? { contractType } : {}) },
    select: { id: true, status: true, startDate: true, endDate: true, property: { select: { title: true } } },
    orderBy: { startDate: 'asc' },
    take: 5,
  });
}

function contractsInfo(contracts: any[]) {
  return contracts.map((c) => ({
    id: c.id,
    status: c.status,
    property: c.property?.title ?? null,
    startDate: c.startDate.toISOString().slice(0, 10),
    endDate: c.endDate.toISOString().slice(0, 10),
  }));
}

/**
 * Reglas de un cambio de estado hecho a mano sobre una operación. Alquilado, Ocupado y Vendido los fija el
 * sistema desde los contratos y las ventas: acá se rechaza todo lo que los contradiga con 409.
 * `db` es el cliente o la transacción.
 */
export async function assertManualTransition(
  db: any,
  operation: { operationType: string; state: string; propertyId: string },
  to: PropertyState,
): Promise<void> {
  const from = operation.state;
  const contractType = OCCUPYING_CONTRACT[operation.operationType];

  if (to === PropertyState.Archivado) {
    // Solo retiene el contrato que ocupa ESA operación: una propiedad alquilada y en venta archiva la venta.
    const holding = ARCHIVE_HOLDING_CONTRACT[operation.operationType];
    const held = holding ? await activeContracts(db, operation.propertyId, holding) : [];
    if (held.length > 0) {
      throw new ConflictException({
        error: 'ARCHIVE_WITH_ACTIVE_CONTRACT',
        message: 'No se puede archivar: la propiedad tiene un contrato activo. Finalizá o rescindí el contrato primero.',
        contracts: contractsInfo(held),
      });
    }
  }

  if (OCCUPIED_STATES.includes(to) && !OCCUPIED_STATES.includes(from)) {
    const held = contractType ? await activeContracts(db, operation.propertyId, contractType) : [];
    if (held.length === 0) {
      throw new ConflictException({
        error: 'STATE_NEEDS_ACTIVE_CONTRACT', params: { state: to },
        message: `No se puede pasar a ${to}: la propiedad no tiene un contrato activo. El estado lo fija el contrato al activarse.`,
      });
    }
  }

  if (OCCUPIED_STATES.includes(from) && !OCCUPIED_STATES.includes(to) && contractType) {
    const held = await activeContracts(db, operation.propertyId, contractType);
    if (held.length > 0) {
      throw new ConflictException({
        error: 'STATE_HELD_BY_ACTIVE_CONTRACT', params: { state: from },
        message: `No se puede salir de ${from}: la propiedad tiene un contrato activo. Finalizá o rescindí el contrato primero.`,
        contracts: contractsInfo(held),
      });
    }
  }

  if (to === PropertyState.Vendido) {
    const closed = await db.salesOperation.count({ where: { propertyId: operation.propertyId, status: 'Escriturada' } });
    if (closed === 0) {
      throw new ConflictException({
        error: 'STATE_NEEDS_CLOSED_SALE',
        message: 'No se puede pasar a Vendido: la propiedad no tiene una venta escriturada. El estado lo fija la venta al cerrarse.',
      });
    }
  }
}
