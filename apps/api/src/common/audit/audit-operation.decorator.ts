import { SetMetadata, applyDecorators } from '@nestjs/common';
import type { AuditAction } from '@realfy/shared';

export const AUDIT_OPERATION_KEY = 'auditOperation';
export const AUDIT_ACTION_KEY = 'auditAction';
export const AUDIT_BY_SERVICE_KEY = 'auditByService';

/**
 * Nombra la operación en la bitácora cuando el método HTTP no alcanza para
 * distinguirla (por ejemplo, un POST que da de baja a un usuario). Con `action`
 * se declara además cómo se registra: un POST que restaura algo queda como
 * UPDATE y no como CREATE. No agrega valores al enum `AuditAction`.
 */
export const AuditOperation = (operation: string, action?: AuditAction | `${AuditAction}`) =>
  applyDecorators(
    SetMetadata(AUDIT_OPERATION_KEY, operation),
    ...(action ? [SetMetadata(AUDIT_ACTION_KEY, action)] : []),
  );

/**
 * Marca un endpoint cuyo servicio ya deja su propio registro de auditoría,
 * dentro de la transacción y con el contenido completo de lo que quita. El
 * interceptor no escribe en ese caso la fila genérica, que mostraría la
 * entidad y el id del padre sin lo quitado.
 */
export const AuditedByService = () => SetMetadata(AUDIT_BY_SERVICE_KEY, true);
