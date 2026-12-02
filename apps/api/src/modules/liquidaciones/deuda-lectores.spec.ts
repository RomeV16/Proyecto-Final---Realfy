import Decimal from 'decimal.js';
import { DashboardService } from '../dashboard/dashboard.service';
import { fakeLiquidacion } from '../dashboard/dashboard-stats.testing';
import { PaymentsService } from '../payments/payments.service';
import { DailyContextService } from '../ai/daily-context.service';
import { ReportsService } from '../reports/reports.service';
import { PenaltiesController } from '../penalties/penalties.controller';

/**
 * CP-139 (DEF-19): los cinco lectores de la deuda (resumen de pagos, panel,
 * contexto diario, reporte de morosidad y morosos de punitorios) usan el mismo
 * criterio: saldo pendiente (total menos pagos) de las liquidaciones por cobrar.
 *
 * Escenario común, con "hoy" el 17/08/2026:
 *   L1 Vencida, total 250000.00, pagó 100000.00 (saldo 150000.00), venció el 10/07
 *   L2 Enviada, total  90000.00, sin pagos       (saldo  90000.00), vence el 25/08
 *   L3 Enviada, total  60000.50, pagó 10000.25   (saldo  50000.25), venció el 05/08
 *   L4 Pagada,  total  70000.00, pagó 70000.00   (saldo 0)
 */
const NOW = new Date('2026-08-17T12:00:00.000Z');

const persons = [
  { role: 'Inquilino', person: { id: 'per-1', firstName: 'Lucía', lastName: 'Fernández' } },
];
const contract = { id: 'con-1', property: { id: 'prop-1', title: 'Depto Demo' }, persons };

const L1 = {
  id: 'liq-1',
  contractId: 'con-1',
  period: new Date('2026-07-01T00:00:00.000Z'),
  dueDate: new Date('2026-07-10T00:00:00.000Z'),
  total: '250000.00',
  currency: 'ARS',
  status: 'Vencida',
  payments: [{ amount: '100000.00' }],
  penalties: [],
  contract,
};
const L2 = {
  id: 'liq-2',
  contractId: 'con-1',
  period: new Date('2026-08-01T00:00:00.000Z'),
  dueDate: new Date('2026-08-25T00:00:00.000Z'),
  total: '90000.00',
  currency: 'ARS',
  status: 'Enviada',
  payments: [],
  penalties: [],
  contract,
};
const L3 = {
  id: 'liq-3',
  contractId: 'con-1',
  period: new Date('2026-08-01T00:00:00.000Z'),
  dueDate: new Date('2026-08-05T00:00:00.000Z'),
  total: '60000.50',
  currency: 'ARS',
  status: 'Enviada',
  payments: [{ amount: '10000.25' }],
  penalties: [],
  contract,
};
const L4 = {
  id: 'liq-4',
  contractId: 'con-1',
  period: new Date('2026-08-01T00:00:00.000Z'),
  dueDate: new Date('2026-08-10T00:00:00.000Z'),
  total: '70000.00',
  currency: 'ARS',
  status: 'Pagada',
  payments: [{ amount: '70000.00' }],
  penalties: [],
  contract,
};
const ALL = [L1, L2, L3, L4];

/** Filtra por `where.status` como lo haría la base. */
function findMany(rows: any[]) {
  return jest.fn(async (args: any = {}) => {
    const status = args.where?.status;
    const allowed: string[] | null =
      status === undefined ? null : typeof status === 'string' ? [status] : status.in;
    return rows.filter((l) => !allowed || allowed.includes(l.status));
  });
}

/** `payment.groupBy` por liquidación: la suma de lo cobrado de las que esperan cobro. */
function paymentSums(rows: any[]) {
  return jest.fn(async (args: any) => {
    const allowed: string[] = args.where.liquidacion.status.in;
    return rows
      .filter((l) => allowed.includes(l.status) && l.payments.length > 0)
      .map((l) => ({
        liquidacionId: l.id,
        _sum: { amount: l.payments.reduce((acc: Decimal, p: any) => acc.plus(p.amount), new Decimal(0)) },
      }));
  });
}

describe('Lectores de deuda: escenario con pago parcial y liquidación vencida', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('resumen de pagos (PaymentsService.debtSummary)', async () => {
    const prisma = { client: { liquidacion: { findMany: findMany(ALL) }, payment: { groupBy: paymentSums(ALL) } } } as any;
    const summary = await new PaymentsService(prisma).debtSummary();

    // Por moneda y con centavos (DEF-257): el resumen ya no suma monedas ni redondea al peso.
    expect(summary.byCurrency).toEqual([
      { currency: 'ARS', pendiente: { count: 1, monto: '90000.00' }, vencida: { count: 2, monto: '200000.25' } },
    ]);
    expect(summary.items.map((i: any) => i.id)).toEqual(['liq-1', 'liq-3', 'liq-2']);
  });

  it('panel (DashboardService.getStats)', async () => {
    const prisma = {
      client: {
        property: { findMany: jest.fn().mockResolvedValue([]) },
        contract: { findMany: jest.fn().mockResolvedValue([]) },
        liquidacion: fakeLiquidacion(ALL),
        ticket: { findMany: jest.fn().mockResolvedValue([]) },
        service: { count: jest.fn().mockResolvedValue(0) },
      },
    } as any;
    const stats: any = await new DashboardService(prisma, {} as any).getStats();

    expect(stats.collections).toEqual({
      total: 360000,
      pagada: 70000,
      pendiente: 90000,
      vencida: 200000,
      rate: 19,
      period: '2026-08',
      count: 3,
    });
    expect(stats.delinquency).toEqual({ overdueAmount: 200000, rate: 56, rentRollRate: null });
    expect(stats.pendingLiquidaciones).toBe(3);
    expect(stats.agenda.collections.map((p: any) => [p.id, p.amount])).toEqual([
      ['liq-1', 150000],
      ['liq-3', 50000],
      ['liq-2', 90000],
    ]);
  });

  it('contexto diario (DailyContextService.build)', async () => {
    const outstanding = [L1, L2, L3];
    const prisma = {
      client: {
        liquidacion: { findMany: findMany(outstanding) },
        contract: { findMany: jest.fn().mockResolvedValue([]) },
        ticket: { findMany: jest.fn().mockResolvedValue([]) },
        lead: { findMany: jest.fn().mockResolvedValue([]) },
      },
    } as any;
    const ctx = await new DailyContextService(prisma).build(NOW);

    expect(ctx.totals.overdueAmount).toBe(200000);
    expect(ctx.totals.pendingAmount).toBe(90000);
    expect(ctx.totals.overdueCollections).toBe(2);
    const cobranzas = ctx.items.filter((i) => i.kind === 'cobranza');
    expect(cobranzas.map((i) => i.amount)).toEqual([150000, 50000, 90000]);
  });

  it('reporte de morosidad (ReportsService.getMorosidad)', async () => {
    const prisma = { client: { liquidacion: { findMany: findMany([L1, L3]) } } } as any;
    const tenantContext = { getTenantId: jest.fn().mockReturnValue('tenant-1') } as any;
    const report = await new ReportsService(prisma, tenantContext).getMorosidad({});

    expect(report.rows.map((r: any) => r.monto)).toEqual(['150000.00', '50000.25']);
    expect(report.summary).toEqual({ cantidadVencidas: '2' });
    expect(report.totals).toEqual([{ moneda: 'ARS', values: { monto: '200000.25' } }]);
  });

  it('morosos de punitorios (PenaltiesController.getDelinquentTenants)', async () => {
    const prisma = { baseClient: { liquidacion: { findMany: findMany([L1, L3]) } } } as any;
    const tenantContext = { getTenantId: jest.fn().mockReturnValue('tenant-1') } as any;
    const controller = new PenaltiesController(prisma, tenantContext, {} as any, {} as any, {} as any);
    const morosos = await controller.getDelinquentTenants();

    expect(morosos).toHaveLength(1);
    expect(morosos[0].totalDebt).toBe('200000.25');
  });
});
