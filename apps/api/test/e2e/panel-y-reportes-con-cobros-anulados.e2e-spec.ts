import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { DashboardCacheService } from '../../src/modules/dashboard/dashboard-cache.service';
import { AdjustmentPeriod, AdjustmentType, ContractStatus, ContractType, PersonRole, PropertyType, todayIsoInAR } from '@realfy/shared';

/**
 * CP-2680 a CP-2682: ningún número del panel ni de los reportes cuenta un cobro anulado ni una liquidación cerrada
 * sin cobro como cobrada. Todas las fechas salen de la de hoy (Buenos Aires): ninguna prueba vence con el calendario.
 *
 * - CP-2680: en CADA endpoint que suma cobros se toma el resultado, se registra un cobro (el resultado cambia), se
 *   anula y se comprueba que el resultado vuelve exactamente al anterior.
 * - CP-2681: una liquidación cerrada sin cobro (por el camino real) no suma como cobrada.
 * - CP-2682: con el cobro y su anulación en períodos distintos, cada reporte muestra lo suyo según el rango pedido.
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

  // ─── Fechas relativas a hoy ───
  const TODAY = todayIsoInAR();
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  const monthStart = (offset: number) => {
    const [y, m] = TODAY.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1 + offset, 1));
  };
  const monthEnd = (offset: number) => new Date(Date.UTC(monthStart(offset).getUTCFullYear(), monthStart(offset).getUTCMonth() + 1, 0));
  const shift = (days: number) => new Date(`${TODAY}T00:00:00.000Z`).getTime() + days * 24 * 60 * 60 * 1000;
  const FROM = ymd(monthStart(-1));
  const TO = ymd(monthEnd(0));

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
        // Tres meses atrás: el mes anterior y el actual tienen su liquidación y no hay ajuste por aplicar.
        startDate: ymd(monthStart(-3)),
        endDate: ymd(monthEnd(33)),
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
    return { admin, token, post, get, owner, contract, tenantId: admin.user.tenantId as string };
  }
  type Ctx = Awaited<ReturnType<typeof setup>>;

  /** Genera el mes (0 = actual, -1 = anterior) y lo lleva a Enviada con el vencimiento que se pide. */
  async function sentMonth(ctx: Ctx, offset: number, dueDate: number, status: 'Enviada' | 'Vencida') {
    const start = monthStart(offset);
    await ctx.post('/liquidaciones/generate', { month: start.getUTCMonth() + 1, year: start.getUTCFullYear() }).expect(201);
    const list = (await ctx.get(`/liquidaciones?contractId=${ctx.contract.id}&limit=50`).expect(200)).body.items as any[];
    const liq = list.find((l) => l.period.startsWith(ymd(start).slice(0, 7)));
    for (const next of ['Revision', 'Aprobada', 'Enviada']) await ctx.post(`/liquidaciones/${liq.id}/transition`, { status: next }).expect(200);
    // El vencimiento (y, vencida, el estado que le corresponde) como los dejaría el paso del tiempo.
    await prisma.baseClient.liquidacion.update({ where: { id: liq.id }, data: { dueDate: new Date(dueDate), status } });
    return liq.id as string;
  }

  /** Todo lo que el panel y los reportes dicen del cobro, en una sola foto comparable (sin la hora de armado). */
  async function snapshot(ctx: Ctx) {
    // La caché del panel se vacía: cada foto se arma con lo que hay en la base.
    app.get(DashboardCacheService).bust(ctx.tenantId);
    const range = `from=${FROM}&to=${TO}`;
    const paths = [
      '/dashboard/stats',
      '/dashboard/profitability',
      '/dashboard/cash-flow',
      '/dashboard/delinquency-rate',
      `/reports/ownerStatement?ownerId=${ctx.owner}&${range}`,
      `/reports/propertyProfitability?${range}`,
      `/reports/cashFlow?${range}`,
      `/reports/commissionSummary?${range}`,
      `/reports/morosidad?${range}`,
    ];
    const out: Record<string, string> = {};
    for (const path of paths) {
      const body = (await ctx.get(path).expect(200)).body;
      if (body && typeof body === 'object') delete body.generatedAt;
      out[path] = JSON.stringify(body);
    }
    return out;
  }
  const changed = (a: Record<string, string>, b: Record<string, string>) => Object.keys(a).filter((k) => a[k] !== b[k]);

  it('CP-2680 — registrar un cobro y anularlo deja CADA número del panel y de los reportes que suman cobros como estaba; con el cobro vigente, cada uno cambia', async () => {
    const ctx = await setup();
    // Con comisión configurada el estado de cuenta y el resumen de comisiones tienen renglones.
    await ctx.post(`/contracts/${ctx.contract.id}/commission`, { type: 'FixedPercent', percentage: '7' }).expect(201);
    const current = await sentMonth(ctx, 0, shift(20), 'Enviada');
    const overdue = await sentMonth(ctx, -1, shift(-5), 'Vencida');
    const before = await snapshot(ctx);

    // Cobro completo del mes actual: cambian los números de cobranza, rentabilidad y flujo de caja.
    const paid = (await ctx.post(`/liquidaciones/${current}/payments`, { method: 'Efectivo', paidAt: TODAY, amount: '100000' }).expect(200)).body.registeredPayment;
    const withFull = await snapshot(ctx);
    await ctx.post(`/liquidaciones/${current}/payments/${paid.id}/void`, { reason: 'cheque rechazado' }).expect(200);
    const afterFull = await snapshot(ctx);
    expect(afterFull).toEqual(before);

    // Cobro parcial de la deuda vencida: cambian la morosidad y la tasa de morosidad.
    const partial = (await ctx.post(`/liquidaciones/${overdue}/payments`, { method: 'Efectivo', paidAt: TODAY, amount: '40000' }).expect(200)).body.registeredPayment;
    const withPartial = await snapshot(ctx);
    await ctx.post(`/liquidaciones/${overdue}/payments/${partial.id}/void`, { reason: 'cheque rechazado' }).expect(200);
    const afterPartial = await snapshot(ctx);
    expect(afterPartial).toEqual(before);

    // Cada endpoint se movió con algún cobro vigente: ninguno quedó sin comprobar.
    const moved = new Set([...changed(before, withFull), ...changed(before, withPartial)]);
    expect([...moved].sort()).toEqual(Object.keys(before).sort());
  });

  it('CP-2681 — una liquidación cerrada sin cobro (por el camino real) no suma como cobrada en el panel', async () => {
    const ctx = await setup();
    const start = monthStart(0);
    await ctx.post('/liquidaciones/generate', { month: start.getUTCMonth() + 1, year: start.getUTCFullYear() }).expect(201);
    const liq = ((await ctx.get(`/liquidaciones?contractId=${ctx.contract.id}&limit=50`).expect(200)).body.items as any[]).find((l) => l.period.startsWith(ymd(start).slice(0, 7)));
    await ctx.post(`/liquidaciones/${liq.id}/line-items`, { type: 'Descuento', description: 'Bonificación total', amount: '100000' }).expect(201);
    await ctx.post(`/liquidaciones/${liq.id}/transition`, { status: 'Revision' }).expect(200);
    // Una bonificación cargada a mano no coincide con el contrato: se confirma con su motivo antes de aprobar.
    const { fingerprint } = (await ctx.get(`/liquidaciones/${liq.id}`).expect(200)).body.rentCheck;
    await ctx.post(`/liquidaciones/${liq.id}/rent-lines/confirm`, { reason: 'Bonificación total acordada', fingerprint }).expect(200);
    for (const next of ['Aprobada', 'Enviada']) await ctx.post(`/liquidaciones/${liq.id}/transition`, { status: next }).expect(200);
    const before = (await snapshot(ctx))['/dashboard/stats'];
    await ctx.post(`/liquidaciones/${liq.id}/close-without-payment`).expect(200);
    const closed = (await ctx.get(`/liquidaciones/${liq.id}`).expect(200)).body;
    expect(closed).toMatchObject({ status: 'Pagada', paidAt: null });
    expect(closed.closedWithoutPaymentAt).toBeTruthy();

    const stats = JSON.parse((await snapshot(ctx))['/dashboard/stats']);
    // Figura Pagada pero no se cobró nada: lo cobrado del ciclo y de cada mes sigue en cero.
    expect(stats.collections?.pagada ?? 0).toBe(0);
    for (const point of stats.revenueTrend ?? []) expect(point.collected ?? 0).toBe(0);
    expect(JSON.parse(before).collections?.pagada ?? 0).toBe(0);
  });

  it('CP-2682 — un cobro de un período ya emitido anulado en el siguiente: cada reporte muestra lo suyo en cada rango (el cobro en su mes, la reversión en el de la anulación)', async () => {
    const ctx = await setup();
    await ctx.post(`/contracts/${ctx.contract.id}/commission`, { type: 'FixedPercent', percentage: '7' }).expect(201);
    // La liquidación del mes anterior se cobra ese mes; el estado de cuenta de ese mes se emite; el cobro se anula hoy.
    const previous = await sentMonth(ctx, -1, shift(-5), 'Vencida');
    const paidOn = ymd(new Date(monthStart(-1).getTime() + 10 * 24 * 60 * 60 * 1000));
    const paid = (await ctx.post(`/liquidaciones/${previous}/payments`, { method: 'Efectivo', paidAt: paidOn, amount: '100000' }).expect(200)).body.registeredPayment;
    const originalMonth = ymd(monthStart(-1)).slice(0, 7);
    await ctx.post(`/owner-statements/generate?period=${originalMonth}`).expect(200);
    const statement = (await ctx.get(`/owner-statements?personId=${ctx.owner}`).expect(200)).body.items[0];
    await ctx.post(`/owner-statements/${statement.id}/issue`).expect(200);
    await ctx.post(`/liquidaciones/${previous}/payments/${paid.id}/void`, { reason: 'cheque rechazado' }).expect(200);

    // Con el estado emitido, la anulación no toca el período cerrado: deja su contraasiento en el período de hoy.
    const entries = await prisma.baseClient.ownerLedgerEntry.findMany({ where: { tenantId: ctx.tenantId, personId: ctx.owner } });
    const rent = entries.find((e) => e.type === 'Alquiler' && e.sourceType !== 'PaymentVoid');
    const reversal = entries.find((e) => e.sourceType === 'PaymentVoid' && e.sourceId === rent?.id);
    expect(rent && reversal).toBeTruthy();
    const originalPeriod = ymd(rent!.period).slice(0, 7);
    const reversalPeriod = ymd(reversal!.period).slice(0, 7);
    expect(originalPeriod).toBe(originalMonth);
    expect(reversalPeriod).not.toBe(originalPeriod);

    const rows = async (from: string, to: string) =>
      ((await ctx.get(`/reports/ownerStatement?ownerId=${ctx.owner}&from=${from}&to=${to}`).expect(200)).body.rows as any[]).map((r) => ({
        periodo: r.periodo,
        cobrado: Number(r.cobrado),
        deducciones: Number(r.deducciones),
      }));
    // Solo el mes del cobro: el cobro cuenta (el estado emitido lo mostró así).
    const inOriginal = await rows(`${originalPeriod}-01`, ymd(monthEnd(-1)));
    expect(inOriginal).toHaveLength(1);
    expect(inOriginal[0]).toMatchObject({ cobrado: 100000, deducciones: 0 });
    // Solo el mes de la anulación: la reversión, como deducción.
    const inReversal = await rows(`${reversalPeriod}-01`, ymd(monthEnd(0)));
    expect(inReversal).toHaveLength(1);
    expect(inReversal[0]).toMatchObject({ cobrado: 0, deducciones: 100000 });
    // Los dos meses: cada uno con lo suyo, nada descartado.
    const both = await rows(FROM, TO);
    expect(both).toHaveLength(2);
    expect(both.reduce((sum, r) => sum + r.cobrado - r.deducciones, 0)).toBe(0);
    // El panel no cuenta ese cobro como cobrado.
    app.get(DashboardCacheService).bust(ctx.tenantId);
    const stats = (await ctx.get('/dashboard/stats').expect(200)).body;
    expect(stats.collections?.pagada ?? 0).toBe(0);
  });

  it('CP-2698 — la comisión de un cobro de un período ya emitido anulado en el siguiente: el resumen de comisiones muestra cada mes lo suyo y la suma de los dos meses por separado es la del rango conjunto', async () => {
    const ctx = await setup();
    await ctx.post(`/contracts/${ctx.contract.id}/commission`, { type: 'FixedPercent', percentage: '7' }).expect(201);
    const previous = await sentMonth(ctx, -1, shift(-5), 'Vencida');
    const paidOn = ymd(new Date(monthStart(-1).getTime() + 10 * 24 * 60 * 60 * 1000));
    const paid = (await ctx.post(`/liquidaciones/${previous}/payments`, { method: 'Efectivo', paidAt: paidOn, amount: '100000' }).expect(200)).body.registeredPayment;
    const originalMonth = ymd(monthStart(-1)).slice(0, 7);
    await ctx.post(`/owner-statements/generate?period=${originalMonth}`).expect(200);
    const statement = (await ctx.get(`/owner-statements?personId=${ctx.owner}`).expect(200)).body.items[0];
    await ctx.post(`/owner-statements/${statement.id}/issue`).expect(200);
    await ctx.post(`/liquidaciones/${previous}/payments/${paid.id}/void`, { reason: 'cheque rechazado' }).expect(200);

    const commission = await prisma.baseClient.ownerLedgerEntry.findFirstOrThrow({ where: { tenantId: ctx.tenantId, personId: ctx.owner, type: 'Comision', sourceType: { not: 'PaymentVoid' } } });
    const reversal = await prisma.baseClient.ownerLedgerEntry.findFirstOrThrow({ where: { tenantId: ctx.tenantId, type: 'Comision', sourceType: 'PaymentVoid', sourceId: commission.id } });
    const originalPeriod = ymd(commission.period).slice(0, 7);
    const reversalPeriod = ymd(reversal.period).slice(0, 7);
    expect(originalPeriod).toBe(originalMonth);
    expect(reversalPeriod).not.toBe(originalPeriod);

    const rows = async (from: string, to: string) =>
      ((await ctx.get(`/reports/commissionSummary?from=${from}&to=${to}`).expect(200)).body.rows as any[]).map((r) => ({ periodo: r.periodo, total: Number(r.total) }));
    const sum = (list: { total: number }[]) => list.reduce((acc, r) => acc + r.total, 0);
    const inOriginal = await rows(`${originalPeriod}-01`, ymd(monthEnd(-1)));
    const inReversal = await rows(`${reversalPeriod}-01`, ymd(monthEnd(0)));
    const both = await rows(FROM, TO);
    // Cada mes muestra lo suyo: la comisión cobrada en su mes y su reversión en el de la anulación.
    expect(inOriginal).toHaveLength(1);
    expect(inOriginal[0].total).toBe(7000);
    expect(inReversal).toHaveLength(1);
    expect(inReversal[0].total).toBe(-7000);
    // El rango conjunto es la suma de los dos meses (aquí, cero: el cobro anulado no deja comisión).
    expect(both).toHaveLength(2);
    expect(sum(both)).toBe(sum(inOriginal) + sum(inReversal));
    expect(sum(both)).toBe(0);
  });
});
