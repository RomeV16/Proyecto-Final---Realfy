import { DashboardCacheService } from './dashboard-cache.service';
import { DashboardService } from './dashboard.service';

describe('DashboardService.getProfitabilityByProperty — por moneda (CP-2372)', () => {
  const property = { id: 'p1', title: 'Depto', street: 'Calle', number: '1', city: 'CABA' };
  const liquidacion = (id: string, currency: string) => ({
    id,
    status: 'Pagada',
    currency,
    contract: { propertyId: 'p1', property },
  });

  it('una propiedad con alquileres en pesos y en dólares da un renglón por moneda y no suma $500.800', async () => {
    const client: any = {
      payment: {
        findMany: jest.fn().mockResolvedValue([
          { amount: '500000.00', currency: 'ARS', liquidacion: liquidacion('l1', 'ARS') },
          { amount: '800.00', currency: 'USD', liquidacion: liquidacion('l2', 'USD') },
        ]),
      },
      liquidacionLineItem: {
        findMany: jest.fn().mockResolvedValue([
          { amount: '20000.00', liquidacion: { currency: 'ARS', contract: { propertyId: 'p1' } } },
          { amount: '50.00', liquidacion: { currency: 'USD', contract: { propertyId: 'p1' } } },
        ]),
      },
    };
    const service = new DashboardService({ client } as any, new DashboardCacheService());

    const rows = await service.getProfitabilityByProperty('tenant-1', { from: new Date('2026-01-01'), to: new Date('2026-12-31') });

    expect(rows).toEqual([
      expect.objectContaining({ propertyId: 'p1', currency: 'ARS', revenue: 500000, expenses: 20000, net: 480000 }),
      expect.objectContaining({ propertyId: 'p1', currency: 'USD', revenue: 800, expenses: 50, net: 750 }),
    ]);
  });
});
