import { ListingStatus, PropertyOperationType, PropertyState, findTransitionPath } from '@realfy/shared';
import { AuditService } from '../../common/audit/audit.service';
import { auditJson } from '../cash/cash.errors';
import { applyOperationTransition } from '../properties/operation-state';
import { lockPropertyRow } from '../properties/property-lock';

export type SoldOutcome = 'moved' | 'created' | 'unchanged' | 'unreachable';

/**
 * Al escriturar una venta, la operación de venta de la propiedad pasa a Vendido en la misma transacción y sus avisos
 * dejan de publicarse. Si la propiedad no tenía operación de venta se crea ya vendida; si no hay camino hasta Vendido
 * (operación archivada) no se toca. Escriturada es un estado final: la venta no se revierte, así que Vendido tampoco.
 */
export async function markOperationSold(
  tx: any,
  audit: AuditService,
  tenantId: string,
  propertyId: string,
  salesOpId: string,
): Promise<SoldOutcome> {
  await lockPropertyRow(tx, propertyId);
  const operation = await tx.propertyOperation.findFirst({
    where: { propertyId, operationType: PropertyOperationType.Venta },
  });

  let outcome: SoldOutcome;
  let before: unknown = null;
  let after: unknown;
  if (!operation) {
    after = await tx.propertyOperation.create({
      data: { tenantId, propertyId, operationType: PropertyOperationType.Venta, state: PropertyState.Vendido },
    });
    outcome = 'created';
  } else {
    before = operation;
    const path = findTransitionPath(PropertyOperationType.Venta, operation.state as PropertyState, PropertyState.Vendido);
    if (path === null) return 'unreachable';
    if (path.length === 0) return 'unchanged';
    let current = operation;
    for (const step of path) {
      current = await applyOperationTransition(tx, current, step);
    }
    after = current;
    outcome = 'moved';
  }

  // Una propiedad vendida no se ofrece más: los avisos publicados de la venta se pausan.
  await tx.propertyListing.updateMany({
    where: { propertyId, operationType: PropertyOperationType.Venta, status: ListingStatus.Publicado },
    data: { status: ListingStatus.Pausado },
  });

  await audit.record(tx, {
    action: 'UPDATE',
    entity: 'PropertyOperation',
    entityId: (after as { id: string }).id,
    before: auditJson(before),
    after: auditJson(after),
    metadata: { operation: 'property-operation-sold', propertyId, salesOpId },
  });
  return outcome;
}
