import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { AdjustmentPeriod, AdjustmentType, ContractStatus, ContractType, PersonRole, PropertyType } from '@realfy/shared';

/**
 * CP-2680 a CP-2683: ningún número del panel ni de los reportes cuenta un cobro anulado ni una liquidación cerrada
 * sin cobro como cobrada. En cada endpoint que suma cobros se toma el resultado, se registra un cobro, se anula y se
 * comprueba que el resultado vuelve exactamente al anterior (y que mientras estuvo vigente el cobro sí contaba).
 */
describe('Panel y reportes con cobros anulados (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
  });
  afterAll(async () => {
    await cleanDatabase(prisma);
    await teardownTestApp();
  });
  beforeEach(async () => {
    await cleanDatabase(prisma);
  });

  const http = () => request(app.getHttpServer());

  async function setup() {
    const admin = await registerUser(app, { email: 'admin@cobros-anulados.test', password: 'Password123!', firstName: 'Admin', lastName: 'Prueba' });
    const token = admin.accessToken as string;
    const auth = { Authorization: `Bearer ${token}` };
    const post = (path: string, body: object = {}) => http().post(`/api${path}`).set(auth).send(body);
    const get = (path: string) => http().get(`/api${path}`).set(auth);
    const owner = (await post('/persons', { firstName: 'Ana', lastName: 'Locadora' }).expect(201)).body.id;
    const tenant = (await post('/persons', { firstName: 'Ines', lastName: 'Inquilina' }).expect(201)).body.id;
    await post(`/persons/${tenant}/roles`, { role: PersonRole.Inquilino }).expect(201);
    const property = (await post('/properties', { title: 'Unidad sintética', type: PropertyType.Departamento }).expect(201)).body;
    const contract = (
      await post('/contracts', {
        propertyId: property.id,
        contractType: ContractType.Alquiler,
        status: ContractStatus.Activo,
        startDate: '2026-01-01T00:00:00.000Z',
        endDate: '2028-12-31T00:00:00.000Z',
        rentAmount: '100000.00',
        rentCurrency: 'ARS',
        adjustmentType: AdjustmentType.IPC,
        adjustmentPeriod: AdjustmentPeriod.Anual,
        guarantees: [],
        persons: [
          { personId: owner, role: PersonRole.Propietario },
          { personId: tenant, role: PersonRole.Inquilino },
        ],
      }).expect(201)
    ).body;
    await post('/liquidaciones/generate', { month: 11, year: 2026 }).expect(201);
    const liq = (await get(`/liquidaciones?contractId=${contract.id}&limit=10`).expect(200)).body.items[0];
    for (const status of ['Revision', 'Aprobada', 'Enviada']) await post(`/liquidaciones/${liq.id}/transition`, { status }).expect(200);
    // Con el vencimiento por delante, anular el cobro devuelve la liquidación a Enviada (pasado, la devolvería a Vencida).
    await prisma.baseClient.liquidacion.update({ where: { id: liq.id }, data: { dueDate: new Date('2027-01-10') } });
    return { post, get, owner, contract, liq };
  }

  /** Todo lo que el panel y los reportes dicen del cobro, en una sola foto comparable. */
  async function snapshot(ctx: Awaited<ReturnType<typeof setup>>) {
    const paths = [
      '/dashboard/stats',
      '/dashboard/profitability',
      '/dashboard/cash-flow',
      '/dashboard/delinquency-rate',
      `/reports/ownerStatement?ownerId=${ctx.owner}`,
      '/reports/propertyProfitability',
      '/reports/cashFlow',
      '/reports/commissionSummary',
      '/reports/morosidad',
    ];
    const out: Record<string, unknown> = {};
    for (const path of paths) {
      const body = (await ctx.get(path).expect(200)).body;
      // La hora en que se armó el reporte cambia entre pedidos; lo demás tiene que quedar igual.
      if (body && typeof body === 'object') delete body.generatedAt;
      out[path] = body;
    }
    return out;
  }

  it('CP-2680 — registrar un cobro y anularlo deja el panel y todos los reportes que suman cobros exactamente como estaban', async () => {
    const ctx = await setup();
    const before = await snapshot(ctx);

    const paid = (await ctx.post(`/liquidaciones/${ctx.liq.id}/payments`, { method: 'Efectivo', paidAt: '2026-11-20', amount: '100000' }).expect(200)).body;
    const during = await snapshot(ctx);
    // Mientras el cobro está vigente cuenta: el panel y al menos los reportes de cobranza cambian.
    expect(JSON.stringify(during['/dashboard/stats'])).not.toBe(JSON.stringify(before['/dashboard/stats']));
    expect(JSON.stringify(during['/reports/cashFlow'])).not.toBe(JSON.stringify(before['/reports/cashFlow']));
    expect(JSON.stringify(during['/reports/propertyProfitability'])).not.toBe(JSON.stringify(before['/reports/propertyProfitability']));

    await ctx.post(`/liquidaciones/${ctx.liq.id}/payments/${paid.registeredPayment.id}/void`, { reason: 'cheque rechazado' }).expect(200);
    const after = await snapshot(ctx);
    for (const path of Object.keys(before)) expect({ path, body: after[path] }).toEqual({ path, body: before[path] });
  });

  it('CP-2681 — una liquidación cerrada sin cobro no cuenta como cobrada en el panel', async () => {
    const ctx = await setup();
    const stats = async () => (await ctx.get('/dashboard/stats').expect(200)).body;
    const before = await stats();
    // Una liquidación sin saldo (descuentos que la dejan en cero) se cierra sin cobro: figura Pagada pero no se cobró nada.
    await prisma.baseClient.liquidacion.update({ where: { id: ctx.liq.id }, data: { status: 'Pagada', paidAt: null, closedWithoutPaymentAt: new Date() } });
    const closed = await stats();
    expect(JSON.stringify(closed.collections)).not.toContain('"pagada":100000');
    expect(closed.collections?.pagada ?? 0).toBe(0);
    expect(before.collections?.pagada ?? 0).toBe(0);
    for (const point of closed.revenueTrend ?? []) expect(point.collected ?? 0).toBe(0);
  });
});
