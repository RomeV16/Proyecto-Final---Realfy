import { ConflictException } from '@nestjs/common';
import { PropertyState, getPropertyMachine } from '@realfy/shared';
import { assertTransition } from '../../common/errors/assert-transition';

/** Lo mínimo de una operación de propiedad que hace falta para moverla de estado. */
export interface OperationRef {
  id: string;
  operationType: string;
  state: string;
}

/**
 * Pasa una operación de propiedad a `to` validando la transición contra la
 * máquina de estados de su tipo y escribe el nuevo estado. Es el único lugar
 * que cambia `propertyOperation.state` por una transición: lo usan tanto el
 * endpoint de transición como la activación de un contrato.
 *
 * `db` es el cliente de Prisma o una transacción. `beforeWrite` corre después de validar la máquina
 * de estados y antes de escribir (reglas que dependen de otras tablas).
 */
export async function applyOperationTransition(
  db: any,
  operation: OperationRef,
  to: PropertyState,
  beforeWrite?: () => Promise<void>,
): Promise<any> {
  assertTransition(
    getPropertyMachine(operation.operationType as any),
    operation.state as PropertyState,
    to,
  );
  await beforeWrite?.();
  // La escritura es condicional: si otro pedido movió la operación entre la lectura y acá, no se pisa.
  try {
    return await db.propertyOperation.update({
      where: { id: operation.id, state: operation.state as any },
      data: { state: to as any },
    });
  } catch (err) {
    if ((err as { code?: string })?.code === 'P2025') {
      throw new ConflictException({
        error: 'OPERATION_STATE_CHANGED',
        message: 'La operación cambió de estado mientras tanto. Actualizá la pantalla y volvé a intentar.',
      });
    }
    throw err;
  }
}
