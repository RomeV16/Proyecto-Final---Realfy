import { apiClient } from '@/lib/api-client';

/**
 * Nombre de la propiedad o de la persona a la que apunta un rol ya asignado, con la fecha de su eliminación si
 * la tiene (ADR-0020). Es el único lugar que lee una propiedad o una persona eliminada: no existe un pedido más
 * liviano que el detalle, que también responde por lo eliminado, así que se pide de a uno y solo cuando la ficha
 * lo necesita. Quien lo muestra pone la marca con `useDeletedLabel`. Lanza si el pedido falla.
 */
export async function fetchRoleTargetName(
  kind: 'property' | 'person',
  id: string,
): Promise<{ label: string; deletedAt: string | null }> {
  if (kind === 'property') {
    const property = await apiClient<{ title: string; deletedAt?: string | null }>(`/properties/${id}`);
    return { label: property.title, deletedAt: property.deletedAt ?? null };
  }
  const person = await apiClient<{ firstName: string; lastName: string; deletedAt?: string | null }>(`/persons/${id}`);
  return { label: `${person.firstName} ${person.lastName}`, deletedAt: person.deletedAt ?? null };
}
