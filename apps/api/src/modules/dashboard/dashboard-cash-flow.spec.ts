import { DashboardCacheService } from './dashboard-cache.service';
import { DashboardService } from './dashboard.service';

/**
 * Flujo de caja del panel: los egresos son los pagos a los locadores de la
 * cuenta corriente (ADR-0009) más las rendiciones viejas depositadas.
 */
describe('DashboardService.getCashFlow', () => {
  function build() {
    const client: any = {
      payment: {
        findMany: jest.fn().mockResolvedValue([{ amount: '100000.00', paidAt: new Date('2026-03-05T12:00:00Z') }]),
      },
      ownerLedgerEntry: {
        findMany: jest.fn().mockResolvedValue([
          { amount: '-60000.00', date: new Date('2026-03-15T00:00:00Z') },
          { amount: '-5000.00', date: new Date('2026-04-02T00:00:00Z') },
        ]),
      },
      ownerRendicion: {
        findMany: jest.fn().mockResolvedValue([{ netDeposit: '20000.00', depositedAt: new Date('2026-03-20T00:00:00Z') }]),
      },
    };
    const service = new DashboardService({ client } as any, new DashboardCacheService());
    return { service, client };
  }

  it('suma como egreso los pagos al locador y las rendiciones históricas depositadas', async () => {
    const { service, client } = build();
    const rows = await service.getCashFlow(
      'tenant-1',
      { from: new Date('2026-03-01T00:00:00Z'), to: new Date('2026-04-30T00:00:00Z') },
      'month',
    );
    expect(rows).toEqual([
      { period: '2026-03', currency: 'ARS', inflow: 100000, outflow: 80000, net: 20000 },
      { period: '2026-04', currency: 'ARS', inflow: 0, outflow: 5000, net: -5000 },
    ]);
    const where = client.ownerLedgerEntry.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ tenantId: 'tenant-1', type: { in: ['Transferencia', 'EntregaEfectivo'] } });
  });

  it('el neto queda al centavo, sin el error de restar importes con decimales', async () => {
    const { service, client } = build();
    client.payment.findMany.mockResolvedValue([{ amount: '1000.30', paidAt: new Date('2026-03-05T12:00:00Z') }]);
    client.ownerLedgerEntry.findMany.mockResolvedValue([{ amount: '-999.90', date: new Date('2026-03-15T00:00:00Z') }]);
    client.ownerRendicion.findMany.mockResolvedValue([]);
    const rows = await service.getCashFlow(
      'tenant-1',
      { from: new Date('2026-03-01T00:00:00Z'), to: new Date('2026-03-31T00:00:00Z') },
      'month',
    );
    // 1000.3 - 999.9 en coma flotante da 0.39999999999997726.
    expect(rows).toEqual([{ period: '2026-03', currency: 'ARS', inflow: 1000.3, outflow: 999.9, net: 0.4 }]);
  });

  it('CP-2371 — nunca suma monedas: un renglón por período y moneda', async () => {
    const { service, client } = build();
    client.payment.findMany.mockResolvedValue([
      { amount: '500000.00', currency: 'ARS', paidAt: new Date('2026-03-05T12:00:00Z') },
      { amount: '800.00', currency: 'USD', paidAt: new Date('2026-03-06T12:00:00Z') },
    ]);
    client.ownerLedgerEntry.findMany.mockResolvedValue([
      { amount: '-100000.00', currency: 'ARS', date: new Date('2026-03-15T00:00:00Z') },
      { amount: '-300.00', currency: 'USD', date: new Date('2026-03-16T00:00:00Z') },
    ]);
    client.ownerRendicion.findMany.mockResolvedValue([]);
    const rows = await service.getCashFlow(
      'tenant-1',
      { from: new Date('2026-03-01T00:00:00Z'), to: new Date('2026-03-31T00:00:00Z') },
      'month',
    );
    expect(rows).toEqual([
      { period: '2026-03', currency: 'ARS', inflow: 500000, outflow: 100000, net: 400000 },
      { period: '2026-03', currency: 'USD', inflow: 800, outflow: 300, net: 500 },
    ]);
  });
});
