import { MessageStatus } from '@realfy/shared';

/**
 * Retención de la respuesta de una consulta de la bandeja.
 *
 * Una respuesta del equipo (no la autorrespuesta) cumple el plazo de primera respuesta recién cuando el mensaje SALE.
 * Mientras está en la cola (por el envío apagado, un proveedor sin configurar o simplemente porque falta la vuelta del
 * despacho; las respuestas no pasan por el horario de silencio) la consulta queda «retenida»: `replyHeldAt` fijado, el plazo no vence ni avisa. Si el mensaje no sale
 * (falla, se bloquea, se cancela, vence sin enviar), la retención se libera y el plazo vuelve a correr.
 *
 * Qué pasa en cada transición de un mensaje de la bandeja (lo comprueba `reply-hold.spec.ts` y el e2e de la bandeja):
 *
 * | Transición                                              | replyHeldAt             | firstResponseAt        |
 * | ------------------------------------------------------- | ----------------------- | ---------------------- |
 * | Encolar la respuesta (cualquier modo)                   | se fija                 | sin cambio             |
 * | Retenerla (envío apagado, proveedor sin configurar)      | se mantiene             | sin cambio             |
 * | Reintento automático tras un error que se puede repetir | se mantiene             | sin cambio             |
 * | Despachar (el proveedor lo acepta)                      | se limpia               | se fija al enviarse    |
 * | Fallar (agota intentos o el proveedor lo rechaza)       | se libera (*)           | sin cambio             |
 * | Bloquear (lista permitida, consentimiento)              | se libera (*)           | sin cambio             |
 * | Cancelar a mano                                         | se libera (*)           | sin cambio             |
 * | Cancelar porque la persona fue eliminada (PERSON_DELETED) | se libera (*)       | sin cambio             |
 * | Vencer sin enviar (más viejo que el máximo)             | se libera (*)           | sin cambio             |
 * | Quedar «enviándose» y cortarse (`failStale`)            | se libera (*)           | sin cambio             |
 * | Reintentar a mano (Failed/Blocked/Cancelled/Expired)    | se fija otra vez (**)   | sin cambio             |
 * | La consulta resuelta se reabre por un mensaje nuevo     | se limpia               | se pone en nulo        |
 * | Salió y después el proveedor informa que falló (rebote) | sin cambio (ya nula)    | se pone en nulo (***)  |
 *
 * (*) Solo si no queda otra respuesta de esa consulta esperando en la cola.
 * (**) Solo si la consulta sigue sin primera respuesta y no está cerrada.
 * (***) Solo si esa era la única respuesta del equipo que salió: la consulta deja de figurar como respondida, el
 * plazo vuelve a correr (ya vencido, el vigilante la marca y avisa) y se avisa al responsable. Si otra respuesta del
 * equipo sigue en la cola, la consulta queda retenida (`replyHeldAt` fijado) para que al salir esa quede respondida.
 * Un mensaje que sale cuando la retención ya no está vigente (la consulta se reabrió) no cumple el plazo nuevo.
 */
export const REPLY_HOLD_TRANSITIONS = [
  'enqueue',
  'hold',
  'auto-retry',
  'sent',
  'failed',
  'blocked',
  'cancelled',
  'person-deleted',
  'expired',
  'stale',
  'manual-retry',
  'reopen',
  'failed-after-sent',
] as const;

/** Estados de la cola en los que un mensaje todavía puede salir. */
const WAITING = [MessageStatus.Pending, MessageStatus.Sending];
/** Estados de una consulta cerrada: reintentar a mano una respuesta vieja no la vuelve a retener. */
const CLOSED_CONVERSATION = ['Resuelta', 'Archivada'];

/** Lo mínimo del cliente de Prisma que usa la retención (el de la inmobiliaria, ya acotado por tenant). */
export interface ReplyHoldDb {
  conversationMessage: { findFirst(args: any): PromiseLike<any>; count(args: any): PromiseLike<any> };
  conversation: { updateMany(args: any): PromiseLike<any>; findUnique(args: any): PromiseLike<any> };
}

async function conversationOf(db: ReplyHoldDb, outboxMessageId: string): Promise<string | null> {
  const reply = await db.conversationMessage.findFirst({
    where: { outboxMessageId, isAutoReply: false },
    select: { conversationId: true },
  });
  return reply?.conversationId ?? null;
}

/** La respuesta salió: cumple el plazo, solo si la retención seguía vigente. */
export async function completeReply(db: ReplyHoldDb, outboxMessageId: string, now: Date): Promise<void> {
  const conversationId = await conversationOf(db, outboxMessageId);
  if (!conversationId) return;
  await db.conversation.updateMany({
    where: { id: conversationId, firstResponseAt: null, replyHeldAt: { not: null } },
    data: { firstResponseAt: now, replyHeldAt: null },
  });
}

/** La respuesta no va a salir: se libera la retención, salvo que haya otra respuesta de la consulta esperando. */
export async function releaseReplyHold(db: ReplyHoldDb, outboxMessageId: string): Promise<void> {
  const conversationId = await conversationOf(db, outboxMessageId);
  if (!conversationId) return;
  const others = await db.conversationMessage.count({
    where: {
      conversationId,
      isAutoReply: false,
      outboxMessageId: { not: outboxMessageId },
      outboxMessage: { is: { status: { in: WAITING } } },
    },
  });
  if (others > 0) return;
  await db.conversation.updateMany({
    where: { id: conversationId, firstResponseAt: null, replyHeldAt: { not: null } },
    data: { replyHeldAt: null },
  });
}

/** Una respuesta vuelve a la cola a mano: la consulta se retiene otra vez si todavía espera su primera respuesta. */
export async function holdReplyAgain(db: ReplyHoldDb, outboxMessageId: string, now: Date): Promise<void> {
  const conversationId = await conversationOf(db, outboxMessageId);
  if (!conversationId) return;
  await db.conversation.updateMany({
    where: { id: conversationId, firstResponseAt: null, status: { notIn: CLOSED_CONVERSATION as any[] } },
    data: { replyHeldAt: now },
  });
}

/** La consulta que dejó de figurar como respondida porque su respuesta falló después de salir. */
export interface ReopenedConversation {
  id: string;
  tenantId: string;
  assigneeUserId: string | null;
  label: string;
}

/**
 * El proveedor informa que una respuesta que ya había salido falló (rebote, WhatsApp rechazado): si era la única
 * respuesta del equipo que salió, la consulta deja de figurar como respondida y su plazo vuelve a correr. Devuelve la
 * consulta para avisar al responsable, o `null` si no corresponde (no era una respuesta de la bandeja, había otra
 * respuesta entregada o la consulta ya está cerrada).
 */
export async function reopenAfterFailedDelivery(db: ReplyHoldDb, outboxMessageId: string): Promise<ReopenedConversation | null> {
  const conversationId = await conversationOf(db, outboxMessageId);
  if (!conversationId) return null;
  const delivered = await db.conversationMessage.count({
    where: {
      conversationId,
      isAutoReply: false,
      outboxMessageId: { not: outboxMessageId },
      outboxMessage: { is: { status: { in: [MessageStatus.Sent, MessageStatus.Delivered, MessageStatus.Read] } } },
    },
  });
  if (delivered > 0) return null;
  // Si otra respuesta del equipo sigue en la cola o enviándose, la consulta sigue retenida para que, al salir esa,
  // quede respondida; si no, el plazo vuelve a correr.
  const waiting = await db.conversationMessage.count({
    where: {
      conversationId,
      isAutoReply: false,
      outboxMessageId: { not: outboxMessageId },
      outboxMessage: { is: { status: { in: WAITING } } },
    },
  });
  const { count } = await db.conversation.updateMany({
    where: { id: conversationId, firstResponseAt: { not: null }, status: { notIn: CLOSED_CONVERSATION as any[] } },
    data: { firstResponseAt: null, replyHeldAt: waiting > 0 ? new Date() : null },
  });
  if (count === 0) return null;
  const conv = await db.conversation.findUnique({
    where: { id: conversationId },
    select: { id: true, tenantId: true, assigneeUserId: true, counterpartName: true, address: true },
  });
  return conv
    ? { id: conv.id, tenantId: conv.tenantId, assigneeUserId: conv.assigneeUserId, label: conv.counterpartName ?? conv.address }
    : null;
}
