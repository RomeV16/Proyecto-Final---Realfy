import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PortalService, portalVisibleContract } from './portal.service';

describe('PortalService', () => {
  let service: PortalService;
  let prisma: any;
  let tenantContext: any;
  let liquidacionesService: any;
  let portalAccess: any;

  beforeEach(() => {
    prisma = {
      client: {
        contractPerson: { findMany: jest.fn() },
        liquidacion: { findMany: jest.fn(), count: jest.fn(), findFirst: jest.fn() },
      },
    };
    tenantContext = { getPersonId: jest.fn() };
    liquidacionesService = { generatePdf: jest.fn() };

    portalAccess = { accessFor: jest.fn() };
    service = new PortalService(prisma, tenantContext, liquidacionesService, portalAccess);
  });

  describe('getContracts', () => {
    it('throws ForbiddenException when there is no person context', async () => {
      tenantContext.getPersonId.mockReturnValue(undefined);
      await expect(service.getContracts()).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('lists the inquilino contracts the query lets through', async () => {
      tenantContext.getPersonId.mockReturnValue('person-1');
      prisma.client.contractPerson.findMany.mockResolvedValue([
        {
          contract: {
            id: 'c1',
            propertyId: 'p1',
            isActive: true,
            property: { id: 'p1', title: 'Depto Palermo', street: 'Gorriti', number: '4520' },
            contractType: 'Alquiler',
            status: 'Activo',
            startDate: new Date(),
            endDate: new Date(),
            rentAmount: { toString: () => '100000' },
            rentCurrency: 'ARS',
            adjustmentType: 'IPC',
            adjustmentPeriod: 3,
            adjustments: [],
            schedules: [],
          },
        },
      ]);

      const result = await service.getContracts();
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('c1');
      expect(result[0].property).toEqual({ id: 'p1', name: 'Depto Palermo', address: 'Gorriti 4520' });
    });

    it('sin calle usa null como dirección para que la pantalla caiga en el título', async () => {
      tenantContext.getPersonId.mockReturnValue('person-1');
      prisma.client.contractPerson.findMany.mockResolvedValue([
        {
          contract: {
            id: 'c1',
            propertyId: 'p1',
            isActive: true,
            property: { id: 'p1', title: 'Local Centro', street: null, number: null },
            rentAmount: { toString: () => '100000' },
            adjustments: [],
            schedules: [],
          },
        },
      ]);

      const [contract] = await service.getContracts();
      expect(contract.property).toEqual({ id: 'p1', name: 'Local Centro', address: null });
    });
  });

  describe('getLiquidaciones', () => {
    it('returns an empty page when the inquilino has no contracts', async () => {
      tenantContext.getPersonId.mockReturnValue('person-1');
      prisma.client.contractPerson.findMany.mockResolvedValue([]);

      const result = await service.getLiquidaciones({ page: 1, limit: 20 });
      expect(result).toEqual({
        items: [],
        total: 0,
        page: 1,
        limit: 20,
        totalPages: 0,
      });
    });
  });

  describe('liquidaciones emitidas y lista cerrada (CP-1661, CP-1662)', () => {
    const LISTA = ['contract', 'currency', 'dueDate', 'id', 'paidAt', 'period', 'sentAt', 'status', 'total'];

    it('consulta solo las emitidas y selecciona una lista cerrada de campos', async () => {
      tenantContext.getPersonId.mockReturnValue('person-1');
      prisma.client.contractPerson.findMany.mockResolvedValue([{ contractId: 'c1' }]);
      prisma.client.liquidacion.findMany.mockResolvedValue([]);
      prisma.client.liquidacion.count.mockResolvedValue(0);

      await service.getLiquidaciones({});

      const args = prisma.client.liquidacion.findMany.mock.calls[0][0];
      expect(args.include).toBeUndefined();
      expect(Object.keys(args.select).sort()).toEqual(LISTA);
      expect(args.where.contractId).toEqual({ in: ['c1'] });
      // Los mismos contratos que ve `getContracts`: fuera de borrador, activos o con liquidaciones por ver o pagar.
      expect(prisma.client.contractPerson.findMany.mock.calls[0][0].where).toEqual({
        personId: 'person-1',
        role: 'Inquilino',
        contract: expect.objectContaining({ status: { not: 'Borrador' }, OR: expect.any(Array) }),
      });
      expect(args.where.OR).toEqual([
        { status: { in: ['Enviada', 'Vencida', 'Pagada'] } },
        { status: 'Anulada', sentAt: { not: null } },
      ]);
      expect(prisma.client.liquidacion.count.mock.calls[0][0].where).toEqual(args.where);
    });

    it('el PDF exige que sea del inquilino y esté emitida; si no, 404', async () => {
      tenantContext.getPersonId.mockReturnValue('person-1');
      prisma.client.liquidacion.findFirst.mockResolvedValue(null);
      await expect(service.getLiquidacionPdf('l1')).rejects.toBeInstanceOf(NotFoundException);
      const where = prisma.client.liquidacion.findFirst.mock.calls[0][0].where;
      expect(where.id).toBe('l1');
      // Solo vigentes: una anulada se lista pero su PDF no se entrega.
      expect(where.status).toEqual({ in: ['Enviada', 'Vencida', 'Pagada'] });
      expect(where.OR).toBeUndefined();
      expect(where.contract).toEqual({
        status: { not: 'Borrador' },
        OR: expect.any(Array),
        persons: { some: { personId: 'person-1', role: 'Inquilino' } },
      });
      expect(liquidacionesService.generatePdf).not.toHaveBeenCalled();

      prisma.client.liquidacion.findFirst.mockResolvedValue({ id: 'l1' });
      liquidacionesService.generatePdf.mockResolvedValue(Buffer.from('pdf'));
      await expect(service.getLiquidacionPdf('l1')).resolves.toEqual(Buffer.from('pdf'));
    });

    it('CP-2661 — un contrato en borrador no se lista; uno cerrado solo con liquidaciones sin pagar o emitidas en los últimos 60 días', async () => {
      tenantContext.getPersonId.mockReturnValue('person-1');
      prisma.client.contractPerson.findMany.mockResolvedValue([]);
      await service.getContracts();
      const where = prisma.client.contractPerson.findMany.mock.calls[0][0].where;
      expect(where.contract.status).toEqual({ not: 'Borrador' });
      const now = new Date('2026-12-20T12:00:00.000Z');
      expect(portalVisibleContract(now).OR).toEqual([
        { isActive: true },
        { liquidaciones: { some: { status: { in: ['Enviada', 'Vencida'] } } } },
        {
          liquidaciones: {
            some: { status: { in: ['Enviada', 'Vencida', 'Pagada'] }, sentAt: { gte: new Date('2026-10-21T12:00:00.000Z') } },
          },
        },
      ]);
    });
  });
});
