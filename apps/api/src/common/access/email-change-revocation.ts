import { MessageStatus } from '@prisma/client';
import { TRANSACTIONAL_RELATED_TYPE } from '../messaging/outbox.service';

/**
 * Revoca, dentro de la transacción dada, los cambios de correo abiertos de un usuario. Lo usan los pasos que le cierran
 * la cuenta a un tercero (cambio y restablecimiento de contraseña, cierre de sesiones): un pedido que alguien dejó
 * abierto con una sesión ajena no puede sobrevivir a eso. Devuelve los ids revocados para cancelar lo que quedó en cola.
 */
export async function revokeOpenEmailChangesTx(tx: any, userId: string, actorId: string | null): Promise<string[]> {
  const open: { id: string }[] = await tx.accessLink.findMany({
    where: { purpose: 'StaffEmailChange', userId, usedAt: null, revokedAt: null },
    select: { id: true },
  });
  if (open.length === 0) return [];
  const ids = open.map((o) => o.id);
  await tx.accessLink.updateMany({
    where: { id: { in: ids }, usedAt: null, revokedAt: null },
    data: { revokedAt: new Date(), ...(actorId ? { revokedById: actorId } : {}) },
  });
  return ids;
}

/** Cancela el correo que todavía no salió de esos enlaces y borra el enlace de la bandeja. */
export async function cancelEmailChangeMessages(prisma: any, accessLinkIds: string[]): Promise<void> {
  if (accessLinkIds.length === 0) return;
  await prisma.messageOutbox.updateMany({
    where: {
      relatedType: TRANSACTIONAL_RELATED_TYPE,
      relatedId: { in: accessLinkIds },
      status: { in: [MessageStatus.Pending, MessageStatus.Blocked] },
    },
    data: { status: MessageStatus.Cancelled, statusReason: 'INVITATION_REVOKED', nextAttemptAt: null, vars: {} },
  });
}
