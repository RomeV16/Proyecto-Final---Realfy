import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  registerUser,
  createUserDirect,
  loginUser,
} from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import {
  UserRole,
  PersonRole,
  PropertyType,
  ContractType,
  ContractStatus,
  AdjustmentType,
  AdjustmentPeriod,
} from '@realfy/shared';

const PASSWORD = 'Password123!';

/**
 * Liquidaciones y cobros coherentes (DEF-250 a DEF-268): una liquidación solo se salda con
 * cobros, no se anula con cobros vigentes, un cobro se anula sin borrar nada (caja, cuenta del
 * locador y recibo revertidos en la misma transacción), un reintento del mismo cobro no lo
 * duplica, las acciones en lote informan lo que falló, los saldos vienen calculados por la API,
 * la deuda no suma monedas y el extracto de cobros se filtra por mes en el servidor. Contratos
 * de 100000 con dos locadores al 50 % y la comisión de la inmobiliaria (7 %).
 */
describe('Liquidaciones y cobros coherentes (e2e)', () => {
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
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const get = (token: string, path: string) => http().get(`/api${path}`).set(auth(token));
  const post = (token: string, path: string, body: object = {}) => http().post(`/api${path}`).set(auth(token)).send(body);
  const patch = (token: string, path: string, body: object = {}) => http().patch(`/api${path}`).set(auth(token)).send(body);

  async function agency(tag: string) {
    const admin = await registerUser(app, {
      email: `admin@${tag}.test`,
      password: PASSWORD,
      firstName: 'Admin',
      lastName: 'Prueba',
    });
    const tokens = { [UserRole.Admin]: admin.accessToken } as Record<UserRole, string>;
    for (const role of [UserRole.Gerente, UserRole.Liquidaciones, UserRole.Lectura, UserRole.Ventas]) {
      const email = `${role.toLowerCase()}@${tag}.test`;
      await createUserDirect(prisma, admin.user.tenantId, { email, password: PASSWORD, role });
      tokens[role] = (await loginUser(app, email, PASSWORD)).accessToken;
    }
    return { tenantId: admin.user.tenantId as string, tokens, token: tokens[UserRole.Admin] };
  }

  async function contractWithLessors(token: string, opts: { currency?: string; rent?: string; title?: string } = {}) {
    const a = (await post(token, '/persons', { firstName: 'Ana', lastName: 'Locadora' }).expect(201)).body.id;
    const b = (await post(token, '/persons', { firstName: 'Beto', lastName: 'Locador' }).expect(201)).body.id;
    const tenantPerson = (await post(token, '/persons', { firstName: 'Ines', lastName: 'Inquilina' }).expect(201)).body.id;
    await post(token, `/persons/${tenantPerson}/roles`, { role: PersonRole.Inquilino }).expect(201);
    const property = await post(token, '/properties', { title: opts.title ?? 'Unidad sintética', type: PropertyType.Departamento }).expect(201);
    const contract = (
      await post(token, '/contracts', {
        propertyId: property.body.id,
        contractType: ContractType.Alquiler,
        status: ContractStatus.Activo,
        startDate: '2026-01-01T00:00:00.000Z',
        endDate: '2028-12-31T00:00:00.000Z',
        rentAmount: opts.rent ?? '100000.00',
        rentCurrency: opts.currency ?? 'ARS',
        adjustmentType: AdjustmentType.IPC,
        adjustmentPeriod: AdjustmentPeriod.Anual,
        guarantees: [],
        persons: [
          { personId: a, role: PersonRole.Propietario },
          { personId: b, role: PersonRole.Propietario },
          { personId: tenantPerson, role: PersonRole.Inquilino },
        ],
      }).expect(201)
    ).body;
    return { contract, a, b, tenantPerson };
  }

  async function liquidacionOf(token: string, contractId: string, month: number) {
    const list = (await get(token, `/liquidaciones?contractId=${contractId}&limit=100`).expect(200)).body.items as any[];
    return list.find((l) => new Date(l.period).getUTCMonth() + 1 === month);
  }

  /** Genera el mes y deja la liquidación del contrato Enviada. */
  async function sent(token: string, contractId: string, month: number) {
    await post(token, '/liquidaciones/generate', { month, year: 2026 }).expect(201);
    const liq = await liquidacionOf(token, contractId, month);
    for (const status of ['Revision', 'Aprobada', 'Enviada']) {
      await post(token, `/liquidaciones/${liq.id}/transition`, { status }).expect(200);
    }
    return (await get(token, `/liquidaciones/${liq.id}`).expect(200)).body;
  }

  const pay = (token: string, liqId: string, body: Record<string, unknown>) =>
    post(token, `/liquidaciones/${liqId}/payments`, { method: 'Efectivo', paidAt: '2026-01-08T12:00:00.000Z', ...body });

  const voidPayment = (token: string, liqId: string, paymentId: string, reason = 'cheque rechazado por el banco') =>
    post(token, `/liquidaciones/${liqId}/payments/${paymentId}/void`, { reason });

  it('CP-1800 — una liquidación no pasa a Pagada por la transición genérica: 409 y queda como estaba', async () => {
    const { token, tokens } = await agency('d01');
    const { contract } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);

    for (const who of [token, tokens[UserRole.Liquidaciones]]) {
      const res = await post(who, `/liquidaciones/${jan.id}/transition`, { status: 'Pagada' }).expect(409);
      expect(res.body.error).toBe('LIQUIDACION_PAID_ONLY_BY_PAYMENTS');
    }
    // También desde Vencida.
    await post(token, `/liquidaciones/${jan.id}/transition`, { status: 'Vencida' }).expect(200);
    expect((await post(token, `/liquidaciones/${jan.id}/transition`, { status: 'Pagada' }).expect(409)).body.error).toBe(
      'LIQUIDACION_PAID_ONLY_BY_PAYMENTS',
    );
    const detail = (await get(token, `/liquidaciones/${jan.id}`).expect(200)).body;
    expect(detail).toMatchObject({ status: 'Vencida', paidAt: null, balance: '100000.00', paidAmount: '0.00' });

    // El cobro que cubre el total es lo único que la salda.
    const paid = (await pay(token, jan.id, { amount: '100000' }).expect(200)).body;
    expect(paid).toMatchObject({ status: 'Pagada', balance: '0.00', paidAmount: '100000.00' });
    expect(paid.paidAt).not.toBeNull();
  });

  it('CP-1801 — con cobros vigentes no se anula (transición ni baja): 409 con los cobros que lo impiden y nada cambia', async () => {
    const { token } = await agency('d02');
    const { contract } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const payment = (await pay(token, jan.id, { amount: '40000' }).expect(200)).body.registeredPayment;

    const viaTransition = await post(token, `/liquidaciones/${jan.id}/transition`, { status: 'Anulada' }).expect(409);
    expect(viaTransition.body.error).toBe('LIQUIDACION_HAS_ACTIVE_PAYMENTS');
    expect(viaTransition.body.payments).toEqual([
      expect.objectContaining({ id: payment.id, amount: '40000.00', currency: 'ARS', receipt: expect.objectContaining({ label: '00000001' }) }),
    ]);
    const viaDelete = await http().delete(`/api/liquidaciones/${jan.id}`).set(auth(token)).expect(409);
    expect(viaDelete.body.error).toBe('LIQUIDACION_HAS_ACTIVE_PAYMENTS');

    const detail = (await get(token, `/liquidaciones/${jan.id}`).expect(200)).body;
    expect(detail.status).toBe('Enviada');
    expect(await prisma.baseClient.auditLog.count({ where: { entity: 'Liquidacion', entityId: jan.id, changes: { path: ['operation'], equals: 'liquidacion.annul' } } })).toBe(0);
  });

  it('CP-1802 — anular un cobro: queda visible, la caja recibe el contramovimiento, la cuenta del locador y el recibo se revierten y la liquidación vuelve a Enviada', async () => {
    const { token } = await agency('anul');
    const { contract, a, b } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const paid = (await pay(token, jan.id, { amount: '100000' }).expect(200)).body;
    expect(paid.status).toBe('Pagada');
    const payment = paid.registeredPayment;

    const after = (await voidPayment(token, jan.id, payment.id).expect(200)).body;
    // El estado sale de los cobros vigentes; vence el 10 de enero de 2026, así que ya está vencida.
    expect(after).toMatchObject({ status: 'Vencida', paidAt: null, balance: '100000.00', paidAmount: '0.00' });
    const voided = after.payments.find((p: any) => p.id === payment.id);
    expect(voided).toMatchObject({ voidReason: 'cheque rechazado por el banco' });
    expect(voided.voidedAt).toBeTruthy();

    // Caja: el ingreso sigue y tiene su contramovimiento; el saldo vuelve a cero.
    const movements = (await get(token, '/cash-movements').expect(200)).body.items as any[];
    expect(movements.map((m) => [m.direction, m.amount, m.sourceType]).sort()).toEqual(
      [
        ['In', '100000', 'Payment'],
        ['Out', '100000', 'PaymentVoid'],
      ].sort(),
    );
    const accounts = (await get(token, '/financial-accounts').expect(200)).body;
    expect(accounts.items[0]).toMatchObject({ name: 'Caja ARS', balance: '0.00' });

    // Cuenta corriente: cada asiento tiene su contraasiento y el saldo de cada locador vuelve a cero.
    const entries = await prisma.baseClient.ownerLedgerEntry.findMany({ where: { personId: { in: [a, b] } } });
    expect(entries.filter((e) => e.sourceType === 'Payment').length).toBeGreaterThan(0);
    expect(entries.filter((e) => e.sourceType === 'PaymentVoid')).toHaveLength(entries.filter((e) => e.sourceType === 'Payment').length);
    for (const person of [a, b]) {
      const total = entries.filter((e) => e.personId === person).reduce((acc, e) => acc + Number(e.amount), 0);
      expect(total.toFixed(2)).toBe('0.00');
    }

    // Recibo anulado (el número no se reasigna) y una fila de auditoría con lo revertido.
    const receipt = await prisma.baseClient.receipt.findFirst({ where: { id: payment.receipt.id } });
    expect(receipt?.voidedAt).toBeTruthy();
    const audit = await prisma.baseClient.auditLog.findFirst({ where: { entity: 'Payment', entityId: payment.id, action: 'UPDATE' } });
    expect(audit?.changes).toMatchObject({ operation: 'payment.void', reason: 'cheque rechazado por el banco', liquidacionStatus: { from: 'Pagada', to: 'Vencida' } });

    // Nada se borró: el cobro sigue en la base, y la deuda vuelve a contarlo como impago.
    expect(await prisma.baseClient.payment.count({ where: { liquidacionId: jan.id } })).toBe(1);
    const debt = (await get(token, '/payments/debt').expect(200)).body;
    expect(debt.byCurrency).toEqual([{ currency: 'ARS', vencida: { count: 1, monto: '100000.00' }, pendiente: { count: 0, monto: '0.00' } }]);

    // Sin cobros vigentes, la liquidación ya se puede anular; y se puede volver a cobrar si no se anula.
    await post(token, `/liquidaciones/${jan.id}/transition`, { status: 'Anulada' }).expect(200);
  });

  it('CP-1803 — anular un cobro: mismos roles que registrarlo, motivo obligatorio, una sola vez y sin cobros de otra liquidación', async () => {
    const { token, tokens } = await agency('anul-roles');
    const { contract } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const feb = await sent(token, contract.id, 2);
    const payment = (await pay(token, jan.id, { amount: '30000' }).expect(200)).body.registeredPayment;

    await voidPayment(tokens[UserRole.Lectura], jan.id, payment.id).expect(403);
    await voidPayment(tokens[UserRole.Ventas], jan.id, payment.id).expect(403);
    expect((await post(token, `/liquidaciones/${jan.id}/payments/${payment.id}/void`, {}).expect(400)).body.error).toBe('VALIDATION_ERROR');
    expect((await voidPayment(token, feb.id, payment.id).expect(404)).body.error).toBe('PAYMENT_NOT_FOUND');
    await voidPayment(tokens[UserRole.Liquidaciones], jan.id, payment.id).expect(200);
    expect((await voidPayment(token, jan.id, payment.id).expect(409)).body.error).toBe('PAYMENT_ALREADY_VOIDED');

    // El saldo vuelve a ser el total y se puede cobrar de nuevo, con un recibo nuevo.
    const again = (await pay(token, jan.id, { amount: '100000' }).expect(200)).body;
    expect(again.status).toBe('Pagada');
    expect(again.registeredPayment.receipt.number).toBe(2);
  });

  it('CP-1804 — un reintento del mismo cobro (misma clave) devuelve el ya registrado: un cobro, un recibo, un movimiento', async () => {
    const { token } = await agency('idem');
    const { contract } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const key = '6f9619ff-8b86-4d01-b42d-00cf4fc964ff';

    const first = (await pay(token, jan.id, { amount: '40000', clientRequestId: key }).expect(200)).body;
    const replay = (await pay(token, jan.id, { amount: '40000', clientRequestId: key }).expect(200)).body;
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.registeredPayment.id).toBe(first.registeredPayment.id);

    // Dos envíos simultáneos con otra clave: uno solo entra.
    const other = '7f9619ff-8b86-4d01-b42d-00cf4fc964aa';
    const both = await Promise.all([
      pay(token, jan.id, { amount: '10000', clientRequestId: other }),
      pay(token, jan.id, { amount: '10000', clientRequestId: other }),
    ]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(both[0].body.registeredPayment.id).toBe(both[1].body.registeredPayment.id);

    expect(await prisma.baseClient.payment.count({ where: { liquidacionId: jan.id } })).toBe(2);
    expect(await prisma.baseClient.receipt.count()).toBe(2);
    expect(await prisma.baseClient.cashMovement.count({ where: { sourceType: 'Payment' } })).toBe(2);
    const detail = (await get(token, `/liquidaciones/${jan.id}`).expect(200)).body;
    expect(detail).toMatchObject({ paidAmount: '50000.00', balance: '50000.00' });

    // La clave no se reutiliza en otra liquidación.
    const feb = await sent(token, contract.id, 2);
    expect((await pay(token, feb.id, { amount: '1000', clientRequestId: key }).expect(409)).body.error).toBe('PAYMENT_REQUEST_REUSED');
  });

  it('CP-1805 — acciones en lote: aprobar pasa los borradores por revisión; enviar solo toma aprobadas e informa cada falla con su motivo', async () => {
    const { token } = await agency('lote');
    const one = await contractWithLessors(token, { title: 'Unidad uno' });
    const two = await contractWithLessors(token, { title: 'Unidad dos' });
    await post(token, '/liquidaciones/generate', { month: 3, year: 2026 }).expect(201);
    const l1 = await liquidacionOf(token, one.contract.id, 3);
    const l2 = await liquidacionOf(token, two.contract.id, 3);
    await post(token, `/liquidaciones/${l2.id}/transition`, { status: 'Revision' }).expect(200);

    const approved = (await post(token, '/liquidaciones/bulk-approve', { ids: [l1.id, l2.id] }).expect(201)).body;
    expect(approved).toMatchObject({ processed: 2, failed: 0, total: 2, failures: [] });
    for (const id of [l1.id, l2.id]) {
      expect((await get(token, `/liquidaciones/${id}`).expect(200)).body.status).toBe('Aprobada');
    }

    // Una ya enviada y otra aprobada: se envía la aprobada y la otra vuelve con su motivo.
    await post(token, `/liquidaciones/${l1.id}/transition`, { status: 'Enviada' }).expect(200);
    const sentBulk = (await post(token, '/liquidaciones/bulk-send', { ids: [l1.id, l2.id] }).expect(201)).body;
    expect(sentBulk).toMatchObject({ processed: 1, failed: 1, total: 2 });
    expect(sentBulk.failures).toEqual([{ id: l1.id, error: 'BULK_INVALID_STATUS', message: expect.any(String) }]);
    expect((await get(token, `/liquidaciones/${l2.id}`).expect(200)).body.status).toBe('Enviada');

    // Aprobar en lote algo que no es borrador ni revisión también falla con motivo, sin cortar las demás.
    const again = (await post(token, '/liquidaciones/bulk-approve', { ids: [l2.id] }).expect(201)).body;
    expect(again.failures).toEqual([{ id: l2.id, error: 'BULK_INVALID_STATUS', message: expect.any(String) }]);
  });

  it('CP-1806 — el saldo y lo cobrado vienen de la API con 2 decimales exactos; el libro trae los totales del mes y moneda', async () => {
    const { token } = await agency('saldo');
    const { contract } = await contractWithLessors(token, { rent: '250000.30' });
    const usd = await contractWithLessors(token, { rent: '800.00', currency: 'USD', title: 'Unidad en dólares' });
    const jan = await sent(token, contract.id, 1);
    await pay(token, jan.id, { amount: '100000.10' }).expect(200);

    const detail = (await get(token, `/liquidaciones/${jan.id}`).expect(200)).body;
    expect(detail).toMatchObject({ total: '250000.3', paidAmount: '100000.10', balance: '150000.20' });
    // El saldo propuesto es el que acepta la API.
    const rest = (await pay(token, jan.id, { amount: detail.balance }).expect(200)).body;
    expect(rest).toMatchObject({ status: 'Pagada', balance: '0.00' });

    // El libro: lo cobrado incluye los parciales y los totales son por mes y moneda, sobre todo el filtro.
    const febArs = await sent(token, contract.id, 2);
    await pay(token, febArs.id, { amount: '50000' }).expect(200);
    await post(token, '/liquidaciones/generate', { month: 2, year: 2026 }).expect(201);
    const list = (await get(token, '/liquidaciones?month=2&year=2026&limit=1').expect(200)).body;
    expect(list.items).toHaveLength(1);
    expect(list.summary).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ period: '2026-02', currency: 'ARS', issued: '250000.30', collected: '50000.00' }),
        expect.objectContaining({ period: '2026-02', currency: 'USD', issued: '800.00', collected: '0.00', pending: '800.00' }),
      ]),
    );
    const row = (await get(token, `/liquidaciones?contractId=${usd.contract.id}`).expect(200)).body.items[0];
    expect(row).toMatchObject({ paidAmount: '0.00', balance: '800.00', tenantName: 'Ines Inquilina' });
  });

  it('CP-1807 — la deuda y la morosidad no suman monedas: una fila y un total por moneda', async () => {
    const { token } = await agency('monedas');
    const ars = await contractWithLessors(token, { title: 'Unidad en pesos' });
    const usd = await contractWithLessors(token, { rent: '800.00', currency: 'USD', title: 'Unidad en dólares' });
    await sent(token, ars.contract.id, 1);
    await sent(token, usd.contract.id, 1);

    const debt = (await get(token, '/payments/debt').expect(200)).body;
    expect(debt.byCurrency).toEqual([
      { currency: 'ARS', vencida: { count: 1, monto: '100000.00' }, pendiente: { count: 0, monto: '0.00' } },
      { currency: 'USD', vencida: { count: 1, monto: '800.00' }, pendiente: { count: 0, monto: '0.00' } },
    ]);

    const delinquent = (await get(token, '/penalties/delinquent-tenants').expect(200)).body as any[];
    expect(delinquent.map((d) => [d.currency, d.totalDebt]).sort()).toEqual([
      ['ARS', '100000.00'],
      ['USD', '800.00'],
    ]);
  });

  it('CP-1808 — el extracto de cobros se pide por mes y se pagina en el servidor, con los totales del mes; los anulados se listan y no suman', async () => {
    const { token } = await agency('extracto');
    const { contract } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const feb = await sent(token, contract.id, 2);
    await pay(token, jan.id, { amount: '30000', paidAt: '2026-01-05T12:00:00.000Z' }).expect(200);
    const bad = (await pay(token, jan.id, { amount: '20000', paidAt: '2026-01-06T12:00:00.000Z', method: 'Transferencia' }).expect(200)).body.registeredPayment;
    await pay(token, feb.id, { amount: '10000', paidAt: '2026-02-03T12:00:00.000Z' }).expect(200);
    await voidPayment(token, jan.id, bad.id).expect(200);

    const page1 = (await get(token, '/payments?month=2026-01&includeVoided=true&limit=1&page=1').expect(200)).body;
    expect(page1).toMatchObject({ month: '2026-01', total: 2, totalPages: 2, page: 1 });
    // Sin pedirlo, el extracto lista solo los vigentes (DEF-279).
    expect((await get(token, '/payments?month=2026-01').expect(200)).body.total).toBe(1);
    expect(page1.items).toHaveLength(1);
    expect(page1.totals).toEqual([{ currency: 'ARS', count: 1, amount: '30000.00' }]);
    expect(page1.byMethod).toEqual([{ currency: 'ARS', method: 'Efectivo', count: 1, amount: '30000.00' }]);
    // Del más reciente al más viejo: el anulado (día 6) se lista primero, marcado, y no suma.
    expect(page1.items[0]).toMatchObject({ id: bad.id, property: 'Unidad sintética', tenantName: 'Ines Inquilina' });
    expect(page1.items[0].voidedAt).toBeTruthy();
    const page2 = (await get(token, '/payments?month=2026-01&includeVoided=true&limit=1&page=2').expect(200)).body;
    expect(page2.items[0]).toMatchObject({ amount: '30000', voidedAt: null });

    const febList = (await get(token, '/payments?month=2026-02').expect(200)).body;
    expect(febList.totals).toEqual([{ currency: 'ARS', count: 1, amount: '10000.00' }]);
    await get(token, '/payments?month=2026-13').expect(400);
  });

  it('CP-1809 — un renglón se edita o quita solo desde su liquidación; los totales se recalculan en la misma transacción', async () => {
    const { token } = await agency('renglon');
    const one = await contractWithLessors(token, { title: 'Unidad uno' });
    const two = await contractWithLessors(token, { title: 'Unidad dos' });
    await post(token, '/liquidaciones/generate', { month: 4, year: 2026 }).expect(201);
    const l1 = await liquidacionOf(token, one.contract.id, 4);
    const l2 = await liquidacionOf(token, two.contract.id, 4);
    const added = (await post(token, `/liquidaciones/${l1.id}/line-items`, { type: 'Extra', description: 'Llave', amount: '1500.50' }).expect(201)).body;
    expect(added.total).toBe('101500.5');
    const line = added.lineItems.find((li: any) => li.description === 'Llave');

    expect((await patch(token, `/liquidaciones/${l2.id}/line-items/${line.id}`, { amount: '1' }).expect(404)).body.error).toBe('LINE_ITEM_NOT_FOUND');
    expect((await http().delete(`/api/liquidaciones/${l2.id}/line-items/${line.id}`).set(auth(token)).expect(404)).body.error).toBe('LINE_ITEM_NOT_FOUND');

    const edited = (await patch(token, `/liquidaciones/${l1.id}/line-items/${line.id}`, { amount: '500' }).expect(200)).body;
    expect(edited.total).toBe('100500');
    const removed = (await http().delete(`/api/liquidaciones/${l1.id}/line-items/${line.id}`).set(auth(token)).expect(200)).body;
    expect(removed.total).toBe('100000');
  });

  it('CP-1810 — el centro de carga filtra por clase en el servidor, no sobre la página', async () => {
    const { token } = await agency('cargos');
    const { contract } = await contractWithLessors(token);
    const charge = (kind: string, description: string) =>
      post(token, '/charges', {
        contractId: contract.id,
        chargedTo: 'Inquilino',
        kind,
        description,
        amount: '1000',
        currency: 'ARS',
        beneficiary: 'Locador',
        incurredAt: '2026-01-05',
      }).expect(201);
    await charge('Reparacion', 'Canilla');
    await charge('Reparacion', 'Termotanque');
    await charge('Otro', 'Copia de llave');

    const page = (await get(token, '/charges?kind=Otro&limit=1').expect(200)).body;
    expect(page.total).toBe(1);
    expect(page.items.map((c: any) => c.description)).toEqual(['Copia de llave']);
  });
});
