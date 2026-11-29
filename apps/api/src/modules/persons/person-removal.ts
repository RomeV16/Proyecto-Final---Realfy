import { LeadStatus } from '@realfy/shared';
import { softDeleteData } from '../../common/prisma/soft-delete';

/** Estados de un interesado cerrado: son historia y no caen con su persona. */
export const CLOSED_LEAD_STATUSES = [LeadStatus.Convertido, LeadStatus.Perdido] as const;

/**
 * Elimina una persona en forma lógica (ADR-0020), dentro de la transacción que recibe.
 * Los bloqueos de negocio (contratos abiertos, ventas) los comprueba antes quien llama.
 *
 * - La persona recibe `deletedAt` y `deletedById` y, por la escritura doble de la
 *   transición, `isActive = false`.
 * - Sus interesados abiertos y vivos caen con ella, con `deletedVia` = la persona: un
 *   interesado de alguien eliminado no sigue en el embudo, y al restaurarla vuelven
 *   exactamente estos (no los que ya estaban eliminados antes). Los convertidos y los
 *   perdidos son historia: quedan como están y no cambian los números del embudo.
 * - Sus sesiones del portal se revocan; además el portal ya no acepta a una persona
 *   eliminada al ingresar, al renovar la sesión ni en cada pedido.
 *
 * Eliminar un proveedor es eliminar a su persona: el perfil no se toca y su `isActive`
 * sigue significando solo "pausado".
 */
export async function softDeletePerson(tx: any, personId: string, userId: string | null | undefined) {
  const data = softDeleteData(userId);
  const person = await tx.person.update({ where: { id: personId }, data: { ...data, isActive: false } });
  // La extensión agrega `deletedAt: null` al where: solo caen los interesados vivos.
  const leads = await tx.lead.updateMany({
    where: { personId, status: { notIn: [...CLOSED_LEAD_STATUSES] } },
    data: { ...data, deletedVia: personId, isActive: false },
  });
  await tx.portalRefreshToken.updateMany({ where: { personId, isRevoked: false }, data: { isRevoked: true } });
  return { person, leadsDeleted: leads.count as number };
}
