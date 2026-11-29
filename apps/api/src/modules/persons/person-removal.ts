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
 * - Su perfil de proveedor vivo cae con ella, con la misma fecha y el mismo autor: no queda un
 *   perfil vivo colgando de una persona eliminada. La pausa (`isActive`) del perfil no se toca.
 *   Un perfil que ya estaba dado de baja (la persona dejó de ser proveedor antes) conserva su fecha.
 *   Si algún día se restaura una persona, vuelven los perfiles cuyo `deletedAt` es el de ella.
 * - Su credencial del portal queda inactiva (`isActive = false`) y sus sesiones se revocan;
 *   además el portal ya no acepta a una persona eliminada al ingresar, al renovar la sesión ni
 *   en cada pedido. Restaurar a la persona NO reactiva la credencial: hay que volver a invitarla.
 */
export async function softDeletePerson(tx: any, personId: string, userId: string | null | undefined) {
  const data = softDeleteData(userId);
  const person = await tx.person.update({ where: { id: personId }, data: { ...data, isActive: false } });
  // La extensión agrega `deletedAt: null` al where: solo caen los interesados vivos.
  const leads = await tx.lead.updateMany({
    where: { personId, status: { notIn: [...CLOSED_LEAD_STATUSES] } },
    data: { ...data, deletedVia: personId, isActive: false },
  });
  // La extensión solo ve perfiles vivos: uno ya eliminado no se vuelve a marcar.
  const profile = await tx.providerProfile.findFirst({ where: { personId } });
  if (profile) await tx.providerProfile.update({ where: { id: profile.id }, data });
  const credential = await tx.inquilinoCredential.findFirst({ where: { personId, isActive: true } });
  if (credential) await tx.inquilinoCredential.update({ where: { id: credential.id }, data: { isActive: false } });
  await tx.portalRefreshToken.updateMany({ where: { personId, isRevoked: false }, data: { isRevoked: true } });
  return {
    person,
    leadsDeleted: leads.count as number,
    providerProfileId: (profile?.id ?? null) as string | null,
    credentialId: (credential?.id ?? null) as string | null,
  };
}
