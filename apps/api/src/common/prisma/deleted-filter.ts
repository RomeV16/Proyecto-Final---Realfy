import { ForbiddenException } from '@nestjs/common';
import type { DeletedFilter, UserRole } from '@realfy/shared';
import { includeDeleted, onlyDeleted } from './soft-delete';

/**
 * Condición del `where` raíz para el parámetro `deleted` de un listado (ADR-0020). Con
 * `exclude` no agrega nada: la extensión ya oculta lo eliminado.
 */
export function deletedWhere(filter: DeletedFilter): Record<string, unknown> {
  if (filter === 'include') return includeDeleted();
  if (filter === 'only') return onlyDeleted();
  return {};
}

/**
 * `deleted=include` lo pide cualquiera con lectura (los selectores de históricos);
 * `deleted=only`, la vista de eliminados, solo los roles que pueden eliminar.
 */
export function assertDeletedFilterAllowed(
  filter: DeletedFilter,
  roles: readonly (UserRole | string)[],
  allowed: readonly (UserRole | string)[],
): void {
  if (filter !== 'only') return;
  if (roles.some((role) => allowed.includes(role))) return;
  throw new ForbiddenException({
    error: 'DELETED_VIEW_FORBIDDEN',
    message: 'Solo quien puede eliminar ve la lista de eliminados.',
  });
}

export interface DeletedBy {
  id: string;
  name: string;
}

interface UserClient {
  user: { findMany(args: any): Promise<Array<{ id: string; firstName: string; lastName: string }>> };
}

/**
 * Agrega `deletedBy { id, name }` a cada fila (o `null`) con una sola consulta por los
 * usuarios que eliminaron. `deletedById` no tiene clave foránea, así que no se puede
 * incluir como relación; un usuario que ya no existe queda con su id y sin nombre.
 */
export async function withDeletedBy<T extends { deletedById?: string | null }>(
  client: UserClient,
  rows: T[],
): Promise<Array<T & { deletedBy: DeletedBy | null }>> {
  const ids = [...new Set(rows.map((r) => r.deletedById).filter((id): id is string => !!id))];
  const users = ids.length
    ? await client.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } })
    : [];
  const names = new Map(users.map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()]));
  return rows.map((r) => ({
    ...r,
    deletedBy: r.deletedById ? { id: r.deletedById, name: names.get(r.deletedById) ?? '' } : null,
  }));
}
