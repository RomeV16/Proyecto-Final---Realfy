import { DashboardService } from './dashboard.service';
import { DashboardCacheService } from './dashboard-cache.service';

/**
 * DEF-729: la tasa de morosidad y su serie de 12 meses salen de dos agregaciones, no de 26 cuentas. Los grupos son los
 * que da la base (período y estado de las activas; vencimiento de las vencidas).
 */
function build(activeByPeriod: any[], overdueByDueDate: any[]) {
  const groupBy = jest.fn(async (args: any) => (args.by[0] === 'period' ? activeByPeriod : overdueByDueDate));
  const prisma = { client: { liquidacion: { groupBy } } } as any;
  return { service: new DashboardService(prisma, new DashboardCacheService()), groupBy };
}

const active = (period: string, status: string, count: number) => ({ period: new Date(`${period}T00:00:00.000Z`), status, _count: { _all: count } });
const overdue = (dueDate: string, count: number) => ({ dueDate: new Date(`${dueDate}T00:00:00.000Z`), _count: { _all: count } });

describe('DashboardService.getDelinquencyRate', () => {
  afterEach(() => jest.useRealTimers());

  it('CP-4088 — la tasa actual es lo vencido sobre lo activo y la serie suma los grupos hasta el cierre de cada mes', async () => {
    jest.useFakeTimers({ now: new Date('2026-06-15T15:00:00.000Z') });
    const { service, groupBy } = build(
      [active('2026-03-01', 'Vencida', 2), active('2026-03-01', 'Enviada', 3), active('2026-05-01', 'Vencida', 1), active('2026-06-01', 'Enviada', 4)],
      [overdue('2026-03-10', 2), overdue('2026-05-10', 1)],
    );

    const result = await service.getDelinquencyRate('t1');

    // 3 vencidas de 10 activas.
    expect(result.current).toBe(30);
    expect(result.trend).toHaveLength(12);
    expect(result.trend[0]).toEqual({ month: '2025-07', pct: 0 });
    // Marzo: 2 vencidas con vencimiento hasta marzo sobre 5 con período hasta marzo.
    expect(result.trend.find((p) => p.month === '2026-03')).toEqual({ month: '2026-03', pct: 40 });
    // Junio: las 3 vencidas sobre las 10 activas.
    expect(result.trend.find((p) => p.month === '2026-06')).toEqual({ month: '2026-06', pct: 30 });
    // Dos consultas y no veintiséis.
    expect(groupBy).toHaveBeenCalledTimes(2);
  });

  it('CP-4088 — sin liquidaciones activas da cero y la segunda lectura sale del caché', async () => {
    const { service, groupBy } = build([], []);

    expect(await service.getDelinquencyRate('t1')).toEqual({ current: 0, trend: expect.any(Array) });
    await service.getDelinquencyRate('t1');

    expect(groupBy).toHaveBeenCalledTimes(2);
  });
});
