import { completeReply, holdReplyAgain, releaseReplyHold, REPLY_HOLD_TRANSITIONS } from './reply-hold';

interface Conv {
  id: string;
  status: string;
  firstResponseAt: Date | null;
  replyHeldAt: Date | null;
}

/** Cliente mínimo: una consulta, sus respuestas (con el estado de su mensaje) y `updateMany` con los filtros que usa la retención. */
function fakeDb(conv: Conv, replies: { outboxMessageId: string; status: string }[]) {
  return {
    conversationMessage: {
      findFirst: async ({ where }: any) => {
        expect(where.isAutoReply).toBe(false);
        const r = replies.find((x) => x.outboxMessageId === where.outboxMessageId);
        return r ? { conversationId: conv.id } : null;
      },
      count: async ({ where }: any) =>
        replies.filter((r) => r.outboxMessageId !== where.outboxMessageId.not && where.outboxMessage.is.status.in.includes(r.status)).length,
    },
    conversation: {
      updateMany: async ({ where, data }: any) => {
        if (where.id !== conv.id) return { count: 0 };
        if ('firstResponseAt' in where && conv.firstResponseAt !== where.firstResponseAt) return { count: 0 };
        if (where.replyHeldAt?.not === null && conv.replyHeldAt === null) return { count: 0 };
        if (where.status?.notIn?.includes(conv.status)) return { count: 0 };
        Object.assign(conv, data);
        return { count: 1 };
      },
    },
  };
}

const NOW = new Date('2026-11-29T12:00:00Z');
const HELD = new Date('2026-11-29T10:00:00Z');
const conv = (over: Partial<Conv> = {}): Conv => ({ id: 'c1', status: 'EnCurso', firstResponseAt: null, replyHeldAt: HELD, ...over });

describe('retención de la respuesta de una consulta (tabla de transiciones)', () => {
  it('CP-2239 — la tabla documentada cubre las once transiciones', () => {
    expect([...REPLY_HOLD_TRANSITIONS]).toEqual([
      'enqueue', 'hold', 'auto-retry', 'sent', 'failed', 'blocked', 'cancelled', 'expired', 'stale', 'manual-retry', 'reopen',
    ]);
  });

  it('despachar (sent): fija la primera respuesta y limpia la retención', async () => {
    const c = conv();
    await completeReply(fakeDb(c, [{ outboxMessageId: 'm1', status: 'Sent' }]), 'm1', NOW);
    expect(c).toMatchObject({ firstResponseAt: NOW, replyHeldAt: null });
  });

  it('despachar con la retención ya limpia (la consulta se reabrió): no cumple el plazo nuevo', async () => {
    const c = conv({ replyHeldAt: null });
    await completeReply(fakeDb(c, [{ outboxMessageId: 'm1', status: 'Sent' }]), 'm1', NOW);
    expect(c).toMatchObject({ firstResponseAt: null, replyHeldAt: null });
  });

  it.each(['failed', 'blocked', 'cancelled', 'expired', 'stale'])('%s: libera la retención y no toca la primera respuesta', async (status) => {
    const c = conv();
    await releaseReplyHold(fakeDb(c, [{ outboxMessageId: 'm1', status }]), 'm1');
    expect(c).toMatchObject({ firstResponseAt: null, replyHeldAt: null });
  });

  it('con otra respuesta de la misma consulta todavía esperando en la cola, la retención se mantiene', async () => {
    const c = conv();
    await releaseReplyHold(
      fakeDb(c, [
        { outboxMessageId: 'm1', status: 'Failed' },
        { outboxMessageId: 'm2', status: 'Pending' },
      ]),
      'm1',
    );
    expect(c.replyHeldAt).toEqual(HELD);
  });

  it('reintentar a mano: retiene otra vez si la consulta sigue sin primera respuesta y no está cerrada', async () => {
    const open = conv({ replyHeldAt: null });
    await holdReplyAgain(fakeDb(open, [{ outboxMessageId: 'm1', status: 'Pending' }]), 'm1', NOW);
    expect(open.replyHeldAt).toEqual(NOW);

    const answered = conv({ replyHeldAt: null, firstResponseAt: HELD });
    await holdReplyAgain(fakeDb(answered, [{ outboxMessageId: 'm1', status: 'Pending' }]), 'm1', NOW);
    expect(answered.replyHeldAt).toBeNull();

    const closed = conv({ replyHeldAt: null, status: 'Resuelta' });
    await holdReplyAgain(fakeDb(closed, [{ outboxMessageId: 'm1', status: 'Pending' }]), 'm1', NOW);
    expect(closed.replyHeldAt).toBeNull();
  });

  it('un mensaje que no es una respuesta de la bandeja no toca ninguna consulta', async () => {
    const c = conv();
    const db = fakeDb(c, []);
    await completeReply(db, 'otro', NOW);
    await releaseReplyHold(db, 'otro');
    await holdReplyAgain(db, 'otro', NOW);
    expect(c).toMatchObject({ firstResponseAt: null, replyHeldAt: HELD });
  });
});
