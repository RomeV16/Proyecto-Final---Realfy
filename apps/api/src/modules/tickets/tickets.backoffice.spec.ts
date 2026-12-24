import { TicketsService } from './tickets.service';
import { TicketNotificationService } from './ticket-notification.service';

const TICKET_ID = '11111111-1111-4111-8111-111111111111';
const UID = '22222222-2222-4222-8222-222222222222';

function withTicket(extra: Record<string, unknown>, status = 'Abierto', quotes = 0) {
  const client: any = {
    ticket: {
      findUnique: jest.fn().mockResolvedValue({
        id: TICKET_ID,
        status,
        tenantId: 't1',
        title: 'Pérdida',
        propertyId: 'p1',
        createdByPersonId: null,
        providerId: null,
        estimatedAmount: null,
        preauthorizedAmount: null,
        ...extra,
      }),
      update: jest.fn(async ({ data }: any) => ({ id: TICKET_ID, ...data })),
    },
    cashMovement: { count: jest.fn().mockResolvedValue(0) },
    ticketQuote: { count: jest.fn().mockResolvedValue(quotes) },
  };
  const notifications = { notifyInquilinoOnStatusChange: jest.fn().mockResolvedValue(undefined) };
  return new TicketsService({ client } as any, {} as any, {} as any, notifications as any);
}

describe('TicketsService.transition: precondiciones de los flujos con estado propio', () => {
  it('CP-1546 ProveedorAsignado exige proveedor', async () => {
    await expect(withTicket({}).transition(TICKET_ID, { status: 'ProveedorAsignado' })).rejects.toMatchObject({
      response: { error: 'TICKET_NEEDS_PROVIDER' },
    });
    await expect(withTicket({ providerId: 'prov' }).transition(TICKET_ID, { status: 'ProveedorAsignado' })).resolves.toBeDefined();
  });

  it('PendienteAutorizacion exige estimado', async () => {
    await expect(withTicket({}).transition(TICKET_ID, { status: 'PendienteAutorizacion' })).rejects.toMatchObject({
      response: { error: 'TICKET_NEEDS_ESTIMATE' },
    });
    await expect(
      withTicket({ estimatedAmount: 10 }).transition(TICKET_ID, { status: 'PendienteAutorizacion' }),
    ).resolves.toBeDefined();
  });

  it('Presupuestado y PresupuestoAprobado nunca se alcanzan por el cambio genérico, aunque haya datos de una vuelta anterior', async () => {
    const stale = { providerId: 'prov', estimatedAmount: 10, preauthorizedAmount: 5 };
    await expect(withTicket(stale, 'Reabierto', 2).transition(TICKET_ID, { status: 'Presupuestado' })).rejects.toMatchObject({
      response: { error: 'TICKET_USE_OWN_FLOW' },
    });
    await expect(
      withTicket(stale, 'Presupuestado', 2).transition(TICKET_ID, { status: 'PresupuestoAprobado' }),
    ).rejects.toMatchObject({ response: { error: 'TICKET_USE_OWN_FLOW' } });
  });
});

describe('TicketsService: responsable y listado', () => {
  function make(user: any) {
    const client: any = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'por-texto' }]),
      ticket: {
        findUnique: jest.fn().mockResolvedValue({
          id: TICKET_ID,
          tenantId: 't1',
          priority: 'Media',
          status: 'Abierto',
          assignedToUserId: null,
        }),
        update: jest.fn(async ({ data }: any) => ({ id: TICKET_ID, title: 'T', ...data })),
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
      },
      user: { findFirst: jest.fn().mockResolvedValue(user), findMany: jest.fn().mockResolvedValue([]) },
    };
    const notifications = {
      notifyAssignee: jest.fn().mockResolvedValue(undefined),
      notifyInquilinoOnStatusChange: jest.fn().mockResolvedValue(undefined),
    };
    const tenant: any = { getTenantId: () => 't1', getUserId: () => 'actor' };
    const service = new TicketsService({ client } as any, tenant, {} as any, notifications as any);
    return { service, client, notifications };
  }

  it('rechaza un responsable inexistente, inactivo o sin rol de gestión', async () => {
    await expect(make(null).service.update(TICKET_ID, { assignedToUserId: UID })).rejects.toMatchObject({
      response: { error: 'USER_NOT_FOUND' },
    });
    await expect(
      make({ id: UID, isActive: false, roles: ['Soporte'] }).service.update(TICKET_ID, { assignedToUserId: UID }),
    ).rejects.toMatchObject({ response: { error: 'USER_INACTIVE' } });
    await expect(
      make({ id: UID, isActive: true, roles: ['Lectura'] }).service.update(TICKET_ID, { assignedToUserId: UID }),
    ).rejects.toMatchObject({ response: { error: 'USER_CANNOT_MANAGE_TICKETS' } });
  });

  it('CP-1547 asignar pasa Abierto a Asignado y avisa; quitar el responsable no cambia el estado', async () => {
    const m = make({ id: UID, isActive: true, roles: ['Lectura', 'Soporte'] });
    await m.service.update(TICKET_ID, { assignedToUserId: UID });
    expect(m.client.ticket.update.mock.calls[0][0].data.status).toBe('Asignado');
    expect(m.notifications.notifyAssignee).toHaveBeenCalledWith(expect.objectContaining({ id: TICKET_ID }), UID);

    expect(m.notifications.notifyInquilinoOnStatusChange).toHaveBeenCalledWith(
      expect.objectContaining({ id: TICKET_ID }),
      'Abierto',
      'Asignado',
    );

    const clear = make(null);
    await clear.service.update(TICKET_ID, { assignedToUserId: null });
    expect(clear.client.ticket.update.mock.calls[0][0].data.status).toBeUndefined();
    expect(clear.notifications.notifyAssignee).not.toHaveBeenCalled();
  });

  it('CP-3529 — lista usuarios asignables activos con algún rol de gestión de tickets entre los suyos, con sus roles en orden', async () => {
    const m = make(null);
    m.client.user.findMany.mockResolvedValue([{ id: UID, firstName: 'A', lastName: 'B', roles: ['Soporte', 'Ventas'] }]);
    await expect(m.service.listAssignableUsers()).resolves.toEqual([
      { id: UID, firstName: 'A', lastName: 'B', role: 'Ventas', roles: ['Ventas', 'Soporte'] },
    ]);
    const arg = m.client.user.findMany.mock.calls[0][0];
    expect(arg.where).toMatchObject({ tenantId: 't1', isActive: true });
    expect(arg.where.roles.hasSome).toEqual(expect.arrayContaining(['Admin', 'Gerente', 'Soporte']));
  });

  it('el listado busca por texto y pagina sobre el orden global de grupos', async () => {
    const m = make(null);
    m.client.ticket.count.mockResolvedValueOnce(3).mockResolvedValueOnce(2).mockResolvedValueOnce(4);
    m.client.ticket.findMany.mockResolvedValue([{ id: 'x' }]);
    const res = await m.service.findAll({ q: 'agua', page: 2, limit: 4 });
    expect(res.meta.total).toBe(9);
    // Ventana 4..8: el último abierto y tres cerrados; los vencidos quedan fuera.
    const calls = m.client.ticket.findMany.mock.calls.map((c: any) => c[0]);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ skip: 1, take: 1 });
    expect(calls[1]).toMatchObject({ skip: 0, take: 3 });
    expect(JSON.stringify(calls[0].where)).toContain('por-texto');
    expect(res.data.map((r: any) => r.group)).toEqual(['open', 'closed']);
  });

});

describe('TicketNotificationService: asignación', () => {
  it('avisa en la bandeja al usuario al que se le dio el ticket', async () => {
    const notifications = { createNotification: jest.fn().mockResolvedValue({}) };
    const service = new TicketNotificationService({} as any, {} as any, notifications as any);
    await service.notifyAssignee({ id: 't-9', tenantId: 'ten-1', title: 'Pérdida' }, 'u-5');
    expect(notifications.createNotification).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'ten-1', userId: 'u-5', entityType: 'Ticket', entityId: 't-9' }),
    );
  });
});

describe('TicketsService.addComment: imagen adjunta', () => {
  const FILE: any = { buffer: Buffer.from('x'), mimetype: 'image/png', originalname: 'a.png' };
  function make(opts: { upload?: 'ok' | 'fail'; db?: 'ok' | 'fail' } = {}) {
    const tx: any = {
      ticketComment: { create: jest.fn(async ({ data }: any) => (opts.db === 'fail' ? Promise.reject(new Error('db')) : { ...data, user: null })) },
      ticketAttachment: { create: jest.fn(async ({ data }: any) => data) },
    };
    const client: any = {
      ticket: { findUnique: jest.fn().mockResolvedValue({ id: TICKET_ID, tenantId: 't1', title: 'T', assignedToUserId: null, createdByPersonId: null }) },
      $transaction: jest.fn((fn: any) => fn(tx)),
    };
    const ids = { id: 'file-1', thumbnailId: 'file-2' };
    const discard = jest.fn();
    const files: any = {
      prepare: jest.fn(async () => {
        if (opts.upload === 'fail') throw new Error('sellado');
        return { ids, discard, objects: [{ mimeType: 'image/jpeg', body: Buffer.alloc(7), width: 3, height: 2 }] };
      }),
      commit: jest.fn(async (_prepared: any, hook: any) => {
        await client.$transaction((t: any) => hook(t, ids));
        return ids;
      }),
    };
    const tenant: any = { getTenantId: () => 't1', getUserId: () => 'u1' };
    const service = new TicketsService({ client } as any, tenant, files, {} as any);
    return { service, client, files, tx, discard };
  }

  it('CP-1549 si la imagen no se puede guardar no se crea el comentario', async () => {
    const m = make({ upload: 'fail' });
    await expect(m.service.addComment(TICKET_ID, { content: 'hola' }, FILE)).rejects.toThrow('sellado');
    expect(m.client.$transaction).not.toHaveBeenCalled();
    expect(m.tx.ticketComment.create).not.toHaveBeenCalled();
  });

  it('CP-3900 crea comentario y adjunto en la transacción del archivo cifrado, con su fileId y sin dirección', async () => {
    const m = make();
    const res: any = await m.service.addComment(TICKET_ID, { content: 'hola' }, FILE);
    expect(m.files.prepare).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'TicketPhoto', ownerId: TICKET_ID, originalName: 'a.png' }));
    const data = m.tx.ticketAttachment.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ commentId: res.id, fileId: 'file-1', thumbFileId: 'file-2', mimeType: 'image/jpeg', sizeBytes: 7, width: 3, height: 2 });
    expect(data).not.toHaveProperty('url');
    expect(data).not.toHaveProperty('thumbnailUrl');
    expect(res.attachments).toHaveLength(1);
  });

  it('CP-3901 si la base falla al guardar, el archivo se descarta y el error sigue', async () => {
    const m = make({ db: 'fail' });
    await expect(m.service.addComment(TICKET_ID, { content: 'hola' }, FILE)).rejects.toThrow('db');
    expect(m.discard).toHaveBeenCalledTimes(1);
  });

  it('las fotos del alta heredan la visibilidad del ticket y no avisan al inquilino', async () => {
    for (const [visibleToTenant, internal] of [[true, false], [false, true]] as const) {
      const m = make();
      m.client.ticket.findUnique.mockResolvedValue({
        id: TICKET_ID, tenantId: 't1', title: 'T', assignedToUserId: null, createdByPersonId: 'p', contractId: null, visibleToTenant,
      });
      const notifyOnComment = jest.fn().mockResolvedValue(undefined);
      (m.service as any).ticketNotifications = { notifyOnComment };
      await m.service.addCreationPhoto(TICKET_ID, FILE);
      expect(m.tx.ticketComment.create.mock.calls[0][0].data.internalNote).toBe(internal);
      expect(notifyOnComment).not.toHaveBeenCalled();
    }
  });

  it('un comentario visible en un ticket visible avisa; en un ticket interno queda interno y no avisa', async () => {
    for (const [visibleToTenant, asked, internal, notified] of [
      [true, false, false, 1],
      [true, true, true, 0],
      [false, false, true, 0],
    ] as const) {
      const m = make();
      m.client.ticket.findUnique.mockResolvedValue({
        id: TICKET_ID, tenantId: 't1', title: 'T', assignedToUserId: null, createdByPersonId: 'p', contractId: null, visibleToTenant,
      });
      const notifyOnComment = jest.fn().mockResolvedValue(undefined);
      (m.service as any).ticketNotifications = { notifyOnComment };
      await m.service.addComment(TICKET_ID, { content: 'hola', internalNote: asked });
      expect(m.tx.ticketComment.create.mock.calls[0][0].data.internalNote).toBe(internal);
      expect(notifyOnComment).toHaveBeenCalledTimes(notified);
    }
  });
});
