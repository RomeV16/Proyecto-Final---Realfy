import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { LiquidacionesService } from './liquidaciones.service';

jest.mock('./pdf.service', () => ({ PdfService: jest.fn() }));

/**
 * CP-131 (DEF-11): los períodos y vencimientos de las liquidaciones son
 * fechas UTC. Jest fija TZ=UTC; acá se fuerza la zona de Buenos Aires para
 * reproducir la máquina de un desarrollador o un servidor en hora local.
 */
describe('LiquidacionesService: períodos independientes de la zona horaria', () => {
  const previousTz = process.env.TZ;
  let service: LiquidacionesService;
  let client: any;

  beforeAll(() => {
    process.env.TZ = 'America/Argentina/Buenos_Aires';
  });

  afterAll(() => {
    if (previousTz === undefined) delete process.env.TZ;
    else process.env.TZ = previousTz;
  });

  beforeEach(() => {
    client = {
      contract: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'c-1',
            rentAmount: '100000',
            rentCurrency: 'ARS',
            status: 'Activo',
            startDate: new Date('2024-01-01T00:00:00.000Z'),
            endDate: new Date('2027-12-31T00:00:00.000Z'),
            property: {},
            termsVersions: [],
            adjustments: [],
            lessors: [],
          },
        ]),
      },
      liquidacion: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      contractAdjustment: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]),
    };
    client.$queryRaw = jest.fn().mockResolvedValue([]);
    client.contract.findFirst = jest.fn(async () => ({ id: 'c-1', status: 'Activo', actualEndDate: null }));
    client.$transaction = (fn: (tx: any) => unknown) => fn(client);
    const tenantContext = { getTenantId: jest.fn().mockReturnValue('tenant-1') };
    service = new LiquidacionesService(
      { client } as unknown as PrismaService,
      tenantContext as unknown as TenantContextService,
      {} as any,
      {} as any,
      { get: jest.fn().mockResolvedValue({ dueDay: 10, leadDays: 10 }) } as any,
      {} as any,
      {
        applyDueAdjustments: jest.fn().mockResolvedValue({ applied: [], skipped: [] }),
    legacyLeftToReview: jest.fn().mockResolvedValue({ count: 0, contracts: [] }),
      } as any,
      { pendingLines: jest.fn().mockResolvedValue([]), unbilledOtherCurrency: jest.fn().mockResolvedValue([]), markBilled: jest.fn().mockResolvedValue(0), release: jest.fn() } as any,
      { pendingLines: jest.fn().mockResolvedValue({ lines: [], rowIds: [] }), markSettled: jest.fn().mockResolvedValue(0), release: jest.fn().mockResolvedValue(0) } as any,
      { pendingLines: jest.fn().mockResolvedValue([]), markImputed: jest.fn().mockResolvedValue(0), releaseFromLiquidation: jest.fn() } as any,
      { record: jest.fn(async (_tx: any, ctx: any) => ctx.payment) } as any,
    );
  });

  it('el período y el vencimiento generados son el 1 y el 10 a medianoche UTC', async () => {
    await service.generate({ month: 3, year: 2025 });

    const data = client.liquidacion.create.mock.calls[0][0].data;
    expect(data.period.toISOString()).toBe('2025-03-01T00:00:00.000Z');
    expect(data.dueDate.toISOString()).toBe('2025-03-10T00:00:00.000Z');
    expect(client.liquidacion.findFirst.mock.calls[0][0].where.period.toISOString()).toBe(
      '2025-03-01T00:00:00.000Z',
    );
  });

  it('el filtro de mes y año busca el 1 del mes a medianoche UTC', async () => {
    await service.findAll({ month: 2, year: 2025 });

    const where = client.liquidacion.findMany.mock.calls[0][0].where;
    expect(where.period.toISOString()).toBe('2025-02-01T00:00:00.000Z');
  });

  it('el listado trae el nombre del inquilino de cada liquidación', async () => {
    client.liquidacion.findMany.mockResolvedValueOnce([
      {
        id: 'liq-1',
        contractId: 'c-1',
        period: new Date('2025-02-01T00:00:00.000Z'),
        status: 'Pagada',
        contract: { persons: [{ role: 'Inquilino', person: { id: 'p-1', firstName: 'Julieta', lastName: 'Ramos' } }] },
      },
      { id: 'liq-2', contractId: 'c-2', period: new Date('2025-02-01T00:00:00.000Z'), status: 'Pagada', contract: { persons: [] } },
    ]);

    const { items } = await service.findAll({});

    expect(items.map((i: any) => i.tenantName)).toEqual(['Julieta Ramos', null]);
    const include = client.liquidacion.findMany.mock.calls[0][0].include;
    expect(include.contract.include.persons.where).toEqual({ role: 'Inquilino' });
  });

  it('el filtro de solo año cubre de enero a enero en UTC', async () => {
    await service.findAll({ year: 2025 });

    const where = client.liquidacion.findMany.mock.calls[0][0].where;
    expect(where.period.gte.toISOString()).toBe('2025-01-01T00:00:00.000Z');
    expect(where.period.lt.toISOString()).toBe('2026-01-01T00:00:00.000Z');
  });
});
