import { LeadStatus } from '@realfy/shared';
import { AuditService } from '../../common/audit/audit.service';
import { softDeleteData } from '../../common/prisma/soft-delete';
import { auditJson } from '../cash/cash.errors';
import { revokePortalSessions } from '../portal-auth/portal-sessions';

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
 * - Su credencial del portal queda inactiva (`isActive = false`), sus sesiones se revocan y sus invitaciones
 *   pendientes vencen; además el portal ya no acepta a una persona eliminada al ingresar, al renovar la sesión
 *   ni en cada pedido. Restaurar a la persona NO reactiva la credencial: hay que volver a invitarla.
 *
 * Cada perfil, credencial o invitación que cae deja su registro de auditoría (`person-delete-cascade`), también
 * cuando la baja viene de `DELETE /providers/:id`.
 */
export async function softDeletePerson(tx: any, personId: string, userId: string | null | undefined, audit: AuditService) {
  const data = softDeleteData(userId);
  const person = await tx.person.update({ where: { id: personId }, data: { ...data, isActive: false } });
  // La extensión agrega `deletedAt: null` al where: solo caen los interesados vivos.
  const leads = await tx.lead.updateMany({
    where: { personId, status: { notIn: [...CLOSED_LEAD_STATUSES] } },
    data: { ...data, deletedVia: personId, isActive: false },
  });
  const cascade = await cascadePersonRemoval(tx, personId, data, audit);
  return {
    person,
    leadsDeleted: leads.count as number,
    ...cascade,
  };
}

/**
 * Lo que cae con una persona eliminada y no es ella misma: su perfil de proveedor vivo, su credencial del portal,
 * sus sesiones y sus invitaciones pendientes. Lo usan la baja de la persona y la unión de personas (la absorbida).
 */
export async function cascadePersonRemoval(
  tx: any,
  personId: string,
  data: { deletedAt: Date; deletedById: string | null },
  audit: AuditService,
) {
  const metadata = { operation: 'person-delete-cascade', personId };
  // La extensión solo ve perfiles vivos: uno ya eliminado no se vuelve a marcar.
  const profile = await tx.providerProfile.findFirst({ where: { personId } });
  if (profile) {
    await tx.providerProfile.update({ where: { id: profile.id }, data: { deletedAt: data.deletedAt, deletedById: data.deletedById } });
    await audit.record(tx, {
      action: 'UPDATE',
      entity: 'ProviderProfile',
      entityId: profile.id,
      before: auditJson(profile),
      after: auditJson({ ...profile, deletedAt: data.deletedAt, deletedById: data.deletedById }),
      metadata,
    });
  }

  // También la credencial ya desactivada: el correo de acceso se libera siempre (una persona eliminada no ocupa el correo
  // de otra; al volver, se la invita de nuevo).
  const credential = await tx.portalCredential.findFirst({ where: { personId } });
  if (credential) {
    await tx.portalCredential.update({ where: { id: credential.id }, data: { isActive: false, loginEmail: null } });
    // Sin el hash de la clave.
    const { passwordHash: _hash, ...safe } = credential;
    await audit.record(tx, {
      action: 'UPDATE',
      entity: 'PortalCredential',
      entityId: credential.id,
      before: auditJson(safe),
      after: auditJson({ ...safe, isActive: false, loginEmail: null }),
      metadata,
    });
  }
  // Revocar en bloque también vence: la gracia del refresco no devuelve una sesión a un token así.
  await revokePortalSessions(tx, { personId });

  // Una invitación pendiente de una persona eliminada deja de valer: vence ahora.
  const now = new Date();
  const invitations: any[] = await tx.portalInvitation.findMany({ where: { personId, acceptedAt: null, expiresAt: { gt: now } } });
  if (invitations.length) {
    await tx.portalInvitation.updateMany({ where: { id: { in: invitations.map((i) => i.id) } }, data: { expiresAt: now } });
    for (const { token: _token, ...safe } of invitations) {
      await audit.record(tx, {
        action: 'UPDATE',
        entity: 'PortalInvitation',
        entityId: safe.id,
        before: auditJson(safe),
        after: auditJson({ ...safe, expiresAt: now }),
        metadata,
      });
    }
  }

  // Los enlaces del portal abiertos (invitación, restablecimiento) dejan de servir y lo que seguía en cola se cancela.
  const links: { id: string; purpose: string }[] = await tx.accessLink.findMany({
    where: { personId, purpose: { in: ['PortalInvitation', 'PortalPasswordReset'] }, usedAt: null, revokedAt: null },
    select: { id: true, purpose: true },
  });
  if (links.length) {
    const ids = links.map((l) => l.id);
    await tx.accessLink.updateMany({ where: { id: { in: ids } }, data: { revokedAt: now } });
    await tx.messageOutbox.updateMany({
      where: { relatedType: 'AccessLink', relatedId: { in: ids }, status: { in: ['Pending', 'Blocked'] } },
      data: { status: 'Cancelled', statusReason: 'PERSON_DELETED', nextAttemptAt: null, vars: {} },
    });
    // Sin el hash del token: la auditoría solo dice que el enlace dejó de servir.
    for (const { id, purpose } of links) {
      await audit.record(tx, {
        action: 'UPDATE',
        entity: 'AccessLink',
        entityId: id,
        before: { purpose, revokedAt: null },
        after: { purpose, revokedAt: now },
        metadata,
      });
    }
  }

  return {
    providerProfileId: (profile?.id ?? null) as string | null,
    credentialId: (credential?.id ?? null) as string | null,
    invitationIds: invitations.map((i) => i.id as string),
  };
}
