import type { ReadResource } from '@realfy/shared';
import type { TenantContextService } from '../tenant/tenant-context.service';
import type { ReadPolicyService } from './read-policy.service';
import { DEFAULT_MASKED_RESOURCES, fieldsToMask, maskFields } from './mask';

/**
 * Recursos que el usuario del pedido no puede leer, para lo que no pasa por el enmascarado de la respuesta (un PDF,
 * una planilla, las variables de un documento). Fuera de un pedido del personal (un proceso programado, el portal)
 * no hay a quién ocultarle nada: devuelve []. Si la política no se puede cargar, todos (falla cerrado).
 */
export async function unreadableForCurrentUser(
  policies: ReadPolicyService | undefined,
  tenantContext: TenantContextService,
  resources: readonly ReadResource[] = DEFAULT_MASKED_RESOURCES,
): Promise<ReadResource[]> {
  if (!policies) return [];
  const roles = tenantContext.getUserRoles();
  if (!roles.length) return [];
  return policies.unreadable(tenantContext.getTenantId(), roles, resources);
}

/** Copia del valor con los campos de los recursos dados en null (o el valor tal cual si no hay ninguno). */
export function maskResources<T>(value: T, resources: readonly ReadResource[]): T {
  return resources.length ? maskFields(value, fieldsToMask(resources)) : value;
}
