import { completeReply, holdReplyAgain, releaseReplyHold, reopenAfterFailedDelivery, REPLY_HOLD_TRANSITIONS } from './reply-hold';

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
        if ('firstResponseAt' in where) {
          const wanted = where.firstResponseAt;
          const matches = wanted && typeof wanted === 'object' && 'not' in wanted ? conv.firstResponseAt !== wanted.not : conv.firstResponseAt === wanted;
          if (!matches) return { count: 0 };
        }
        if (where.replyHeldAt?.not === null && conv.replyHeldAt === null) return { count: 0 };
        if (where.status?.notIn?.includes(conv.status)) return { count: 0 };
        Object.assign(conv, data);
        return { count: 1 };
      },
      findUnique: async () => ({ id: conv.id, tenantId: 't-1', assigneeUserId: 'u-1', counterpartName: 'Iris', address: '5493510000000' }),
    },
  };
}

const NOW = new Date('2026-11-29T12:00:00Z');
const HELD = new Date('2026-11-29T10:00:00Z');
const conv = (over: Partial<Conv> = {}): Conv => ({ id: 'c1', status: 'EnCurso', firstResponseAt: null, replyHeldAt: HELD, ...over });

describe('retención de la respuesta de una consulta (tabla de transiciones)', () => {
  it('CP-2239 — la tabla documentada cubre las trece transiciones', () => {
    expect([...REPLY_HOLD_TRANSITIONS]).toEqual([
      'enqueue', 'hold', 'auto-retry', 'sent', 'failed', 'blocked', 'cancelled', 'person-deleted', 'expired', 'stale', 'manual-retry', 'reopen', 'failed-after-sent',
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

  describe('una respuesta que salió y después el proveedor informa fallida', () => {
    it('CP-2257 — si era la única que salió, la consulta deja de figurar como respondida y se devuelve para avisar al responsable', async () => {
      const c = conv({ replyHeldAt: null, firstResponseAt: HELD });
      const reopened = await reopenAfterFailedDelivery(fakeDb(c, [{ outboxMessageId: 'm1', status: 'Failed' }]), 'm1');
      expect(c).toMatchObject({ firstResponseAt: null, replyHeldAt: null });
      expect(reopened).toEqual({ id: 'c1', tenantId: 't-1', assigneeUserId: 'u-1', label: 'Iris' });
    });

    it('CP-2257 — con otra respuesta del equipo entregada, la consulta sigue respondida y no se avisa', async () => {
      const c = conv({ replyHeldAt: null, firstResponseAt: HELD });
      const reopened = await reopenAfterFailedDelivery(
        fakeDb(c, [
          { outboxMessageId: 'm1', status: 'Failed' },
          { outboxMessageId: 'm2', status: 'Delivered' },
        ]),
        'm1',
      );
      expect(reopened).toBeNull();
      expect(c.firstResponseAt).toEqual(HELD);
    });

    it('CP-2257 — una consulta cerrada, o que ya no figuraba respondida, no se toca; tampoco un mensaje ajeno a la bandeja', async () => {
      const closed = conv({ replyHeldAt: null, firstResponseAt: HELD, status: 'Resuelta' });
      expect(await reopenAfterFailedDelivery(fakeDb(closed, [{ outboxMessageId: 'm1', status: 'Failed' }]), 'm1')).toBeNull();
      const open = conv({ replyHeldAt: null, firstResponseAt: null });
      expect(await reopenAfterFailedDelivery(fakeDb(open, [{ outboxMessageId: 'm1', status: 'Failed' }]), 'm1')).toBeNull();
      expect(await reopenAfterFailedDelivery(fakeDb(conv(), []), 'otro')).toBeNull();
    });

    it('CP-2265 — si otra respuesta del equipo sigue en la cola, la consulta queda retenida (no nula) para que al salir esa quede respondida', async () => {
      const c = conv({ replyHeldAt: null, firstResponseAt: HELD });
      const reopened = await reopenAfterFailedDelivery(
        fakeDb(c, [
          { outboxMessageId: 'm1', status: 'Failed' },
          { outboxMessageId: 'm2', status: 'Pending' },
        ]),
        'm1',
      );
      expect(reopened).not.toBeNull();
      expect(c.firstResponseAt).toBeNull();
      expect(c.replyHeldAt).toBeInstanceOf(Date);
      await completeReply(fakeDb(c, [{ outboxMessageId: 'm2', status: 'Sent' }]), 'm2', NOW);
      expect(c.firstResponseAt).toEqual(NOW);
    });
  });
});
