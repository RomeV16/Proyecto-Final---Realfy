import { MessageChannel } from '@realfy/shared';
import { TicketNotificationService } from './ticket-notification.service';

function build(opts: { person?: any; channel?: MessageChannel | null; staff?: any[]; parties?: string[] } = {}) {
  const client: any = {
    person: { findFirst: jest.fn().mockResolvedValue(opts.person === undefined ? { id: 'p-1', firstName: 'Iris', email: 'iris@example.com', phone: null } : opts.person) },
    contractPerson: { findMany: jest.fn().mockResolvedValue((opts.parties ?? []).map((personId) => ({ personId }))) },
    tenant: { findFirst: jest.fn().mockResolvedValue({ name: 'Inmo Demo' }) },
  };
  const baseClient: any = { user: { findMany: jest.fn().mockResolvedValue(opts.staff ?? [{ id: 'u-sop' }]) } };
  const outbox = {
    pickChannel: jest.fn().mockResolvedValue(opts.channel === undefined ? MessageChannel.Email : opts.channel),
    enqueue: jest.fn().mockResolvedValue({ id: 'm-1' }),
  };
  const notifications = { createNotification: jest.fn().mockResolvedValue({ id: 'n-1' }) };
  const service = new TicketNotificationService({ client, baseClient } as any, outbox as any, notifications as any);
  return { service, outbox, notifications, baseClient, client };
}

const TICKET = { id: 't-9', tenantId: 'ten-1', title: 'Pérdida en el baño', propertyId: 'prop-1', createdByPersonId: 'p-1', visibleToTenant: true };

describe('TicketNotificationService (ADR-0013)', () => {
  it('un ticket nuevo del portal avisa en la bandeja a quienes atienden reclamos', async () => {
    const { service, notifications, baseClient } = build({ staff: [{ id: 'u-1' }, { id: 'u-2' }] });
    await service.notifyStaffOnNewTicket({ ...TICKET, property: { title: 'Depto Centro' } });
    expect(baseClient.user.findMany.mock.calls[0][0].where.roles.hasSome).toEqual(expect.arrayContaining(['Admin', 'Gerente', 'Soporte']));
    expect(notifications.createNotification).toHaveBeenCalledTimes(2);
    expect(notifications.createNotification).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'ten-1', userId: 'u-1', type: 'TicketCreated', message: 'Pérdida en el baño en Depto Centro', entityId: 't-9' }),
    );
  });

  it('un cambio de estado le llega al inquilino por la bandeja de salida, por el canal que corresponde', async () => {
    const { service, outbox } = build({ channel: MessageChannel.WhatsApp });
    await service.notifyInquilinoOnStatusChange(TICKET, 'Abierto', 'EnProgreso');
    const [, input] = outbox.enqueue.mock.calls[0];
    expect(input).toMatchObject({
      channel: 'WhatsApp',
      templateKey: 'ticket_status',
      vars: { name: 'Iris', ticket: 'Pérdida en el baño', status: 'en curso', agency: 'Inmo Demo' },
      personId: 'p-1',
      relatedType: 'Ticket',
      relatedId: 't-9',
    });
    expect(input.idempotencyKey).toMatch(/^Ticket:t-9:Abierto->EnProgreso:/);
  });

  it('sin persona del portal, sin persona o sin canal no encola nada', async () => {
    const sinCreador = build();
    await sinCreador.service.notifyInquilinoOnStatusChange({ ...TICKET, createdByPersonId: null }, 'Abierto', 'Cerrado');
    const sinPersona = build({ person: null });
    await sinPersona.service.notifyInquilinoOnStatusChange(TICKET, 'Abierto', 'Cerrado');
    const sinCanal = build({ channel: null });
    await sinCanal.service.notifyInquilinoOnStatusChange(TICKET, 'Abierto', 'Cerrado');
    for (const b of [sinCreador, sinPersona, sinCanal]) expect(b.outbox.enqueue).not.toHaveBeenCalled();
  });

  it('un comentario del personal le llega al inquilino con un extracto, una vez por comentario', async () => {
    const { service, outbox, notifications } = build();
    const long = `Mañana   pasa el plomero\nentre 9 y 12. ${'x'.repeat(200)}`;
    await service.notifyOnComment(TICKET, { id: 'c-1', content: long }, false);
    const [, input] = outbox.enqueue.mock.calls[0];
    expect(input).toMatchObject({ templateKey: 'ticket_comment', relatedType: 'TicketComment', relatedId: 'c-1', idempotencyKey: 'TicketComment:c-1' });
    expect(input.vars.comment.startsWith('Mañana pasa el plomero entre 9 y 12.')).toBe(true);
    expect(input.vars.comment).toHaveLength(140);
    expect(notifications.createNotification).not.toHaveBeenCalled();
  });

  it('CP-1466: un comentario visible llega al creador y a los demás inquilinos del contrato, sin repetir', async () => {
    const { service, outbox, client } = build({ parties: ['p-1', 'p-2'] });
    await service.notifyOnComment({ ...TICKET, contractId: 'con-1' }, { id: 'c-5', content: 'Mañana' }, false);
    expect(client.contractPerson.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { contractId: 'con-1', role: 'Inquilino' } }),
    );
    const keys = outbox.enqueue.mock.calls.map(([, input]: any[]) => input.idempotencyKey);
    expect(keys).toEqual(['TicketComment:c-5', 'TicketComment:c-5:p-2']);
  });

  it('CP-1466: un ticket sin creador del portal avisa a los inquilinos de su contrato', async () => {
    const { service, outbox } = build({ parties: ['p-2'] });
    await service.notifyOnComment(
      { ...TICKET, createdByPersonId: null, contractId: 'con-1' },
      { id: 'c-6', content: 'Hola' },
      false,
    );
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue.mock.calls[0][1].idempotencyKey).toBe('TicketComment:c-6:p-2');
  });

  it('CP-1466: un ticket interno no genera avisos al inquilino, ni de estado ni de comentarios', async () => {
    const { service, outbox } = build({ parties: ['p-1', 'p-2'] });
    const interno = { ...TICKET, contractId: 'con-1', visibleToTenant: false };
    await service.notifyInquilinoOnStatusChange(interno, 'Abierto', 'EnProgreso');
    await service.notifyOnComment(interno, { id: 'c-7', content: 'Hola' }, false);
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it('un comentario del inquilino avisa al responsable, o a soporte si no hay', async () => {
    const asignado = build();
    await asignado.service.notifyOnComment({ ...TICKET, assignedToUserId: 'u-resp' }, { id: 'c-2', content: 'Gracias' }, true);
    expect(asignado.notifications.createNotification).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u-resp', type: 'TicketCommentAdded', entityId: 't-9', message: 'Pérdida en el baño: Gracias' }),
    );
    expect(asignado.outbox.enqueue).not.toHaveBeenCalled();

    const libre = build({ staff: [{ id: 'u-sop' }] });
    await libre.service.notifyOnComment(TICKET, { id: 'c-3', content: 'Hola' }, true);
    expect(libre.notifications.createNotification).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-sop' }));
  });
});
