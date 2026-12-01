import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { LeadStatus, RendicionStatus } from '@realfy/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { ReportsService } from './reports.service';

// ─── Mocks ──────────────────────────────────────────────────────────────────

function createMockPrismaService() {
  return {
    client: {
      ownerRendicion: { findMany: jest.fn() },
      ownerLedgerEntry: { findMany: jest.fn().mockResolvedValue([]), groupBy: jest.fn().mockResolvedValue([]) },
      payment: { findMany: jest.fn() },
      liquidacion: { findMany: jest.fn() },
      pipeline: { findMany: jest.fn() },
    },
    // Las sumas de cobros y de la cuenta corriente se hacen en la base con SQL: cada prueba da las filas que devuelve.
    baseClient: { $queryRaw: jest.fn().mockResolvedValue([]) },
  } as unknown as PrismaService;
}

function createMockTenantContext() {
  return {
    getTenantId: jest.fn().mockReturnValue('tenant-1'),
  } as unknown as TenantContextService;
}

const OWNER_ID = 'a1111111-1111-4111-8111-111111111111';
const CONTRACT_ID = 'b2222222-2222-4222-8222-222222222222';
const PIPELINE_ID = 'c3333333-3333-4333-8333-333333333333';

const D = (value: string) => new Prisma.Decimal(value);

/** Una fila de la suma de cobros por propiedad y moneda, como la devuelve la base. */
function profitabilityRow(opts: {
  pid: string;
  title: string;
  currency?: string;
  cobrado?: string;
  facturado?: string;
  comisiones?: string;
}) {
  return {
    pid: opts.pid,
    currency: opts.currency ?? 'ARS',
    title: opts.title,
    street: null,
    number: null,
    floor: null,
    apartment: null,
    cobrado: D(opts.cobrado ?? '0'),
    facturado: D(opts.facturado ?? '0'),
    comisiones: D(opts.comisiones ?? '0'),
  };
}

/** Una fila de la suma de cobros por mes y moneda, como la devuelve la base. */
function inflowRow(mk: string, currency: string, ingresos: string, facturado = '0') {
  return { mk, currency, ingresos: D(ingresos), facturado: D(facturado) };
}

/** Una fila de la comisión y los gastos de la cuenta corriente por mes, contrato, locador y moneda. */
function commissionRow(opts: {
  period: string;
  comision?: string;
  honorarios?: string;
  personId?: string;
  person?: { firstName: string; lastName: string };
  currency?: string;
}) {
  return {
    pk: opts.period.slice(0, 7),
    first_period: new Date(`${opts.period}T00:00:00Z`),
    contractId: CONTRACT_ID,
    personId: opts.personId ?? 'ana',
    currency: opts.currency ?? 'ARS',
    firstName: (opts.person ?? { firstName: 'Ana', lastName: 'Diaz' }).firstName,
    lastName: (opts.person ?? { firstName: 'Ana', lastName: 'Diaz' }).lastName,
    title: 'Belgrano 100',
    street: null,
    number: null,
    floor: null,
    apartment: null,
    has_property: true,
    commission_type: 'FixedPercent',
    comision: D(opts.comision ?? '0'),
    honorarios: D(opts.honorarios ?? '0'),
  };
}

function rendicion(opts: {
  period: Date;
  rentCollected?: string;
  commissionAmount?: string;
  adminFeeAmount?: string;
  deductionTotal?: string;
  netDeposit?: string;
  propertyTitle?: string;
  owner?: { firstName: string; lastName: string } | null;
  commissionType?: string;
  depositedAt?: Date | null;
  currency?: string;
}) {
  return {
    period: opts.period,
    currency: opts.currency ?? 'ARS',
    rentCollected: opts.rentCollected ?? '0',
    commissionAmount: opts.commissionAmount ?? '0',
    adminFeeAmount: opts.adminFeeAmount ?? '0',
    deductionTotal: opts.deductionTotal ?? '0',
    netDeposit: opts.netDeposit ?? '0',
    depositedAt: opts.depositedAt ?? null,
    lineItems: [],
    owner: opts.owner ?? null,
    contract: {
      property: { title: opts.propertyTitle ?? 'Propiedad', street: null },
      commission: opts.commissionType ? { type: opts.commissionType } : null,
    },
  };
}

describe('ReportsService', () => {
  let service: ReportsService;
  let prisma: ReturnType<typeof createMockPrismaService>;
  let tenantContext: ReturnType<typeof createMockTenantContext>;

  beforeEach(() => {
    prisma = createMockPrismaService();
    tenantContext = createMockTenantContext();
    service = new ReportsService(prisma as any, tenantContext as any);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ─── Estado de cuenta del propietario ─────────────────────────────────────

  describe('getOwnerStatement', () => {
    it('suma cobros, comisiones y depositos de todas las rendiciones', async () => {
      (prisma.client.ownerRendicion.findMany as jest.Mock).mockResolvedValue([
        rendicion({
          period: new Date('2026-01-01T00:00:00Z'),
          rentCollected: '100000.00',
          commissionAmount: '8000.00',
          adminFeeAmount: '2000.00',
          deductionTotal: '1500.50',
          netDeposit: '88499.50',
        }),
        rendicion({
          period: new Date('2026-02-01T00:00:00Z'),
          rentCollected: '100000.00',
          commissionAmount: '8000.00',
          adminFeeAmount: '2000.00',
          deductionTotal: '0.50',
          netDeposit: '89999.50',
        }),
      ]);

      const report = await service.getOwnerStatement({ ownerId: OWNER_ID });

      expect(report.type).toBe('ownerStatement');
      expect(report.rows).toHaveLength(2);
      expect(report.totals).toEqual([{ moneda: 'ARS', values: {
        cobrado: '200000.00',
        comision: '16000.00',
        honorarios: '4000.00',
        deducciones: '1501.00',
        depositoNeto: '178499.00',
      } }]);
    });

    it('filtra por propietario y rango de periodos', async () => {
      (prisma.client.ownerRendicion.findMany as jest.Mock).mockResolvedValue([]);

      await service.getOwnerStatement({
        ownerId: OWNER_ID,
        from: '2026-01-01',
        to: '2026-03-31',
      });

      const args = (prisma.client.ownerRendicion.findMany as jest.Mock).mock.calls[0][0];
      expect(args.where.tenantId).toBe('tenant-1');
      expect(args.where.ownerId).toBe(OWNER_ID);
      expect(args.where.period.gte).toEqual(new Date('2026-01-01'));
      expect(args.where.period.lte).toEqual(new Date('2026-03-31'));
    });

    it('lee la cuenta corriente por mes y unidad y agrega las rendiciones viejas como histórico', async () => {
      const e = (period: string, propertyId: string, title: string, type: string, amount: string) => ({
        period: new Date(`${period}T00:00:00Z`),
        propertyId,
        property: { title },
        type,
        amount,
        currency: 'ARS',
      });
      (prisma.client.ownerLedgerEntry.findMany as jest.Mock).mockResolvedValue([
        e('2026-10-01', 'p1', 'Belgrano 100', 'Alquiler', '100000.00'),
        e('2026-10-01', 'p1', 'Belgrano 100', 'Punitorio', '3000.00'),
        e('2026-10-01', 'p1', 'Belgrano 100', 'Comision', '-7210.00'),
        e('2026-10-01', 'p1', 'Belgrano 100', 'Honorario', '-1000.00'),
        e('2026-10-01', 'p1', 'Belgrano 100', 'Cargo', '-12000.00'),
        e('2026-10-01', 'p2', 'Arenales 1', 'Alquiler', '50000.00'),
        e('2026-10-01', 'p2', 'Arenales 1', 'PagoEnte', '-4000.00'),
      ]);
      (prisma.client.ownerRendicion.findMany as jest.Mock).mockResolvedValue([
        rendicion({
          period: new Date('2026-01-01T00:00:00Z'),
          rentCollected: '100000.00',
          commissionAmount: '8000.00',
          netDeposit: '92000.00',
          propertyTitle: 'Belgrano 100',
        }),
      ]);

      const report = await service.getOwnerStatement({ ownerId: OWNER_ID, from: '2026-01-01', to: '2026-12-31' });

      // Arenales: 50000 − 4000 = 46000 · Belgrano: 103000 − 7210 − 1000 − 12000 = 82790
      expect(report.rows).toEqual([
        { periodo: '10/2026', propiedad: 'Arenales 1', moneda: 'ARS', cobrado: '50000.00', comision: '0.00', honorarios: '0.00', deducciones: '4000.00', depositoNeto: '46000.00' },
        { periodo: '10/2026', propiedad: 'Belgrano 100', moneda: 'ARS', cobrado: '103000.00', comision: '7210.00', honorarios: '1000.00', deducciones: '12000.00', depositoNeto: '82790.00' },
        expect.objectContaining({ propiedad: 'Belgrano 100 (rendición histórica)', depositoNeto: '92000.00' }),
      ]);
      expect(report.totals?.[0].values).toMatchObject({ cobrado: '253000.00', depositoNeto: '220790.00' });
      const where = (prisma.client.ownerLedgerEntry.findMany as jest.Mock).mock.calls[0][0].where;
      expect(where.personId).toBe(OWNER_ID);
      expect(where.type.notIn).toEqual(expect.arrayContaining(['SaldoInicial', 'Transferencia', 'EntregaEfectivo', 'CobroDirecto']));
      expect(where.period).toEqual({ gte: new Date('2026-01-01'), lte: new Date('2026-12-31') });
    });

    it('rechaza filtros invalidos', async () => {
      await expect(service.getOwnerStatement({ ownerId: 'no-es-uuid' })).rejects.toThrow(
        BadRequestException,
      );
      expect(prisma.client.ownerRendicion.findMany).not.toHaveBeenCalled();
    });
  });

  // ─── Rentabilidad por propiedad ───────────────────────────────────────────

  describe('getPropertyProfitability', () => {
    it('agrupa los pagos por propiedad y calcula el ingreso neto', async () => {
      (prisma.baseClient.$queryRaw as jest.Mock).mockResolvedValue([
        profitabilityRow({ pid: 'prop-1', title: 'Belgrano 100', cobrado: '150000.00', facturado: '121000.00', comisiones: '12000.00' }),
        profitabilityRow({ pid: 'prop-2', title: 'Salta 200', cobrado: '80000.00', comisiones: '5000.00' }),
      ]);

      const report = await service.getPropertyProfitability({});

      expect(report.rows).toHaveLength(2);
      const belgrano = report.rows.find((r) => r.propiedad === 'Belgrano 100')!;
      expect(belgrano.cobrado).toBe('150000.00');
      expect(belgrano.facturado).toBe('121000.00');
      expect(belgrano.comisiones).toBe('12000.00');
      expect(belgrano.ingresoNeto).toBe('138000.00');

      const salta = report.rows.find((r) => r.propiedad === 'Salta 200')!;
      expect(salta.comisiones).toBe('5000.00');
      expect(salta.ingresoNeto).toBe('75000.00');

      expect(report.totals).toEqual([
        {
          moneda: 'ARS',
          values: { cobrado: '230000.00', facturado: '121000.00', comisiones: '17000.00', ingresoNeto: '213000.00' },
        },
      ]);
    });

    it('CP-2063 — lo facturado va a la moneda del comprobante y no a la del pago', async () => {
      // La base ya reparte lo facturado por la moneda de cada comprobante: el reporte lo muestra en su moneda.
      (prisma.baseClient.$queryRaw as jest.Mock).mockResolvedValue([
        profitabilityRow({ pid: 'prop-1', title: 'Belgrano 100', cobrado: '100000.00', facturado: '121000.00' }),
        profitabilityRow({ pid: 'prop-1', title: 'Belgrano 100', currency: 'USD', facturado: '300.00' }),
      ]);

      const report = await service.getPropertyProfitability({});

      const ars = report.rows.find((r) => r.moneda === 'ARS')!;
      const usd = report.rows.find((r) => r.moneda === 'USD')!;
      expect(ars.facturado).toBe('121000.00');
      expect(usd.facturado).toBe('300.00');
      expect(usd.cobrado).toBe('0.00');
      expect(report.totals!.find((t) => t.moneda === 'USD')!.values.facturado).toBe('300.00');
    });

    it('sin cobros no hay renglones ni totales', async () => {
      (prisma.baseClient.$queryRaw as jest.Mock).mockResolvedValue([]);

      const report = await service.getPropertyProfitability({});

      expect(report.rows).toHaveLength(0);
      // Sin filas no hay moneda de la que dar totales.
      expect(report.totals).toEqual([]);
    });

    it('la unidad sin título se nombra por su dirección', async () => {
      (prisma.baseClient.$queryRaw as jest.Mock).mockResolvedValue([
        { ...profitabilityRow({ pid: 'prop-1', title: '', cobrado: '10.00' }), title: null, street: 'Salta', number: '200', floor: '3', apartment: 'B' },
      ]);

      const report = await service.getPropertyProfitability({});

      expect(report.rows[0].propiedad).toBe('Salta 200, piso 3 B');
    });
  });

  // ─── Flujo de caja ────────────────────────────────────────────────────────

  describe('getCashFlow', () => {
    it('arma un renglon por mes del rango con ingresos, egresos y saldo', async () => {
      (prisma.baseClient.$queryRaw as jest.Mock).mockResolvedValue([
        inflowRow('2026-01', 'ARS', '60000.00', '72600.00'),
        inflowRow('2026-02', 'ARS', '40000.00'),
      ]);
      (prisma.client.ownerRendicion.findMany as jest.Mock).mockResolvedValue([
        { netDeposit: '50000.00', currency: 'ARS', depositedAt: new Date(2026, 1, 20), period: new Date(2026, 1, 1) },
      ]);

      const report = await service.getCashFlow({ from: '2026-01-01', to: '2026-03-31' });

      expect(report.rows).toHaveLength(3);
      expect(report.rows[0]).toMatchObject({
        ingresos: '60000.00',
        egresos: '0.00',
        facturado: '72600.00',
        saldoNeto: '60000.00',
      });
      expect(report.rows[1]).toMatchObject({
        ingresos: '40000.00',
        egresos: '50000.00',
        saldoNeto: '-10000.00',
      });
      expect(report.rows[2]).toMatchObject({ ingresos: '0.00', egresos: '0.00' });
      expect(report.totals).toEqual([
        {
          moneda: 'ARS',
          values: { ingresos: '100000.00', egresos: '50000.00', facturado: '72600.00', saldoNeto: '50000.00' },
        },
      ]);
    });

    it('los pagos al locador de la cuenta corriente son egresos, junto con las rendiciones históricas', async () => {
      (prisma.client.ownerLedgerEntry.groupBy as jest.Mock).mockResolvedValue([
        { currency: 'ARS', date: new Date('2026-01-15T00:00:00Z'), _sum: { amount: D('-60000.00') } },
        { currency: 'ARS', date: new Date('2026-01-20T00:00:00Z'), _sum: { amount: D('-5000.50') } },
      ]);
      (prisma.client.ownerRendicion.findMany as jest.Mock).mockResolvedValue([
        { netDeposit: '1000.00', currency: 'ARS', depositedAt: new Date('2026-01-05T00:00:00Z'), period: new Date('2026-01-01T00:00:00Z') },
      ]);

      const report = await service.getCashFlow({ from: '2026-01-01', to: '2026-01-31' });

      expect(report.rows[0]).toMatchObject({ egresos: '66000.50', saldoNeto: '-66000.50' });
      const where = (prisma.client.ownerLedgerEntry.groupBy as jest.Mock).mock.calls[0][0].where;
      expect(where.type).toEqual({ in: ['Transferencia', 'EntregaEfectivo'] });
    });

    it('toma como egresos solo las rendiciones depositadas', async () => {
      (prisma.client.ownerRendicion.findMany as jest.Mock).mockResolvedValue([]);

      await service.getCashFlow({ from: '2026-01-01', to: '2026-01-31' });

      const args = (prisma.client.ownerRendicion.findMany as jest.Mock).mock.calls[0][0];
      expect(args.where.status).toBe(RendicionStatus.Depositada);
      expect(args.where.tenantId).toBe('tenant-1');
    });
  });

  // ─── Resumen de comisiones ────────────────────────────────────────────────

  describe('getCommissionSummary', () => {
    it('suma comision mas honorarios por rendicion', async () => {
      (prisma.client.ownerRendicion.findMany as jest.Mock).mockResolvedValue([
        rendicion({
          period: new Date('2026-01-01T00:00:00Z'),
          commissionAmount: '8000.00',
          adminFeeAmount: '2000.00',
          propertyTitle: 'Belgrano 100',
          owner: { firstName: 'Ana', lastName: 'Diaz' },
          commissionType: 'FixedPercent',
        }),
        rendicion({
          period: new Date('2026-02-01T00:00:00Z'),
          commissionAmount: '7500.50',
          adminFeeAmount: '1000.00',
          propertyTitle: 'Belgrano 100',
          owner: { firstName: 'Ana', lastName: 'Diaz' },
          commissionType: 'FixedPercent',
        }),
      ]);

      const report = await service.getCommissionSummary({ contractId: CONTRACT_ID });

      expect(report.rows[0]).toMatchObject({
        propietario: 'Ana Diaz',
        tipoComision: 'FixedPercent',
        comision: '8000.00',
        honorarios: '2000.00',
        total: '10000.00',
      });
      expect(report.totals).toEqual([
        { moneda: 'ARS', values: { comision: '15500.50', honorarios: '3000.00', total: '18500.50' } },
      ]);
    });

    it('agrupa comisión y gastos de la cuenta corriente por mes, contrato y locador', async () => {
      (prisma.baseClient.$queryRaw as jest.Mock).mockResolvedValue([
        commissionRow({ period: '2026-10-01', comision: '4605.00', honorarios: '500.00' }),
        commissionRow({ period: '2026-10-01', comision: '2163.00', personId: 'luis', person: { firstName: 'Luis', lastName: 'Paz' } }),
      ]);
      (prisma.client.ownerRendicion.findMany as jest.Mock).mockResolvedValue([
        rendicion({ period: new Date('2026-01-01T00:00:00Z'), commissionAmount: '100.00', propertyTitle: 'Belgrano 100' }),
      ]);

      const report = await service.getCommissionSummary({ contractId: CONTRACT_ID, from: '2026-01-01' });

      expect(report.rows).toEqual([
        { propiedad: 'Belgrano 100', propietario: 'Ana Diaz', periodo: '10/2026', tipoComision: 'FixedPercent', moneda: 'ARS', comision: '4605.00', honorarios: '500.00', total: '5105.00' },
        { propiedad: 'Belgrano 100', propietario: 'Luis Paz', periodo: '10/2026', tipoComision: 'FixedPercent', moneda: 'ARS', comision: '2163.00', honorarios: '0.00', total: '2163.00' },
        expect.objectContaining({ propiedad: 'Belgrano 100 (rendición histórica)', comision: '100.00' }),
      ]);
      // La suma va a la base con la inmobiliaria explícita y los filtros pedidos.
      const sql = (prisma.baseClient.$queryRaw as jest.Mock).mock.calls[0][0] as Prisma.Sql;
      expect(sql.values).toEqual(expect.arrayContaining(['tenant-1', '2026-01-01', CONTRACT_ID]));
    });

    it('muestra un guion cuando la rendicion no tiene propietario cargado', async () => {
      (prisma.client.ownerRendicion.findMany as jest.Mock).mockResolvedValue([
        rendicion({ period: new Date('2026-01-01T00:00:00Z'), owner: null }),
      ]);

      const report = await service.getCommissionSummary({});

      expect(report.rows[0].propietario).toBe('—');
      expect(report.rows[0].tipoComision).toBe('—');
    });
  });

  // ─── Analitica del embudo ─────────────────────────────────────────────────

  describe('getPipelineAnalytics', () => {
    const DAY = 86400000;

    it('calcula tasa de conversion y promedio de dias por etapa', async () => {
      (prisma.client.pipeline.findMany as jest.Mock).mockResolvedValue([
        {
          name: 'Alquileres',
          stages: [
            {
              name: 'Contacto',
              leads: [
                { status: LeadStatus.Nuevo },
                { status: LeadStatus.Perdido },
                {
                  status: LeadStatus.Convertido,
                  createdAt: new Date('2026-01-01T00:00:00Z'),
                  convertedAt: new Date('2026-01-11T00:00:00Z'),
                },
                {
                  status: LeadStatus.Convertido,
                  createdAt: new Date('2026-01-01T00:00:00Z'),
                  convertedAt: new Date('2026-01-21T00:00:00Z'),
                },
              ],
            },
            { name: 'Visita', leads: [] },
          ],
        },
      ]);

      const report = await service.getPipelineAnalytics({});

      expect(report.rows[0]).toEqual({
        etapa: 'Alquileres — Contacto',
        leadsActuales: '4',
        convertidos: '2',
        perdidos: '1',
        tasaConversion: '50.0%',
        promedioConversionDias: '15',
      });
      // Una etapa sin leads no divide por cero.
      expect(report.rows[1]).toMatchObject({
        leadsActuales: '0',
        tasaConversion: '0.0%',
        promedioConversionDias: '0',
      });
      expect(report.summary).toEqual({
        totalLeads: '4',
        totalConvertidos: '2',
        tasaConversionGeneral: '50.0%',
      });
    });

    it('acumula el embudo de todos los pipelines del tenant', async () => {
      const converted = {
        status: LeadStatus.Convertido,
        createdAt: new Date(Date.now() - 5 * DAY),
        convertedAt: new Date(),
      };
      (prisma.client.pipeline.findMany as jest.Mock).mockResolvedValue([
        { name: 'Alquileres', stages: [{ name: 'Contacto', leads: [converted] }] },
        { name: 'Ventas', stages: [{ name: 'Contacto', leads: [{ status: LeadStatus.Nuevo }] }] },
      ]);

      const report = await service.getPipelineAnalytics({});

      expect(report.rows.map((r) => r.etapa)).toEqual([
        'Alquileres — Contacto',
        'Ventas — Contacto',
      ]);
      expect(report.summary).toEqual({
        totalLeads: '2',
        totalConvertidos: '1',
        tasaConversionGeneral: '50.0%',
      });
    });

    it('acota los leads al pipeline y al rango pedidos', async () => {
      (prisma.client.pipeline.findMany as jest.Mock).mockResolvedValue([]);

      await service.getPipelineAnalytics({
        pipelineId: PIPELINE_ID,
        from: '2026-01-01',
        to: '2026-01-31',
      });

      const args = (prisma.client.pipeline.findMany as jest.Mock).mock.calls[0][0];
      expect(args.where).toEqual({ tenantId: 'tenant-1', id: PIPELINE_ID });
      const leadWhere = args.include.stages.include.leads.where;
      expect(leadWhere.tenantId).toBe('tenant-1');
      expect(leadWhere.createdAt).toEqual({
        gte: new Date('2026-01-01'),
        lte: new Date('2026-01-31T23:59:59.999Z'),
      });
    });
  });

  // ─── Morosidad ────────────────────────────────────────────────────────────

  describe('el "hasta" del filtro incluye ese día completo', () => {
    it('flujo de caja: un cobro del último día del rango entra', async () => {
      (prisma.client.ownerRendicion.findMany as jest.Mock).mockResolvedValue([]);

      await service.getCashFlow({ from: '2026-10-01', to: '2026-10-10' });

      const end = new Date('2026-10-10T23:59:59.999Z');
      const sql = (prisma.baseClient.$queryRaw as jest.Mock).mock.calls[0][0] as Prisma.Sql;
      expect(sql.values).toEqual(expect.arrayContaining(['tenant-1', '2026-10-01T00:00:00.000Z', end.toISOString()]));
      expect((prisma.client.ownerLedgerEntry.groupBy as jest.Mock).mock.calls[0][0].where.date.lte).toEqual(end);
      expect((prisma.client.ownerRendicion.findMany as jest.Mock).mock.calls[0][0].where.depositedAt.lte).toEqual(end);
    });

    it('flujo de caja sin fechas: llega hasta el final del 31 de diciembre', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-11-27T15:00:00Z'));
      (prisma.client.ownerRendicion.findMany as jest.Mock).mockResolvedValue([]);

      const report = await service.getCashFlow({});

      const sql = (prisma.baseClient.$queryRaw as jest.Mock).mock.calls[0][0] as Prisma.Sql;
      expect(sql.values).toEqual(expect.arrayContaining(['2026-01-01T00:00:00.000Z', '2026-12-31T23:59:59.999Z']));
      expect(report.rows).toHaveLength(12);
      jest.useRealTimers();
    });

    it('rentabilidad: un cobro del último día del rango entra', async () => {
      await service.getPropertyProfitability({ from: '2026-10-01', to: '2026-10-10' });

      const sql = (prisma.baseClient.$queryRaw as jest.Mock).mock.calls[0][0] as Prisma.Sql;
      expect(sql.values).toEqual(
        expect.arrayContaining(['tenant-1', '2026-10-01T00:00:00.000Z', '2026-10-10T23:59:59.999Z']),
      );
    });
  });

  describe('getMorosidad', () => {
    function liquidacion(opts: { dueDate: Date; total: string; inquilino?: boolean }) {
      return {
        dueDate: opts.dueDate,
        period: new Date('2026-01-01T00:00:00Z'),
        total: opts.total,
        currency: 'ARS',
        contract: {
          property: { title: 'Belgrano 100', street: null },
          persons: opts.inquilino
            ? [{ role: 'Inquilino', person: { firstName: 'Luis', lastName: 'Gomez' } }]
            : [],
        },
      };
    }

    it('acumula el total vencido y los dias de atraso', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-03-31T12:00:00Z'));
      (prisma.client.liquidacion.findMany as jest.Mock).mockResolvedValue([
        liquidacion({ dueDate: new Date('2026-03-01T00:00:00Z'), total: '120000.00', inquilino: true }),
        liquidacion({ dueDate: new Date('2026-03-21T00:00:00Z'), total: '80000.50' }),
      ]);

      const report = await service.getMorosidad({});

      expect(report.rows[0]).toMatchObject({
        inquilino: 'Luis Gomez',
        diasVencidos: '30',
        monto: '120000.00',
        moneda: 'ARS',
      });
      expect(report.rows[1]).toMatchObject({ inquilino: '—', diasVencidos: '10' });
      expect(report.summary).toEqual({ cantidadVencidas: '2' });
      expect(report.totals).toEqual([{ moneda: 'ARS', values: { monto: '200000.50' } }]);

      jest.useRealTimers();
    });

    it('lo que vence hoy no está en mora, ni de noche cuando en UTC ya es mañana', async () => {
      // 10/03 a las 22:00 de Buenos Aires = 11/03 01:00 UTC.
      jest.useFakeTimers().setSystemTime(new Date('2026-03-11T01:00:00Z'));
      (prisma.client.liquidacion.findMany as jest.Mock).mockResolvedValue([
        liquidacion({ dueDate: new Date('2026-03-05T00:00:00Z'), total: '90000.00' }),
      ]);

      const report = await service.getMorosidad({});

      const args = (prisma.client.liquidacion.findMany as jest.Mock).mock.calls[0][0];
      expect(args.where.dueDate.lt).toEqual(new Date('2026-03-10T00:00:00Z'));
      expect(report.rows[0].diasVencidos).toBe('5');

      jest.useRealTimers();
    });

    it('solo mira liquidaciones enviadas o vencidas con vencimiento pasado', async () => {
      (prisma.client.liquidacion.findMany as jest.Mock).mockResolvedValue([]);

      await service.getMorosidad({ contractId: CONTRACT_ID });

      const args = (prisma.client.liquidacion.findMany as jest.Mock).mock.calls[0][0];
      expect(args.where.status).toEqual({ in: ['Enviada', 'Vencida'] });
      expect(args.where.dueDate.lt).toBeInstanceOf(Date);
      expect(args.where.contractId).toBe(CONTRACT_ID);
      expect(args.where.contract.tenantId).toBe('tenant-1');
    });
  });

  // ─── Monedas (CP-2011) ────────────────────────────────────────────────────

  describe('CP-2011 — monedas distintas nunca se suman', () => {
    it('estado de cuenta: un renglón y un total por moneda', async () => {
      const e = (period: string, type: string, amount: string, currency: string) => ({
        period: new Date(`${period}T00:00:00Z`),
        propertyId: 'p1',
        property: { title: 'Belgrano 100' },
        type,
        amount,
        currency,
      });
      (prisma.client.ownerLedgerEntry.findMany as jest.Mock).mockResolvedValue([
        e('2026-10-01', 'Alquiler', '100000.00', 'ARS'),
        e('2026-10-01', 'Alquiler', '800.00', 'USD'),
        e('2026-10-01', 'Comision', '-200.00', 'USD'),
      ]);
      (prisma.client.ownerRendicion.findMany as jest.Mock).mockResolvedValue([]);

      const report = await service.getOwnerStatement({ ownerId: OWNER_ID });

      expect(report.rows.map((r) => [r.moneda, r.cobrado, r.comision])).toEqual([
        ['ARS', '100000.00', '0.00'],
        ['USD', '800.00', '200.00'],
      ]);
      expect(report.totals).toEqual([
        { moneda: 'ARS', values: expect.objectContaining({ cobrado: '100000.00', depositoNeto: '100000.00' }) },
        { moneda: 'USD', values: expect.objectContaining({ cobrado: '800.00', comision: '200.00', depositoNeto: '600.00' }) },
      ]);
    });

    it('rentabilidad: la misma propiedad con cobros en dos monedas da dos renglones', async () => {
      (prisma.baseClient.$queryRaw as jest.Mock).mockResolvedValue([
        profitabilityRow({ pid: 'prop-1', title: 'Belgrano 100', cobrado: '100000.00' }),
        profitabilityRow({ pid: 'prop-1', title: 'Belgrano 100', cobrado: '500.00', currency: 'USD' }),
      ]);

      const report = await service.getPropertyProfitability({});

      expect(report.rows.map((r) => [r.moneda, r.cobrado])).toEqual([
        ['ARS', '100000.00'],
        ['USD', '500.00'],
      ]);
      expect(report.totals?.map((t) => t.moneda)).toEqual(['ARS', 'USD']);
    });

    it('flujo de caja: cada mes sale una vez por moneda con movimientos y los totales no se mezclan', async () => {
      (prisma.baseClient.$queryRaw as jest.Mock).mockResolvedValue([
        inflowRow('2026-01', 'ARS', '90000.00'),
        inflowRow('2026-02', 'USD', '1500.00'),
      ]);
      (prisma.client.ownerLedgerEntry.groupBy as jest.Mock).mockResolvedValue([
        { currency: 'USD', date: new Date('2026-02-20T12:00:00Z'), _sum: { amount: D('-200.00') } },
      ]);
      (prisma.client.ownerRendicion.findMany as jest.Mock).mockResolvedValue([]);

      const report = await service.getCashFlow({ from: '2026-01-01', to: '2026-02-28' });

      expect(report.rows.map((r) => [r.mesKey, r.moneda, r.ingresos, r.egresos])).toEqual([
        ['2026-01', 'ARS', '90000.00', '0.00'],
        ['2026-01', 'USD', '0.00', '0.00'],
        ['2026-02', 'ARS', '0.00', '0.00'],
        ['2026-02', 'USD', '1500.00', '200.00'],
      ]);
      expect(report.totals).toEqual([
        { moneda: 'ARS', values: { ingresos: '90000.00', egresos: '0.00', facturado: '0.00', saldoNeto: '90000.00' } },
        { moneda: 'USD', values: { ingresos: '1500.00', egresos: '200.00', facturado: '0.00', saldoNeto: '1300.00' } },
      ]);
    });

    it('comisiones: dos monedas, dos totales', async () => {
      (prisma.baseClient.$queryRaw as jest.Mock).mockResolvedValue([
        commissionRow({ period: '2026-10-01', comision: '1000.00' }),
        commissionRow({ period: '2026-10-01', comision: '50.00', currency: 'USD' }),
      ]);
      (prisma.client.ownerRendicion.findMany as jest.Mock).mockResolvedValue([]);

      const report = await service.getCommissionSummary({});

      expect(report.totals).toEqual([
        { moneda: 'ARS', values: { comision: '1000.00', honorarios: '0.00', total: '1000.00' } },
        { moneda: 'USD', values: { comision: '50.00', honorarios: '0.00', total: '50.00' } },
      ]);
    });

    it('morosidad: el total vencido sale por moneda', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-03-31T12:00:00Z'));
      const liq = (total: string, currency: string) => ({
        dueDate: new Date('2026-03-01T00:00:00Z'),
        period: new Date('2026-01-01T00:00:00Z'),
        total,
        currency,
        contract: { property: { title: 'Belgrano 100', street: null }, persons: [] },
      });
      (prisma.client.liquidacion.findMany as jest.Mock).mockResolvedValue([liq('120000.00', 'ARS'), liq('300.00', 'USD')]);

      const report = await service.getMorosidad({});

      expect(report.totals).toEqual([
        { moneda: 'ARS', values: { monto: '120000.00' } },
        { moneda: 'USD', values: { monto: '300.00' } },
      ]);
      jest.useRealTimers();
    });
  });

  // ─── Zona horaria (CP-131, DEF-11) ────────────────────────────────────────

  describe('getCashFlow con el proceso en hora de Buenos Aires', () => {
    const previousTz = process.env.TZ;

    beforeAll(() => {
      process.env.TZ = 'America/Argentina/Buenos_Aires';
    });

    afterAll(() => {
      if (previousTz === undefined) delete process.env.TZ;
      else process.env.TZ = previousTz;
    });

    it('un trimestre da tres renglones y cada pago cae en su mes UTC', async () => {
      (prisma.baseClient.$queryRaw as jest.Mock).mockResolvedValue([
        inflowRow('2026-01', 'ARS', '60000.00'),
        inflowRow('2026-03', 'ARS', '40000.00'),
      ]);
      (prisma.client.ownerRendicion.findMany as jest.Mock).mockResolvedValue([]);

      const report = await service.getCashFlow({ from: '2026-01-01', to: '2026-03-31' });

      expect(report.rows).toHaveLength(3);
      expect(report.rows.map((r: any) => r.ingresos)).toEqual(['60000.00', '0.00', '40000.00']);
      expect(report.rows[0].mes).toMatch(/enero/i);
    });
  });
});
