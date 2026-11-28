import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PortalTicketsService } from './portal-tickets.service';

describe('PortalTicketsService', () => {
  let service: PortalTicketsService;
  let prisma: any;
  let tenantContext: any;
  let media: any;
  let ticketNotifications: any;
  let tickets: any;

  const contract = (over: Record<string, unknown> = {}) => ({
    contract: { id: 'c1', propertyId: 'p1', isActive: true, startDate: new Date('2026-01-01'), ...over },
  });

  beforeEach(() => {
    prisma = {
      client: {
        contractPerson: { findMany: jest.fn() },
        ticket: {
          findMany: jest.fn(),
          count: jest.fn(),
          findUnique: jest.fn(),
          findFirst: jest.fn(),
          create: jest.fn(),
        },
        ticketCategory: { findMany: jest.fn(), findUnique: jest.fn() },
        ticketComment: { create: jest.fn() },
        ticketAttachment: { create: jest.fn() },
      },
    };
    tenantContext = {
      getPersonId: jest.fn(),
      getTenantId: jest.fn().mockReturnValue('tenant-1'),
    };
    media = { processAndUpload: jest.fn() };
    ticketNotifications = {
      notifyStaffOnNewTicket: jest.fn().mockResolvedValue(undefined),
      notifyOnComment: jest.fn().mockResolvedValue(undefined),
    };
    tickets = { computeSlaDeadline: jest.fn().mockResolvedValue(new Date('2026-11-30T12:00:00Z')) };

    service = new PortalTicketsService(prisma, tenantContext, media, ticketNotifications, tickets);
  });

  describe('getTickets', () => {
    it('rejects a session without a person', async () => {
      tenantContext.getPersonId.mockReturnValue(undefined);
      await expect(service.getTickets(1, 10)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('sin contratos solo lista los reclamos que creó la persona', async () => {
      tenantContext.getPersonId.mockReturnValue('person-1');
      prisma.client.contractPerson.findMany.mockResolvedValue([]);
      prisma.client.ticket.findMany.mockResolvedValue([]);
      prisma.client.ticket.count.mockResolvedValue(0);

      const result = await service.getTickets(1, 10);
      expect(result.meta.total).toBe(0);
      expect(prisma.client.ticket.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { OR: [{ createdByPersonId: 'person-1' }] } }),
      );
    });

    it('CP-1468: filtra por la persona y sus contratos, nunca por la propiedad', async () => {
      tenantContext.getPersonId.mockReturnValue('person-1');
      prisma.client.contractPerson.findMany.mockResolvedValue([contract(), contract({ id: 'c0', isActive: false })]);
      prisma.client.ticket.findMany.mockResolvedValue([{ id: 't1' }]);
      prisma.client.ticket.count.mockResolvedValue(1);

      const result = await service.getTickets(1, 10);
      expect(result.data).toHaveLength(1);
      expect(result.meta.total).toBe(1);
      const where = prisma.client.ticket.findMany.mock.calls[0][0].where;
      expect(where).toEqual({
        OR: [{ createdByPersonId: 'person-1' }, { contractId: { in: ['c1', 'c0'] } }],
      });
      expect(JSON.stringify(where)).not.toContain('propertyId');
    });
  });

  describe('getTicketDetail', () => {
    beforeEach(() => {
      tenantContext.getPersonId.mockReturnValue('person-1');
      prisma.client.contractPerson.findMany.mockResolvedValue([contract()]);
    });

    it('CP-1468: un reclamo ajeno responde 404 y no se consulta por propiedad', async () => {
      prisma.client.ticket.findFirst.mockResolvedValue(null);
      await expect(service.getTicketDetail('t9')).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.client.ticket.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 't9', OR: [{ createdByPersonId: 'person-1' }, { contractId: { in: ['c1'] } }] },
        }),
      );
    });

    it('pide solo los comentarios que no son notas internas', async () => {
      prisma.client.ticket.findFirst.mockResolvedValue({ id: 't1', comments: [] });
      await service.getTicketDetail('t1');
      const args = prisma.client.ticket.findFirst.mock.calls[0][0];
      expect(args.include.comments.where).toEqual({ internalNote: false });
    });
  });

  describe('createTicket', () => {
    const body = { propertyId: '11111111-1111-4111-8111-111111111111', title: 'Gotera' };

    beforeEach(() => {
      tenantContext.getPersonId.mockReturnValue('person-1');
      prisma.client.ticket.create.mockResolvedValue({
        id: 't1',
        title: 'Gotera',
        property: { id: body.propertyId },
      });
    });

    it('CP-1467: guarda el contrato vigente y el plazo de atención', async () => {
      prisma.client.contractPerson.findMany.mockResolvedValue([
        contract({ id: 'viejo', propertyId: body.propertyId, startDate: new Date('2024-01-01') }),
        contract({ id: 'vigente', propertyId: body.propertyId, startDate: new Date('2026-01-01') }),
        contract({ id: 'otra', propertyId: 'otra-propiedad' }),
      ]);

      await service.createTicket(body);

      expect(tickets.computeSlaDeadline).toHaveBeenCalledWith('Media', 'tenant-1');
      expect(prisma.client.ticket.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            contractId: 'vigente',
            slaDeadline: new Date('2026-11-30T12:00:00Z'),
            createdByPersonId: 'person-1',
          }),
        }),
      );
    });

    it('rechaza una propiedad sin contrato vigente del inquilino', async () => {
      prisma.client.contractPerson.findMany.mockResolvedValue([
        contract({ propertyId: body.propertyId, isActive: false }),
      ]);
      await expect(service.createTicket(body)).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.client.ticket.create).not.toHaveBeenCalled();
    });

    it('la foto inicial queda como comentario visible', async () => {
      prisma.client.contractPerson.findMany.mockResolvedValue([contract({ propertyId: body.propertyId })]);
      prisma.client.ticketComment.create.mockResolvedValue({ id: 'cm1' });
      media.processAndUpload.mockResolvedValue({ url: 'u', thumbnailUrl: 't', sizeBytes: 1, width: 1, height: 1 });

      await service.createTicket(body, {} as Express.Multer.File);

      expect(prisma.client.ticketComment.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ internalNote: false }) }),
      );
    });
  });

  describe('addComment', () => {
    beforeEach(() => {
      tenantContext.getPersonId.mockReturnValue('person-1');
      prisma.client.contractPerson.findMany.mockResolvedValue([contract()]);
    });

    it('CP-1468: en un reclamo ajeno responde 404 sin crear nada', async () => {
      prisma.client.ticket.findFirst.mockResolvedValue(null);
      await expect(service.addComment('t9', { content: 'hola' })).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.client.ticketComment.create).not.toHaveBeenCalled();
    });

    it('crea un comentario visible y avisa al personal', async () => {
      prisma.client.ticket.findFirst.mockResolvedValue({
        id: 't1',
        tenantId: 'tenant-1',
        title: 'Gotera',
        propertyId: 'p1',
        assignedToUserId: null,
        createdByPersonId: 'person-1',
      });
      prisma.client.ticketComment.create.mockResolvedValue({ id: 'cm1' });
      media.processAndUpload.mockResolvedValue({ url: 'u', thumbnailUrl: 't', sizeBytes: 1, width: 1, height: 1 });
      prisma.client.ticketAttachment.create.mockResolvedValue({ id: 'a1' });

      const res = await service.addComment('t1', { content: 'hola' }, {} as Express.Multer.File);

      expect(prisma.client.ticketComment.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ internalNote: false, personId: 'person-1' }) }),
      );
      expect(res.attachments).toHaveLength(1);
      expect(ticketNotifications.notifyOnComment).toHaveBeenCalled();
    });
  });

  describe('getCategories', () => {
    it('returns active categories for the tenant', async () => {
      prisma.client.ticketCategory.findMany.mockResolvedValue([
        { id: 'cat-1', name: 'Plomería', icon: null, color: null },
      ]);

      const result = await service.getCategories();
      expect(result).toHaveLength(1);
      expect(prisma.client.ticketCategory.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { isActive: true } }),
      );
    });
  });
});
