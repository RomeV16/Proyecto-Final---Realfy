import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PortalTicketsService, pickCurrentContract } from './portal-tickets.service';

describe('PortalTicketsService', () => {
  let service: PortalTicketsService;
  let prisma: any;
  let tenantContext: any;
  let files: any;
  let ticketNotifications: any;
  let tickets: any;

  const contract = (over: Record<string, unknown> = {}) => ({
    contract: {
      id: 'c1',
      propertyId: 'p1',
      isActive: true,
      status: 'Activo',
      startDate: new Date('2026-01-01'),
      endDate: new Date('2028-01-01'),
      ...over,
    },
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
        // Propiedades eliminadas (ninguna por defecto).
        property: { findMany: jest.fn().mockResolvedValue([]) },
        ticketComment: { create: jest.fn() },
        ticketAttachment: { create: jest.fn() },
      },
    };
    tenantContext = {
      getPersonId: jest.fn(),
      getTenantId: jest.fn().mockReturnValue('tenant-1'),
    };
    const ids = { id: 'file-1', thumbnailId: 'file-2' };
    files = {
      prepare: jest.fn().mockResolvedValue({ ids, discard: jest.fn(), objects: [{ mimeType: 'image/jpeg', body: Buffer.alloc(5), width: 4, height: 3 }] }),
      commit: jest.fn(async (_prepared: unknown, hook: (tx: unknown, ids: unknown) => Promise<void>) => {
        await hook(prisma.client, ids);
        return ids;
      }),
    };
    ticketNotifications = {
      notifyStaffOnNewTicket: jest.fn().mockResolvedValue(undefined),
      notifyOnComment: jest.fn().mockResolvedValue(undefined),
    };
    tickets = { computeSlaDeadline: jest.fn().mockResolvedValue(new Date('2026-11-30T12:00:00Z')) };

    service = new PortalTicketsService(prisma, tenantContext, files, ticketNotifications, tickets);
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

    it('CP-1468: filtra por la persona y por los reclamos visibles de sus contratos, nunca por la propiedad', async () => {
      tenantContext.getPersonId.mockReturnValue('person-1');
      prisma.client.contractPerson.findMany.mockResolvedValue([contract(), contract({ id: 'c0', isActive: false })]);
      prisma.client.ticket.findMany.mockResolvedValue([{ id: 't1' }]);
      prisma.client.ticket.count.mockResolvedValue(1);

      const result = await service.getTickets(1, 10);
      expect(result.data).toHaveLength(1);
      expect(result.meta.total).toBe(1);
      const where = prisma.client.ticket.findMany.mock.calls[0][0].where;
      expect(where).toEqual({
        OR: [{ createdByPersonId: 'person-1' }, { contractId: { in: ['c1', 'c0'] }, visibleToTenant: true }],
      });
      expect(JSON.stringify(where)).not.toContain('propertyId');
    });
  });

  describe('CP-1467: pickCurrentContract', () => {
    const c = (over: Record<string, unknown>) => contract(over).contract as any;
    const hoy = new Date('2026-11-28');

    it('con varios activos elige el que cubre hoy', () => {
      const futuro = c({ id: 'futuro', startDate: new Date('2027-01-01'), endDate: new Date('2029-01-01') });
      const vigente = c({ id: 'vigente', startDate: new Date('2026-01-01'), endDate: new Date('2027-01-01') });
      expect(pickCurrentContract([futuro, vigente], 'p1', hoy)?.id).toBe('vigente');
    });

    it('si ninguno cubre hoy toma el de inicio más reciente', () => {
      const a = c({ id: 'a', startDate: new Date('2027-01-01'), endDate: new Date('2028-01-01') });
      const b = c({ id: 'b', startDate: new Date('2027-06-01'), endDate: new Date('2028-06-01') });
      expect(pickCurrentContract([a, b], 'p1', hoy)?.id).toBe('b');
    });

    it('ignora los rescindidos (isActive false), los de otra propiedad y los que no están activos', () => {
      expect(
        pickCurrentContract(
          [c({ id: 'x', isActive: false }), c({ id: 'y', propertyId: 'otra' }), c({ id: 'z', status: 'Borrador' })],
          'p1',
          hoy,
        ),
      ).toBeUndefined();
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
          where: { id: 't9', OR: [{ createdByPersonId: 'person-1' }, { contractId: { in: ['c1'] }, visibleToTenant: true }] },
        }),
      );
    });

    it('CP-1468: devuelve solo los campos de la lista blanca, sin notas ni montos del personal', async () => {
      prisma.client.ticket.findFirst.mockResolvedValue({ id: 't1', comments: [] });
      await service.getTicketDetail('t1');
      const args = prisma.client.ticket.findFirst.mock.calls[0][0];
      expect(args.include).toBeUndefined();
      for (const campo of ['providerNotes', 'costAmount', 'estimatedAmount', 'preauthorizedAmount', 'costPayer', 'providerId', 'imputedAt']) {
        expect(args.select[campo]).toBeUndefined();
      }
      expect(args.select.id).toBe(true);
      expect(args.select.comments.select.user).toEqual({ select: { id: true, firstName: true, lastName: true } });
    });

    it('un reclamo de un contrato en borrador no cuenta para ver, pero sí uno de un contrato rescindido', async () => {
      prisma.client.contractPerson.findMany.mockResolvedValue([
        contract({ id: 'borrador', status: 'Borrador' }),
        contract({ id: 'rescindido', status: 'Rescindido', isActive: false }),
      ]);
      prisma.client.ticket.findFirst.mockResolvedValue(null);
      await expect(service.getTicketDetail('t9')).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.client.ticket.findFirst.mock.calls[0][0].where).toEqual({
        id: 't9',
        OR: [{ createdByPersonId: 'person-1' }, { contractId: { in: ['rescindido'] }, visibleToTenant: true }],
      });
    });

    it('pide solo los comentarios que no son notas internas', async () => {
      prisma.client.ticket.findFirst.mockResolvedValue({ id: 't1', comments: [] });
      await service.getTicketDetail('t1');
      const args = prisma.client.ticket.findFirst.mock.calls[0][0];
      expect(args.select.comments.where).toEqual({ internalNote: false });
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
            visibleToTenant: true,
          }),
        }),
      );
    });

    it('CP-1467: un contrato en borrador más nuevo no es el vigente', async () => {
      prisma.client.contractPerson.findMany.mockResolvedValue([
        contract({ id: 'activo', propertyId: body.propertyId, startDate: new Date('2026-01-01') }),
        contract({ id: 'borrador', propertyId: body.propertyId, status: 'Borrador', startDate: new Date('2026-12-01') }),
      ]);
      await service.createTicket(body);
      expect(prisma.client.ticket.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ contractId: 'activo' }) }),
      );
    });

    it('CP-1467: solo con un contrato vencido o renovado no se puede abrir un reclamo', async () => {
      prisma.client.contractPerson.findMany.mockResolvedValue([
        contract({ propertyId: body.propertyId, status: 'Vencido' }),
        contract({ id: 'c2', propertyId: body.propertyId, status: 'Renovado' }),
      ]);
      await expect(service.createTicket(body)).rejects.toBeInstanceOf(ForbiddenException);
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

      prisma.client.ticket.create.mockResolvedValue({ id: 'tk1', title: 'x', property: {} });
      await service.createTicket(body, { buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]), originalname: 'a.jpg' } as Express.Multer.File);
      expect(files.prepare).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'TicketPhoto', uploadedByPersonId: expect.any(String) }));
      expect(prisma.client.ticketAttachment.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ fileId: 'file-1', thumbFileId: 'file-2', commentId: 'cm1' }),
      });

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
      prisma.client.ticketAttachment.create.mockResolvedValue({ id: 'a1', fileId: 'file-1', thumbFileId: 'file-2', url: null, thumbnailUrl: null });

      const res = await service.addComment('t1', { content: 'hola' }, { buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]) } as Express.Multer.File);

      expect(prisma.client.ticketComment.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ internalNote: false, personId: 'person-1' }) }),
      );
      expect(res.attachments).toEqual([expect.objectContaining({ fileId: 'file-1', thumbFileId: 'file-2' })]);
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
