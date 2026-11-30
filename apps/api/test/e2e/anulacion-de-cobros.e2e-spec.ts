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
import { resetAfipMock } from '../../src/modules/invoices/arca/__mocks__/afip-mock';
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
 * Anulación de cobros en todos sus casos (DEF-273 a DEF-279). En cada uno se toma una foto de la
 * caja (saldo de cada cuenta), de la cuenta corriente de cada locador y del saldo de la
 * liquidación antes del cobro, y se comprueba que después de anularlo quedan exactamente igual
 * (salvo lo que la anulación deja a propósito: el locador debiendo lo que ya se le entregó).
 * Contratos de 100000 con dos locadores al 50 % y la comisión de la inmobiliaria (7 %).
 */
describe('Anulación de cobros (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const previousArcaMock = process.env['ARCA_MOCK'];

  beforeAll(async () => {
    // CP-1888 emite comprobantes: el cliente simulado de ARCA, como en las otras suites de facturación.
    process.env['ARCA_MOCK'] = '1';
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await teardownTestApp();
    if (previousArcaMock === undefined) delete process.env['ARCA_MOCK'];
    else process.env['ARCA_MOCK'] = previousArcaMock;
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    resetAfipMock();
  });

  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const get = (token: string, path: string) => http().get(`/api${path}`).set(auth(token));
  const post = (token: string, path: string, body: object = {}) => http().post(`/api${path}`).set(auth(token)).send(body);
  const put = (token: string, path: string, body: object = {}) => http().put(`/api${path}`).set(auth(token)).send(body);

  async function agency(tag: string) {
    const admin = await registerUser(app, { email: `admin@${tag}.test`, password: PASSWORD, firstName: 'Admin', lastName: 'Prueba' });
    const tokens = { [UserRole.Admin]: admin.accessToken } as Record<UserRole, string>;
    for (const role of [UserRole.Liquidaciones, UserRole.Lectura]) {
      const email = `${role.toLowerCase()}@${tag}.test`;
      await createUserDirect(prisma, admin.user.tenantId, { email, password: PASSWORD, role });
      tokens[role] = (await loginUser(app, email, PASSWORD)).accessToken;
    }
    return { tenantId: admin.user.tenantId as string, tokens, token: tokens[UserRole.Admin] };
  }

  async function contractWithLessors(token: string, opts: { currency?: string; rent?: string } = {}) {
    const a = (await post(token, '/persons', { firstName: 'Ana', lastName: 'Locadora' }).expect(201)).body.id;
    const b = (await post(token, '/persons', { firstName: 'Beto', lastName: 'Locador' }).expect(201)).body.id;
    const tenantPerson = (await post(token, '/persons', { firstName: 'Ines', lastName: 'Inquilina' }).expect(201)).body.id;
    await post(token, `/persons/${tenantPerson}/roles`, { role: PersonRole.Inquilino }).expect(201);
    const property = await post(token, '/properties', { title: 'Unidad sintética', type: PropertyType.Departamento }).expect(201);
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

  async function sent(token: string, contractId: string, month: number) {
    await post(token, '/liquidaciones/generate', { month, year: 2026 }).expect(201);
    const list = (await get(token, `/liquidaciones?contractId=${contractId}&limit=100`).expect(200)).body.items as any[];
    const liq = list.find((l) => new Date(l.period).getUTCMonth() + 1 === month);
    for (const status of ['Revision', 'Aprobada', 'Enviada']) {
      await post(token, `/liquidaciones/${liq.id}/transition`, { status }).expect(200);
    }
    return (await get(token, `/liquidaciones/${liq.id}`).expect(200)).body;
  }

  const pay = (token: string, liqId: string, body: Record<string, unknown>) =>
    post(token, `/liquidaciones/${liqId}/payments`, { method: 'Efectivo', paidAt: '2026-01-08', ...body });
  const voidPayment = (token: string, liqId: string, paymentId: string, extra: Record<string, unknown> = {}) =>
    post(token, `/liquidaciones/${liqId}/payments/${paymentId}/void`, { reason: 'cheque rechazado', ...extra });
  /** Una bonificación cargada a mano no es la del contrato: Admin o Gerente confirma esos importes con un motivo antes de aprobar. */
  async function confirmRent(token: string, liqId: string) {
    const { fingerprint } = (await get(token, `/liquidaciones/${liqId}`).expect(200)).body.rentCheck;
    await post(token, `/liquidaciones/${liqId}/rent-lines/confirm`, { reason: 'Bonificación pactada con el locador', fingerprint }).expect(200);
  }

  /** Caja, cuenta corriente de cada locador y saldo de la liquidación, para comparar. */
  async function snapshot(tenantId: string, liqId: string) {
    const movements = await prisma.baseClient.cashMovement.findMany({ where: { tenantId } });
    const accounts: Record<string, string> = {};
    for (const m of movements) {
      const sign = m.direction === 'In' ? 1 : -1;
      accounts[m.accountId] = (Number(accounts[m.accountId] ?? 0) + sign * Number(m.amount)).toFixed(2);
    }
    for (const k of Object.keys(accounts)) if (accounts[k] === '0.00') delete accounts[k];
    const entries = await prisma.baseClient.ownerLedgerEntry.findMany({ where: { tenantId } });
    const ledger: Record<string, string> = {};
    for (const e of entries) {
      const key = `${e.personId}|${e.currency}`;
      ledger[key] = (Number(ledger[key] ?? 0) + Number(e.amount)).toFixed(2);
    }
    for (const k of Object.keys(ledger)) if (ledger[k] === '0.00') delete ledger[k];
    const liq = await prisma.baseClient.liquidacion.findFirst({ where: { id: liqId }, include: { payments: { where: { voidedAt: null } } } });
    const paid = (liq?.payments ?? []).reduce((acc, p) => acc + Number(p.amount), 0);
    return { accounts, ledger, total: Number(liq?.total).toFixed(2), balance: (Number(liq?.total) - paid).toFixed(2) };
  }

  async function setDefaults(token: string, patch: (d: any) => void) {
    const defaults = (await get(token, '/tenants/me/operational-defaults').expect(200)).body;
    const { updatedAt: _u, ...rest } = defaults;
    patch(rest);
    await put(token, '/tenants/me/operational-defaults', rest).expect(200);
  }

  it('CP-1855 — solo se anula el último cobro vigente; con «primero la inmobiliaria» volver a cobrar reparte bien la comisión', async () => {
    const { token, tenantId } = await agency('ultimo');
    await setDefaults(token, (d) => (d.cash.partialAllocation = 'InmobiliariaPrimero'));
    const { contract } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const before = await snapshot(tenantId, jan.id);
    const first = (await pay(token, jan.id, { amount: '7000' }).expect(200)).body.registeredPayment;
    const second = (await pay(token, jan.id, { amount: '50000' }).expect(200)).body.registeredPayment;

    const notLast = await voidPayment(token, jan.id, first.id).expect(409);
    expect(notLast.body.error).toBe('PAYMENT_NOT_LAST');
    expect(notLast.body.mustVoidFirst).toMatchObject({ id: second.id, amount: '50000.00' });

    await voidPayment(token, jan.id, second.id).expect(200);
    await voidPayment(token, jan.id, first.id).expect(200);
    expect(await snapshot(tenantId, jan.id)).toEqual(before);

    // Se vuelve a cobrar: el primer cobro de 7000 es de la inmobiliaria (su comisión) y el resto de los locadores.
    const again = (await pay(token, jan.id, { amount: '7000' }).expect(200)).body.registeredPayment;
    expect(again.settlement.payment).toMatchObject({ agency: '7000.00', lessors: '0.00' });
    const rest = (await pay(token, jan.id, { amount: '93000' }).expect(200)).body;
    expect(rest.registeredPayment.settlement.payment).toMatchObject({ agency: '0.00', lessors: '93000.00' });
    expect(rest.status).toBe('Pagada');
  });

  it('CP-1856 — cobro en custodia: se anula y todo vuelve; entregada la custodia, pide confirmar y la inmobiliaria cubre lo entregado', async () => {
    const { token, tenantId } = await agency('custodia');
    const { contract, a, b } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const before = await snapshot(tenantId, jan.id);
    const p1 = (await pay(token, jan.id, { amount: '100000', inCustody: true }).expect(200)).body.registeredPayment;
    await voidPayment(token, jan.id, p1.id).expect(200);
    expect(await snapshot(tenantId, jan.id)).toEqual(before);

    const p2 = (await pay(token, jan.id, { amount: '100000', inCustody: true }).expect(200)).body.registeredPayment;
    const custody = (await get(token, '/financial-accounts').expect(200)).body.items.find((x: any) => x.kind === 'Custodia' && x.ownerPersonId === a);
    await post(token, `/custody/${custody.id}/deliver`, { date: '2026-01-20', amount: '46500' }).expect(200);
    const blocked = await voidPayment(token, jan.id, p2.id).expect(409);
    expect(blocked.body.error).toBe('LESSOR_SHARE_ALREADY_DELIVERED');
    expect(blocked.body.delivered).toEqual([
      { personId: a, name: 'Ana Locadora', currency: 'ARS', amount: '46500.00', via: 'custody', balanceAfter: '-46500.00', deleted: false },
    ]);

    await voidPayment(token, jan.id, p2.id, { acknowledgeLessorDebt: true }).expect(200);
    const after = await snapshot(tenantId, jan.id);
    // Las custodias quedan en cero, la caja de la inmobiliaria pone lo entregado y el locador lo debe.
    const accounts = (await get(token, '/financial-accounts').expect(200)).body.items as any[];
    for (const acc of accounts.filter((x) => x.kind === 'Custodia')) expect(acc.balance).toBe('0.00');
    const caja = accounts.find((x) => x.kind === 'Caja');
    expect(caja.balance).toBe('-46500.00');
    // A debe lo que se le entregó; la cuenta de B (su parte seguía en custodia) vuelve a cero.
    expect(after.ledger).toEqual({ [`${a}|ARS`]: '-46500.00' });
    expect(after.ledger[`${b}|ARS`]).toBeUndefined();
    expect(after.balance).toBe(before.balance);
    const audit = await prisma.baseClient.auditLog.findFirst({ where: { entity: 'Payment', entityId: p2.id, action: 'UPDATE' } });
    expect((audit?.changes as any).lessorDebt).toMatchObject({ acknowledged: true });
    expect((audit?.changes as any).counterMovements.length).toBeGreaterThan(0);
    expect((audit?.changes as any).ledgerReversals.length).toBeGreaterThan(0);
  });

  it('CP-1857 — cobro recibido por el locador: sin caja; la cuenta del locador vuelve a como estaba', async () => {
    const { token, tenantId } = await agency('directo');
    const { contract } = await contractWithLessors(token);
    await prisma.baseClient.contractTermsVersion.updateMany({ where: { contractId: contract.id }, data: { paymentFlow: 'TodoLocador' } });
    const jan = await sent(token, contract.id, 1);
    const before = await snapshot(tenantId, jan.id);
    const p = (await pay(token, jan.id, { amount: '100000', method: 'Transferencia' }).expect(200)).body.registeredPayment;
    expect(p.receivedBy).toBe('Locador');
    await voidPayment(token, jan.id, p.id).expect(200);
    expect(await snapshot(tenantId, jan.id)).toEqual(before);
  });

  it('CP-1858 — cobro con compensación: se revierte y la compensación queda anulada; no se compensa un cobro anulado', async () => {
    const { token, tenantId } = await agency('compensa');
    const { contract, a } = await contractWithLessors(token);
    // X es locador de otro contrato y tiene efectivo en custodia por él.
    const other = await contractWithLessors(token);
    const x = other.a;
    const otherJan = await sent(token, other.contract.id, 1);
    await pay(token, otherJan.id, { amount: '100000', inCustody: true }).expect(200);

    const jan = await sent(token, contract.id, 1);
    const before = await snapshot(tenantId, jan.id);
    // El inquilino le transfirió a X, que cubre a A con su custodia.
    const p = (await pay(token, jan.id, { amount: '100000', receivedBy: 'Locador', method: 'Transferencia' }).expect(200)).body
      .registeredPayment;
    const comp = (
      await post(token, '/compensations', { paymentId: p.id, fromLessorId: x, toLessorId: a, amount: '46500', fromCustody: true }).expect(201)
    ).body;
    await voidPayment(token, jan.id, p.id).expect(200);
    expect(await snapshot(tenantId, jan.id)).toEqual(before);
    expect((await prisma.baseClient.compensation.findFirst({ where: { id: comp.id } }))?.voidedAt).toBeTruthy();
    const detail = (await get(token, `/liquidaciones/${jan.id}`).expect(200)).body;
    expect(detail.payments[0].compensations[0].voidedAt).toBeTruthy();
    const again = await post(token, '/compensations', { paymentId: p.id, fromLessorId: x, toLessorId: a, amount: '1' }).expect(409);
    expect(again.body.error).toBe('PAYMENT_VOIDED');
  });

  it('CP-1859 — cobro con punitorios: sale el renglón, los punitorios vuelven a pendientes y el total vuelve a ser el de antes', async () => {
    const { token, tenantId } = await agency('punitorio');
    await put(token, '/tenants/me/penalty-config', { mode: 'daily_fixed', value: '100', graceDays: 0, maxMultiplier: '1000' }).expect(200);
    const { contract } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const before = await snapshot(tenantId, jan.id);
    const paidAt = '2026-02-15';
    const payoff = (await get(token, `/liquidaciones/${jan.id}/payoff?date=${paidAt}`).expect(200)).body;
    expect(Number(payoff.total)).toBeGreaterThan(100000);
    const paid = (await pay(token, jan.id, { amount: payoff.total, paidAt, settlePenalties: true }).expect(200)).body;
    expect(paid.lineItems.some((l: any) => l.type === 'Multa')).toBe(true);
    await voidPayment(token, jan.id, paid.registeredPayment.id).expect(200);

    const after = await snapshot(tenantId, jan.id);
    expect(after).toEqual(before);
    const detail = (await get(token, `/liquidaciones/${jan.id}`).expect(200)).body;
    expect(detail.lineItems.some((l: any) => l.type === 'Multa')).toBe(false);
    expect(await prisma.baseClient.penalty.count({ where: { liquidacionId: jan.id, settledLiquidacionId: { not: null } } })).toBe(0);
    // El punitorio sigue corriendo como si no se hubiera pagado.
    const again = (await get(token, `/liquidaciones/${jan.id}/payoff?date=${paidAt}`).expect(200)).body;
    expect(again.total).toBe(payoff.total);
  });

  it('CP-1860 — cobro en dólares: caja y cuenta del locador en USD vuelven a como estaban', async () => {
    const { token, tenantId } = await agency('dolares');
    const { contract } = await contractWithLessors(token, { currency: 'USD', rent: '800.00' });
    const jan = await sent(token, contract.id, 1);
    const before = await snapshot(tenantId, jan.id);
    const p = (await pay(token, jan.id, { amount: '800' }).expect(200)).body.registeredPayment;
    expect(p.account.currency).toBe('USD');
    await voidPayment(token, jan.id, p.id).expect(200);
    expect(await snapshot(tenantId, jan.id)).toEqual(before);
  });

  it('CP-1861 — estado de cuenta ya emitido: el contraasiento entra en el próximo; si además se le pagó, pide confirmar', async () => {
    const { token, tenantId } = await agency('estado');
    const { contract, a } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const before = await snapshot(tenantId, jan.id);
    const p = (await pay(token, jan.id, { amount: '100000' }).expect(200)).body.registeredPayment;
    await post(token, '/owner-statements/generate?period=2026-01').expect(200);
    const st = (await get(token, `/owner-statements?personId=${a}`).expect(200)).body.items[0];
    await post(token, `/owner-statements/${st.id}/issue`).expect(200);
    const caja = (await get(token, '/financial-accounts').expect(200)).body.items.find((x: any) => x.kind === 'Caja');
    await post(token, `/owners/${a}/payouts`, { accountId: caja.id, method: 'Transferencia', amount: '46500', date: '2026-02-05' }).expect(201);

    const blocked = await voidPayment(token, jan.id, p.id).expect(409);
    expect(blocked.body.error).toBe('LESSOR_SHARE_ALREADY_DELIVERED');
    expect(blocked.body.delivered).toEqual([expect.objectContaining({ personId: a, currency: 'ARS', amount: '46500.00', via: 'payout' })]);
    await voidPayment(token, jan.id, p.id, { acknowledgeLessorDebt: true }).expect(200);

    const reversals = await prisma.baseClient.ownerLedgerEntry.findMany({ where: { tenantId, personId: a, sourceType: 'PaymentVoid' } });
    expect(reversals.length).toBeGreaterThan(0);
    for (const r of reversals) {
      expect(r.statementId).toBeNull();
      expect(r.period.toISOString().slice(0, 7) > '2026-01').toBe(true);
    }
    const after = await snapshot(tenantId, jan.id);
    expect(after.ledger[`${a}|ARS`]).toBe('-46500.00');
    expect(after.balance).toBe(before.balance);
  });

  it('CP-2775 (M4) — un comprobante de OTRO ambiente no cuenta como factura vigente: no frena la anulación (un simulado, en un servidor real)', async () => {
    const { token, tenantId } = await agency('otro-ambiente');
    const { contract } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const p = (await pay(token, jan.id, { amount: '100000' }).expect(200)).body.registeredPayment;
    const issuer = await prisma.baseClient.arcaIssuer.create({
      data: { tenantId, cuit: '20111111112', businessName: 'Emisor de prueba', fiscalCondition: 'ResponsableInscripto' } as any,
    });
    // El servidor de la prueba es simulado (ARCA_MOCK=1): un comprobante de producción no es de este ambiente.
    await prisma.baseClient.comprobante.create({
      data: {
        tenantId, issuerId: issuer.id, status: 'Emitido', puntoDeVenta: 1, concepto: 2, docTipo: 80, docNro: '20222222223',
        receptorName: 'Inquilina', receptorFiscalCondition: 'ConsumidorFinal', impTotal: '100000.00', impNeto: '100000.00', impIva: '0.00',
        impExento: '0.00', currency: 'ARS', cae: '1', caeFchVto: new Date('2026-02-01'), environment: 'produccion',
        cbteFch: new Date('2026-01-08'), emittedAt: new Date(), paymentId: p.id, type: 'FacturaC', cbteTipo: 11, numero: 1,
      } as any,
    });
    await voidPayment(token, jan.id, p.id).expect(200);
  });

  it('CP-1862 — con una factura vigente no se anula; con su nota de crédito, sí', async () => {
    const { token, tenantId } = await agency('factura');
    const { contract } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const p = (await pay(token, jan.id, { amount: '100000' }).expect(200)).body.registeredPayment;
    const issuer = await prisma.baseClient.arcaIssuer.create({
      data: { tenantId, cuit: '20111111112', businessName: 'Emisor de prueba', fiscalCondition: 'ResponsableInscripto' } as any,
    });
    const base = {
      tenantId,
      issuerId: issuer.id,
      status: 'Emitido',
      puntoDeVenta: 1,
      concepto: 2,
      docTipo: 80,
      docNro: '20222222223',
      receptorName: 'Inquilina',
      receptorFiscalCondition: 'ConsumidorFinal',
      impTotal: '100000.00',
      impNeto: '100000.00',
      impIva: '0.00',
      impExento: '0.00',
      currency: 'ARS',
      cae: '1',
      caeFchVto: new Date('2026-02-01'),
      environment: 'simulado',
      cbteFch: new Date('2026-01-08'),
      emittedAt: new Date(),
    } as any;
    const invoice = await prisma.baseClient.comprobante.create({ data: { ...base, paymentId: p.id, type: 'FacturaC', cbteTipo: 11, numero: 1 } });
    expect((await voidPayment(token, jan.id, p.id).expect(409)).body.error).toBe('PAYMENT_HAS_INVOICE');
    await prisma.baseClient.comprobante.create({
      data: { ...base, type: 'NotaCreditoC', cbteTipo: 13, numero: 1, originalComprobanteId: invoice.id },
    });
    await voidPayment(token, jan.id, p.id).expect(200);
  });

  it('CP-1863 — facturación por cuenta del locador: un trabajo en curso bloquea; uno pendiente queda omitido', async () => {
    const { token, tenantId } = await agency('trabajos');
    const { contract, a } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const p = (await pay(token, jan.id, { amount: '100000' }).expect(200)).body.registeredPayment;
    const job = await prisma.baseClient.lessorInvoiceJob.create({
      data: { tenantId, personId: a, sourceType: 'Payment', sourceId: p.id, kind: 'Factura', status: 'EnCurso', lastAttemptAt: new Date() } as any,
    });
    expect((await voidPayment(token, jan.id, p.id).expect(409)).body.error).toBe('PAYMENT_INVOICE_IN_PROGRESS');
    await prisma.baseClient.lessorInvoiceJob.update({ where: { id: job.id }, data: { status: 'Pendiente' } as any });
    await voidPayment(token, jan.id, p.id).expect(200);
    expect((await prisma.baseClient.lessorInvoiceJob.findFirst({ where: { id: job.id } }))?.status).toBe('Omitido');
    // El cobro anulado ya no se factura a mano.
    expect((await post(token, `/payments/${p.id}/invoices`).expect(409)).body.error).toBe('PAYMENT_VOIDED');
  });

  it('CP-1864 — dos anulaciones simultáneas del mismo cobro: una entra y la otra responde 409', async () => {
    const { token, tenantId } = await agency('simultaneas');
    const { contract } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const before = await snapshot(tenantId, jan.id);
    const p = (await pay(token, jan.id, { amount: '100000' }).expect(200)).body.registeredPayment;
    const both = await Promise.all([voidPayment(token, jan.id, p.id), voidPayment(token, jan.id, p.id)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(both.find((r) => r.status === 409)?.body.error).toBe('PAYMENT_ALREADY_VOIDED');
    expect(await snapshot(tenantId, jan.id)).toEqual(before);
    expect(await prisma.baseClient.cashMovement.count({ where: { tenantId, sourceType: 'PaymentVoid' } })).toBe(1);
  });

  it('CP-1865 — la aplicación del depósito no se anula desde la liquidación', async () => {
    const { token, tenantId } = await agency('deposito');
    const { contract } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const p = await prisma.baseClient.payment.create({
      data: { tenantId, liquidacionId: jan.id, amount: '1000.00', method: 'AplicacionDeposito', paidAt: new Date('2026-01-08'), currency: 'ARS' } as any,
    });
    expect((await voidPayment(token, jan.id, p.id).expect(409)).body.error).toBe('PAYMENT_FROM_DEPOSIT');
  });

  it('CP-1866 — un cobro de una liquidación ya anulada (de antes de este control) se anula y la liquidación sigue anulada', async () => {
    const { token, tenantId } = await agency('heredada');
    const { contract } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const before = await snapshot(tenantId, jan.id);
    const p = (await pay(token, jan.id, { amount: '40000' }).expect(200)).body.registeredPayment;
    await prisma.baseClient.liquidacion.update({ where: { id: jan.id }, data: { status: 'Anulada' } });
    await voidPayment(token, jan.id, p.id).expect(200);
    const after = await snapshot(tenantId, jan.id);
    expect(after).toEqual(before);
    expect((await get(token, `/liquidaciones/${jan.id}`).expect(200)).body.status).toBe('Anulada');
  });

  it('CP-1867 — idempotencia: la misma clave con otro contenido responde 409; un cobro de $0 no existe; la fecha con hora es el día de Argentina', async () => {
    const { token } = await agency('claves');
    const { contract } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const key = '1f9619ff-8b86-4d01-b42d-00cf4fc964ff';
    await pay(token, jan.id, { amount: '1000', clientRequestId: key }).expect(200);
    expect((await pay(token, jan.id, { amount: '2000', clientRequestId: key }).expect(409)).body.error).toBe('IDEMPOTENCY_KEY_REUSED');
    expect((await pay(token, jan.id, { amount: '1000', method: 'Transferencia', clientRequestId: key }).expect(409)).body.error).toBe(
      'IDEMPOTENCY_KEY_REUSED',
    );
    expect((await pay(token, jan.id, { amount: '0' }).expect(400)).body.error).toBe('VALIDATION_ERROR');
    expect((await pay(token, jan.id, { amount: '12345678901234' }).expect(400)).body.error).toBe('VALIDATION_ERROR');
    // 22:30 del 7 en Buenos Aires = 01:30 UTC del 8: el cobro es del 7.
    const night = (await pay(token, jan.id, { amount: '500', paidAt: '2026-01-08T01:30:00.000Z' }).expect(200)).body.registeredPayment;
    expect(new Date(night.paidAt).toISOString()).toBe('2026-01-07T00:00:00.000Z');
    // 21:00 del 7 en Buenos Aires es la medianoche UTC del 8: sigue siendo el 7 (DEF-278).
    const offset = (await pay(token, jan.id, { amount: '500', paidAt: '2026-01-07T21:00:00-03:00' }).expect(200)).body.registeredPayment;
    expect(new Date(offset.paidAt).toISOString()).toBe('2026-01-07T00:00:00.000Z');
  });

  it('CP-1868 — liquidación sin nada que cobrar: se cierra sin cobro, con auditoría; con total a cobrar no', async () => {
    const { token, tokens, tenantId } = await agency('sincobro');
    const { contract } = await contractWithLessors(token);
    await post(token, '/liquidaciones/generate', { month: 3, year: 2026 }).expect(201);
    const list = (await get(token, `/liquidaciones?contractId=${contract.id}&limit=100`).expect(200)).body.items as any[];
    const mar = list.find((l) => new Date(l.period).getUTCMonth() + 1 === 3);
    await post(token, `/liquidaciones/${mar.id}/line-items`, { type: 'Descuento', description: 'Bonificación total', amount: '100000' }).expect(201);
    await confirmRent(token, mar.id);
    for (const status of ['Revision', 'Aprobada', 'Enviada']) await post(token, `/liquidaciones/${mar.id}/transition`, { status }).expect(200);
    await post(tokens[UserRole.Lectura], `/liquidaciones/${mar.id}/close-without-payment`).expect(403);
    const closed = (await post(tokens[UserRole.Liquidaciones], `/liquidaciones/${mar.id}/close-without-payment`).expect(200)).body;
    expect(closed).toMatchObject({ status: 'Pagada', payments: [], paidAt: null });
    expect(closed.closedWithoutPaymentAt).toBeTruthy();
    expect(await prisma.baseClient.receipt.count({ where: { tenantId } })).toBe(0);
    const audit = await prisma.baseClient.auditLog.findFirst({ where: { entity: 'Liquidacion', entityId: mar.id, changes: { path: ['operation'], equals: 'liquidacion.close-without-payment' } } });
    expect(audit).toBeTruthy();

    const jan = await sent(token, contract.id, 1);
    expect((await post(token, `/liquidaciones/${jan.id}/close-without-payment`).expect(409)).body.error).toBe('LIQUIDACION_HAS_BALANCE');
  });

  it('CP-1869 — documentos: el recibo anulado no se envía y el extracto lista los anulados solo a pedido', async () => {
    const { token } = await agency('documentos');
    const { contract } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const p = (await pay(token, jan.id, { amount: '100000' }).expect(200)).body.registeredPayment;
    await voidPayment(token, jan.id, p.id).expect(200);
    const sentReceipt = await post(token, '/outbox/send', { kind: 'Receipt', id: p.receipt.id, channel: 'Email' }).expect(409);
    expect(sentReceipt.body.error).toBe('RECEIPT_VOIDED');

    expect((await get(token, '/payments?month=2026-01').expect(200)).body.items).toHaveLength(0);
    const withVoided = (await get(token, '/payments?month=2026-01&includeVoided=true').expect(200)).body;
    expect(withVoided.items).toEqual([expect.objectContaining({ id: p.id, voided: true })]);
    expect(withVoided.totals).toEqual([]);
    const pdf = await get(token, `/liquidaciones/${jan.id}/pdf`).expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
  });

  it('CP-1878 (N1) — entregar, anular con confirmación, volver a cobrar y anular: la segunda no pide confirmar y todo queda como antes del segundo cobro', async () => {
    const { token, tenantId } = await agency('reentrega');
    const { contract, a } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const p1 = (await pay(token, jan.id, { amount: '100000', inCustody: true }).expect(200)).body.registeredPayment;
    const custodyA = async () =>
      (await get(token, '/financial-accounts').expect(200)).body.items.find((x: any) => x.kind === 'Custodia' && x.ownerPersonId === a);
    await post(token, `/custody/${(await custodyA()).id}/deliver`, { date: '2026-01-20', amount: '30000' }).expect(200);
    await voidPayment(token, jan.id, p1.id, { acknowledgeLessorDebt: true }).expect(200);
    const beforeSecond = await snapshot(tenantId, jan.id);

    const p2 = (await pay(token, jan.id, { amount: '100000', inCustody: true }).expect(200)).body.registeredPayment;
    // Nada de P2 se entregó: se anula sin confirmación.
    await voidPayment(token, jan.id, p2.id).expect(200);
    expect(await snapshot(tenantId, jan.id)).toEqual(beforeSecond);
    expect((await custodyA()).balance).toBe('0.00');
    // No queda en la custodia dinero que no existe.
    const extra = await post(token, `/custody/${(await custodyA()).id}/deliver`, { date: '2026-01-25', amount: '1' }).expect(409);
    expect(extra.body.error).toBe('CUSTODY_EMPTY');
  });

  it('CP-1879 (N1) — lo mismo con una compensación desde la custodia: la segunda anulación no inventa una entrega', async () => {
    const { token, tenantId } = await agency('recompensa');
    const { contract, a } = await contractWithLessors(token);
    const other = await contractWithLessors(token);
    const x = other.a;
    const otherJan = await sent(token, other.contract.id, 1);
    const p1 = (await pay(token, otherJan.id, { amount: '100000', inCustody: true }).expect(200)).body.registeredPayment;

    // Un inquilino de X le pagó a X, que cubre a A con su custodia: salen 30000 de la custodia de X.
    const jan = await sent(token, contract.id, 1);
    const q = (await pay(token, jan.id, { amount: '100000', receivedBy: 'Locador', method: 'Transferencia' }).expect(200)).body.registeredPayment;
    await post(token, '/compensations', { paymentId: q.id, fromLessorId: x, toLessorId: a, amount: '30000', fromCustody: true }).expect(201);

    const blocked = await voidPayment(token, otherJan.id, p1.id).expect(409);
    expect(blocked.body.delivered).toEqual([expect.objectContaining({ personId: x, amount: '30000.00', via: 'custody' })]);
    await voidPayment(token, otherJan.id, p1.id, { acknowledgeLessorDebt: true }).expect(200);
    const beforeSecond = await snapshot(tenantId, otherJan.id);

    const p2 = (await pay(token, otherJan.id, { amount: '100000', inCustody: true }).expect(200)).body.registeredPayment;
    await voidPayment(token, otherJan.id, p2.id).expect(200);
    expect(await snapshot(tenantId, otherJan.id)).toEqual(beforeSecond);
    const custodyX = async () =>
      (await get(token, '/financial-accounts').expect(200)).body.items.find((y: any) => y.kind === 'Custodia' && y.ownerPersonId === x);
    expect((await custodyX()).balance).toBe('0.00');

    // R1: se anula Q. Lo que la compensación sacó de la custodia de X salió de un lote ya anulado (la
    // inmobiliaria lo cubrió): vuelve a la caja que lo cubrió, no a la custodia.
    await voidPayment(token, jan.id, q.id, { acknowledgeLessorDebt: true }).expect(200);
    const end = await snapshot(tenantId, jan.id);
    expect(end.accounts).toEqual({});
    expect(end.ledger).toEqual({});
    expect((await custodyX()).balance).toBe('0.00');
    const extra = await post(token, `/custody/${(await custodyX()).id}/deliver`, { date: '2026-01-25', amount: '1' }).expect(409);
    expect(extra.body.error).toBe('CUSTODY_EMPTY');
  });

  it('CP-1895 (R1) — con un lote anterior vigente: la compensación vuelve a ese lote y lo retenido coincide con la custodia', async () => {
    const { token, tenantId } = await agency('lote-previo');
    const { contract, a } = await contractWithLessors(token);
    const other = await contractWithLessors(token);
    const x = other.a;
    const otherJan = await sent(token, other.contract.id, 1);
    const otherFeb = await sent(token, other.contract.id, 2);
    await pay(token, otherJan.id, { amount: '100000', inCustody: true }).expect(200);
    const p1 = (await pay(token, otherFeb.id, { amount: '100000', inCustody: true, paidAt: '2026-02-08' }).expect(200)).body.registeredPayment;
    const jan = await sent(token, contract.id, 1);
    const q = (await pay(token, jan.id, { amount: '100000', receivedBy: 'Locador', method: 'Transferencia' }).expect(200)).body.registeredPayment;
    await post(token, '/compensations', { paymentId: q.id, fromLessorId: x, toLessorId: a, amount: '30000', fromCustody: true }).expect(201);
    const custodyX = async () =>
      (await get(token, '/financial-accounts').expect(200)).body.items.find((y: any) => y.kind === 'Custodia' && y.ownerPersonId === x);
    // Por orden de llegada: la compensación toma 30000 de enero y la entrega de 46500 toma 16500 de enero y 30000 de febrero.
    await post(token, `/custody/${(await custodyX()).id}/deliver`, { date: '2026-02-20', amount: '46500' }).expect(200);

    const blocked = await voidPayment(token, otherFeb.id, p1.id).expect(409);
    expect(blocked.body.delivered).toEqual([expect.objectContaining({ personId: x, amount: '30000.00', via: 'custody' })]);
    await voidPayment(token, otherFeb.id, p1.id, { acknowledgeLessorDebt: true }).expect(200);
    expect((await custodyX()).balance).toBe('0.00');

    // Al anular Q, los 30000 que la compensación tomó de enero (vigente) vuelven a la custodia.
    await voidPayment(token, jan.id, q.id, { acknowledgeLessorDebt: true }).expect(200);
    expect((await custodyX()).balance).toBe('30000.00');
    const caja = (await get(token, '/financial-accounts').expect(200)).body.items.find((y: any) => y.kind === 'Caja');
    // Caja: comisión de enero (7000) menos lo que cubrió por febrero (30000); la de febrero y la compensación se revirtieron.
    expect(caja.balance).toBe('-23000.00');
    // Caja más custodias = lo recibido vigente (enero, 100000) menos lo entregado (46500).
    const all = (await get(token, '/financial-accounts').expect(200)).body.items as any[];
    const total = all.reduce((acc, y) => acc + Number(y.balance), 0);
    expect(total.toFixed(2)).toBe('53500.00');
    const ledger = (await snapshot(tenantId, jan.id)).ledger;
    // X: 46500 de enero menos los 46500 entregados.
    expect(ledger[`${x}|ARS`]).toBeUndefined();
  });

  it('CP-1880 (N2) — un reintento idéntico nunca da 409, aunque pida punitorios que no hay; otra cuenta, custodia o referencia sí', async () => {
    const { token } = await agency('reintento');
    const { contract } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const key = '6b0a3c1e-2f4d-4e5a-9b8c-7d6e5f4a3b2c';
    const body = { amount: '1000', paidAt: '2026-01-08', settlePenalties: true, reference: 'recibo 12', notes: 'en mano', clientRequestId: key };
    const first = (await pay(token, jan.id, body).expect(200)).body;
    expect(first.lineItems.some((l: any) => l.type === 'Multa')).toBe(false);
    const again = (await pay(token, jan.id, body).expect(200)).body;
    expect(again).toMatchObject({ idempotentReplay: true, registeredPayment: { id: first.registeredPayment.id } });
    for (const change of [{ inCustody: true }, { reference: 'recibo 13' }, { notes: 'otra' }, { settlePenalties: false }]) {
      expect((await pay(token, jan.id, { ...body, ...change }).expect(409)).body.error).toBe('IDEMPOTENCY_KEY_REUSED');
    }
    const banco = (await post(token, '/financial-accounts', { kind: 'Banco', name: 'Banco', currency: 'ARS' }).expect(201)).body;
    expect((await pay(token, jan.id, { ...body, accountId: banco.id }).expect(409)).body.error).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(await prisma.baseClient.payment.count({ where: { liquidacionId: jan.id } })).toBe(1);
  });

  it('CP-1881 (N5) — cerrar sin cobro: no desde Aprobada, sí desde Vencida; rechaza gastos administrativos fijos; el excedente de descuentos se avisa y se audita', async () => {
    const { token, tenantId } = await agency('cierre');
    const { contract } = await contractWithLessors(token);
    await post(token, '/liquidaciones/generate', { month: 3, year: 2026 }).expect(201);
    const mar = ((await get(token, `/liquidaciones?contractId=${contract.id}&limit=100`).expect(200)).body.items as any[]).find(
      (l) => new Date(l.period).getUTCMonth() + 1 === 3,
    );
    await post(token, `/liquidaciones/${mar.id}/line-items`, { type: 'Descuento', description: 'Bonificación', amount: '120000' }).expect(201);
    await confirmRent(token, mar.id);
    const draft = (await get(token, `/liquidaciones/${mar.id}`).expect(200)).body;
    expect(draft).toMatchObject({ total: '0', discountExcess: '20000.00' });
    for (const status of ['Revision', 'Aprobada']) await post(token, `/liquidaciones/${mar.id}/transition`, { status }).expect(200);
    const approved = await prisma.baseClient.auditLog.findFirst({
      where: { entity: 'Liquidacion', entityId: mar.id, changes: { path: ['operation'], equals: 'liquidacion.approve' } },
    });
    expect((approved?.changes as any).discountExcess).toBe('20000.00');
    expect((await post(token, `/liquidaciones/${mar.id}/close-without-payment`).expect(409)).body.error).toBe('CANNOT_CLOSE_WITHOUT_PAYMENT');

    await post(token, `/liquidaciones/${mar.id}/transition`, { status: 'Enviada' }).expect(200);
    await post(token, `/liquidaciones/${mar.id}/transition`, { status: 'Vencida' }).expect(200);
    // Con gastos administrativos fijos, el total cero igual devenga algo para la inmobiliaria.
    await prisma.baseClient.contractCommission.create({
      data: { tenantId, contractId: contract.id, type: 'FixedPercent', percentage: '7', adminFee: '1500', currency: 'ARS' } as any,
    });
    const charged = await post(token, `/liquidaciones/${mar.id}/close-without-payment`).expect(409);
    expect(charged.body).toMatchObject({ error: 'CLOSE_WITHOUT_PAYMENT_HAS_CHARGES', charges: { agency: '1500.00', ente: '0.00' } });
    await prisma.baseClient.contractCommission.deleteMany({ where: { contractId: contract.id } });

    const closed = (await post(token, `/liquidaciones/${mar.id}/close-without-payment`).expect(200)).body;
    expect(closed).toMatchObject({ status: 'Pagada', paidAt: null });
    expect(closed.closedWithoutPaymentAt).toBeTruthy();
  });

  it('CP-1883 (N7) — aprobar en lote: si un borrador no llega a Aprobada queda en Borrador, sin número de recibo', async () => {
    const { token, tenantId } = await agency('lote');
    const { contract } = await contractWithLessors(token);
    await post(token, '/liquidaciones/generate', { month: 1, year: 2026 }).expect(201);
    const jan = ((await get(token, `/liquidaciones?contractId=${contract.id}&limit=100`).expect(200)).body.items as any[])[0];
    // Un ajuste del mes sin aplicar: el paso a Aprobada falla dentro de la transacción.
    await prisma.baseClient.adjustmentSchedule.create({
      data: { tenantId, contractId: contract.id, nextAdjustmentDate: new Date('2026-01-01'), periodNumber: 99, status: 'Pending' } as any,
    });
    const res = await post(token, '/liquidaciones/bulk-approve', { ids: [jan.id] });
    expect([200, 201]).toContain(res.status);
    expect(res.body).toMatchObject({ processed: 0, failed: 1, failures: [{ id: jan.id, error: 'ADJUSTMENT_PENDING' }] });
    const after = await prisma.baseClient.liquidacion.findFirst({ where: { id: jan.id } });
    expect(after).toMatchObject({ status: 'Borrador', receiptSeq: null });
  });

  it('CP-1884 (N9) — lo entregado de la custodia lo cubre la cuenta en la que entró el cobro, sin crear cuentas', async () => {
    const { token, tenantId } = await agency('cubre');
    const { contract, a, b } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const p = (await pay(token, jan.id, { amount: '100000', inCustody: true, method: 'Transferencia' }).expect(200)).body.registeredPayment;
    const custody = (await get(token, '/financial-accounts').expect(200)).body.items.find((x: any) => x.kind === 'Custodia' && x.ownerPersonId === a);
    await post(token, `/custody/${custody.id}/deliver`, { date: '2026-01-20', amount: '10000' }).expect(200);
    const accountsBefore = await prisma.baseClient.financialAccount.count({ where: { tenantId } });
    await voidPayment(token, jan.id, p.id, { acknowledgeLessorDebt: true }).expect(200);
    expect(await prisma.baseClient.financialAccount.count({ where: { tenantId } })).toBe(accountsBefore);
    const accounts = (await get(token, '/financial-accounts').expect(200)).body.items as any[];
    expect(accounts.find((x) => x.kind === 'Banco').balance).toBe('-10000.00');
    expect(accounts.some((x) => x.kind === 'Caja')).toBe(false);
    for (const c of accounts.filter((x) => x.kind === 'Custodia')) expect(c.balance).toBe('0.00');
    const ledger = (await snapshot(tenantId, jan.id)).ledger;
    expect(ledger).toEqual({ [`${a}|ARS`]: '-10000.00' });
    expect(ledger[`${b}|ARS`]).toBeUndefined();
  });

  it('CP-1898 (R4) — sin ningún movimiento de la inmobiliaria en el cobro, cubre la cuenta del cobro (`accountId`), no la caja', async () => {
    const { token, tenantId } = await agency('cuenta-del-cobro');
    const { contract, a } = await contractWithLessors(token);
    // Sin comisión: todo el cobro va a las custodias y la cuenta del cobro no recibe nada.
    await prisma.baseClient.contractCommission.create({
      data: { tenantId, contractId: contract.id, type: 'FixedPercent', percentage: '0', currency: 'ARS' } as any,
    });
    const banco = (await post(token, '/financial-accounts', { kind: 'Banco', name: 'Banco del cobro', currency: 'ARS' }).expect(201)).body;
    const jan = await sent(token, contract.id, 1);
    const p = (await pay(token, jan.id, { amount: '100000', method: 'Transferencia', accountId: banco.id, inCustody: true }).expect(200)).body
      .registeredPayment;
    expect(await prisma.baseClient.cashMovement.count({ where: { tenantId, accountId: banco.id } })).toBe(0);
    const custody = (await get(token, '/financial-accounts').expect(200)).body.items.find((x: any) => x.kind === 'Custodia' && x.ownerPersonId === a);
    await post(token, `/custody/${custody.id}/deliver`, { date: '2026-01-20', amount: '10000' }).expect(200);
    const blocked = await voidPayment(token, jan.id, p.id).expect(409);
    expect(blocked.body.coverAccounts).toEqual([{ currency: 'ARS', id: banco.id, name: 'Banco del cobro' }]);
    expect(blocked.body.delivered).toEqual([expect.objectContaining({ personId: a, amount: '10000.00', via: 'custody', balanceAfter: '-10000.00' })]);
    await voidPayment(token, jan.id, p.id, { acknowledgeLessorDebt: true }).expect(200);
    const accounts = (await get(token, '/financial-accounts').expect(200)).body.items as any[];
    expect(accounts.find((x) => x.id === banco.id).balance).toBe('-10000.00');
    expect(accounts.some((x) => x.kind === 'Caja')).toBe(false);
  });

  it('CP-1886 (N6) — lo ya pagado al locador se informa por el mínimo entre su parte y lo pagado, también en custodia y con un adelanto', async () => {
    const { token, tenantId } = await agency('pagado');
    const { contract, a, b } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const caja = async () => (await get(token, '/financial-accounts').expect(200)).body.items.find((x: any) => x.kind === 'Caja');
    // Un adelanto de 10000 a A antes de emitir ningún estado de cuenta.
    const p = (await pay(token, jan.id, { amount: '100000' }).expect(200)).body.registeredPayment;
    await post(token, `/owners/${a}/payouts`, { accountId: (await caja()).id, method: 'EntregaEfectivo', amount: '10000', date: '2026-01-10' }).expect(201);
    const blocked = await voidPayment(token, jan.id, p.id).expect(409);
    expect(blocked.body.delivered).toEqual([expect.objectContaining({ personId: a, amount: '10000.00', via: 'payout' })]);
    await voidPayment(token, jan.id, p.id, { acknowledgeLessorDebt: true }).expect(200);
    const after = await snapshot(tenantId, jan.id);
    expect(after.ledger[`${a}|ARS`]).toBe('-10000.00');
    expect(after.ledger[`${b}|ARS`]).toBeUndefined();

    // En custodia, B cobró por transferencia (no desde su custodia): también se informa.
    const p2 = (await pay(token, jan.id, { amount: '100000', inCustody: true }).expect(200)).body.registeredPayment;
    await post(token, `/owners/${b}/payouts`, { accountId: (await caja()).id, method: 'Transferencia', amount: '46500', date: '2026-01-12' }).expect(201);
    const custodyPaid = await voidPayment(token, jan.id, p2.id).expect(409);
    expect(custodyPaid.body.delivered).toEqual(
      expect.arrayContaining([expect.objectContaining({ personId: b, amount: '46500.00', via: 'payout' })]),
    );
  });

  it('CP-1887 — un asiento que todavía no entró en un estado emitido se revierte en su mismo período', async () => {
    const { token, tenantId } = await agency('periodo');
    const { contract, a } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const p = (await pay(token, jan.id, { amount: '100000', paidAt: '2026-01-08' }).expect(200)).body.registeredPayment;
    await voidPayment(token, jan.id, p.id).expect(200);
    const original = await prisma.baseClient.ownerLedgerEntry.findMany({ where: { tenantId, personId: a, sourceType: 'Payment' } });
    const reversals = await prisma.baseClient.ownerLedgerEntry.findMany({ where: { tenantId, personId: a, sourceType: 'PaymentVoid' } });
    expect(reversals.length).toBe(original.length);
    for (const r of reversals) expect(r.period.toISOString().slice(0, 7)).toBe(original[0].period.toISOString().slice(0, 7));

    // Con el estado de cuenta del mes ya emitido, el contraasiento va a un período posterior y sin estado.
    const p2 = (await pay(token, jan.id, { amount: '100000', paidAt: '2026-01-09' }).expect(200)).body.registeredPayment;
    await post(token, '/owner-statements/generate?period=2026-01').expect(200);
    const st = (await get(token, `/owner-statements?personId=${a}`).expect(200)).body.items[0];
    await post(token, `/owner-statements/${st.id}/issue`).expect(200);
    await voidPayment(token, jan.id, p2.id).expect(200);
    const issuedOriginals = await prisma.baseClient.ownerLedgerEntry.findMany({ where: { tenantId, personId: a, sourceType: 'Payment', sourceId: p2.id } });
    expect(issuedOriginals.every((e) => e.statementId === st.id)).toBe(true);
    const later = await prisma.baseClient.ownerLedgerEntry.findMany({
      where: { tenantId, personId: a, sourceType: 'PaymentVoid', sourceId: { in: issuedOriginals.map((e) => e.id) } },
    });
    expect(later).toHaveLength(issuedOriginals.length);
    for (const r of later) {
      expect(r.statementId).toBeNull();
      expect(r.period.toISOString().slice(0, 7) > '2026-01').toBe(true);
    }
  });

  it('CP-1897, CP-1899 (R3) — un intento autorizado sin guardar bloquea hasta que exista el comprobante de ESA emisión; otro comprobante del cobro no alcanza; un Admin lo libera con motivo', async () => {
    const { token, tokens, tenantId } = await agency('marca');
    const { contract } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const p = (await pay(token, jan.id, { amount: '40000' }).expect(200)).body.registeredPayment;
    const long = new Date(Date.now() - 2 * 60 * 60_000);
    const issuer = await prisma.baseClient.arcaIssuer.create({
      data: { tenantId, cuit: '20111111112', businessName: 'Emisor de prueba', fiscalCondition: 'ResponsableInscripto' } as any,
    });
    const unsaved = (paymentId: string, cae: string | null, numero: number, key: string, status: 'SinGuardar' | 'EnCurso' = 'SinGuardar') =>
      prisma.baseClient.emissionAttempt.create({
        data: {
          tenantId,
          issuerId: issuer.id,
          clientRequestId: key,
          puntoDeVenta: 1,
          cbteTipo: 11,
          environment: 'simulado',
          numero,
          requestHash: key,
          status,
          payload: {},
          impTotal: '40000.00',
          cae,
          paymentId,
          sentAt: long,
          createdAt: long,
          reservedAt: long,
        } as any,
      });
    // ARCA autorizó F2 (CAE-F2, número 2) y no se pudo guardar.
    const f2Attempt = await unsaved(p.id, 'CAE-F2', 2, 'f2');
    expect((await voidPayment(token, jan.id, p.id).expect(409)).body.error).toBe('PAYMENT_INVOICE_IN_PROGRESS');
    const base = {
      tenantId,
      issuerId: issuer.id,
      status: 'Emitido',
      puntoDeVenta: 1,
      concepto: 2,
      docTipo: 80,
      docNro: '20222222223',
      receptorName: 'Inquilina',
      receptorFiscalCondition: 'ConsumidorFinal',
      impTotal: '40000.00',
      impNeto: '40000.00',
      impIva: '0.00',
      impExento: '0.00',
      currency: 'ARS',
      cae: '1',
      caeFchVto: new Date('2026-02-01'),
      environment: 'simulado',
      cbteFch: new Date('2026-01-08'),
      emittedAt: new Date(),
    } as any;
    // CP-1899: el cobro tiene otra factura, F1, ya anulada con su nota de crédito. F2 sigue viva en
    // ARCA sin estar guardada: la anulación sigue bloqueada.
    const f1 = await prisma.baseClient.comprobante.create({ data: { ...base, paymentId: p.id, type: 'FacturaC', cbteTipo: 11, numero: 1 } });
    await prisma.baseClient.comprobante.create({ data: { ...base, cae: '2', type: 'NotaCreditoC', cbteTipo: 13, numero: 1, originalComprobanteId: f1.id } });
    expect((await voidPayment(token, jan.id, p.id).expect(409)).body.error).toBe('PAYMENT_INVOICE_IN_PROGRESS');

    // Se recupera F2 (mismo CAE) y se emite su nota de crédito: la marca deja de bloquear.
    const f2 = await prisma.baseClient.comprobante.create({
      data: { ...base, cae: 'CAE-F2', paymentId: p.id, type: 'FacturaC', cbteTipo: 11, numero: 2 },
    });
    // La recuperación del intento (reintentar su conciliación) lo deja autorizado y con su comprobante.
    await prisma.baseClient.emissionAttempt.update({ where: { id: f2Attempt.id }, data: { status: 'Autorizado', comprobanteId: f2.id } });
    await prisma.baseClient.comprobante.create({ data: { ...base, cae: '3', type: 'NotaCreditoC', cbteTipo: 13, numero: 2, originalComprobanteId: f2.id } });
    await voidPayment(token, jan.id, p.id).expect(200);

    // Otra marca autorizada sin comprobante: solo un Admin la libera, con motivo, y queda auditado.
    const p2 = (await pay(token, jan.id, { amount: '40000' }).expect(200)).body.registeredPayment;
    // Con el CAE pedido hace horas y sin respuesta (la emisión ya no puede estar viva): ese sí se libera.
    const f3 = await unsaved(p2.id, null, 3, 'f3', 'EnCurso');
    const release = (t: string, body: object) => post(t, `/invoices/emission-attempts/${f3.id}/release`, body);
    await release(tokens[UserRole.Liquidaciones], { reason: 'verificado en ARCA' }).expect(403);
    // B1: un intento autorizado y sin guardar tiene un CAE real: no se libera, se reintenta o se guarda.
    const authorizedNotSaved = await unsaved(p2.id, 'CAE-F4', 4, 'f4');
    expect((await post(token, `/invoices/emission-attempts/${authorizedNotSaved.id}/release`, { reason: 'verificado en ARCA' }).expect(409)).body.error).toBe('ATTEMPT_AUTHORIZED_NOT_SAVED');
    await prisma.baseClient.emissionAttempt.delete({ where: { id: authorizedNotSaved.id } });
    expect((await release(token, {}).expect(400)).body.error).toBe('REASON_REQUIRED');
    expect((await release(token, { reason: 'verificado en ARCA: no existe el comprobante' }).expect(201)).body).toMatchObject({ released: 1 });
    const audit = await prisma.baseClient.auditLog.findFirst({
      where: { entity: 'Payment', entityId: p2.id, changes: { path: ['operation'], equals: 'emission-attempt-release' } },
    });
    expect((audit?.changes as any).reason).toBe('verificado en ARCA: no existe el comprobante');
    // La liberación guarda el CAE y el número de la emisión.
    expect((audit?.changes as any).emission).toEqual({ cae: null, cbteTipo: 11, puntoDeVenta: 1, numero: 3 });
    await voidPayment(token, jan.id, p2.id).expect(200);
    // La anulación deja constancia de que ese cobro tuvo una marca liberada.
    const voidAudit = await prisma.baseClient.auditLog.findFirst({
      where: { entity: 'Payment', entityId: p2.id, changes: { path: ['operation'], equals: 'payment.void' } },
    });
    expect((voidAudit?.changes as any).releasedInvoicingClaims).toEqual([
      expect.objectContaining({ reason: 'verificado en ARCA: no existe el comprobante', emissions: [{ cae: null, cbteTipo: 11, puntoDeVenta: 1, numero: 3 }] }),
    ]);
    expect((await release(token, { reason: 'otra vez' }).expect(409)).body.error).toBe('ATTEMPT_ALREADY_RESOLVED');
  });

  it('CP-1888 (N4) — factura de la inmobiliaria por POST /invoices/emit: con el cobro anulado responde 409; emitida, bloquea la anulación; a la vez, nunca las dos', async () => {
    const { token, tenantId } = await agency('emitir');
    const { contract } = await contractWithLessors(token);
    const issuer = (
      await post(token, '/invoices/issuers', { cuit: '20111111112', businessName: 'Inmobiliaria de prueba', fiscalCondition: 'Monotributista' }).expect(201)
    ).body;
    await post(token, `/invoices/issuers/${issuer.id}/pdv`, { number: 1 }).expect(201);
    const emit = (paymentId: string) =>
      post(token, '/invoices/emit', {
        issuerId: issuer.id,
        ptoVta: 1,
        cbteTipo: 11,
        concepto: 2,
        cbteFch: new Date().toISOString().slice(0, 10),
        receptor: { docTipo: 99, docNro: '0', businessName: 'Ines Inquilina', fiscalCondition: 'ConsumidorFinal', condicionIVAReceptorId: 5 },
        impTotal: '100000.00',
        impNeto: '100000.00',
        fchServDesde: '2026-01-01',
        fchServHasta: '2026-01-31',
        fchVtoPago: new Date().toISOString().slice(0, 10),
        paymentId,
        description: 'Alquiler 01/2026',
      });
    const jan = await sent(token, contract.id, 1);
    const voided = (await pay(token, jan.id, { amount: '40000' }).expect(200)).body.registeredPayment;
    await voidPayment(token, jan.id, voided.id).expect(200);
    expect((await emit(voided.id).expect(409)).body.error).toBe('PAYMENT_VOIDED');

    const p = (await pay(token, jan.id, { amount: '40000' }).expect(200)).body.registeredPayment;
    await emit(p.id).expect(201);
    expect((await voidPayment(token, jan.id, p.id).expect(409)).body.error).toBe('PAYMENT_HAS_INVOICE');
    expect(await prisma.baseClient.emissionAttempt.count({ where: { paymentId: p.id, status: { in: ['EnCurso', 'SinGuardar'] } } })).toBe(0);

    // Carrera real: emisión y anulación del mismo cobro a la vez. O se factura y no se anula, o se
    // anula y no se factura; nunca un comprobante sobre un cobro anulado.
    const feb = await sent(token, contract.id, 2);
    const r = (await pay(token, feb.id, { amount: '40000', paidAt: '2026-02-08' }).expect(200)).body.registeredPayment;
    const [emitted, voiding] = await Promise.all([emit(r.id), voidPayment(token, feb.id, r.id)]);
    const final = await prisma.baseClient.payment.findFirst({ where: { id: r.id }, include: { comprobantes: true } });
    if (voiding.status === 200) {
      // Si la anulación ganó, la emisión responde 409: o ni empezó, o ARCA ya había autorizado y el
      // comprobante quedó marcado «requiere nota de crédito» (DEF-435). Nunca uno vigente sin marcar.
      expect(emitted.status).toBe(409);
      expect(final?.voidedAt).toBeTruthy();
      expect((final?.comprobantes ?? []).filter((c: any) => !c.requiresCreditNote)).toHaveLength(0);
    } else {
      expect(['PAYMENT_INVOICE_IN_PROGRESS', 'PAYMENT_HAS_INVOICE']).toContain(voiding.body.error);
      expect(emitted.status).toBe(201);
      expect(final?.voidedAt).toBeNull();
      expect(final?.comprobantes).toHaveLength(1);
    }
    expect(await prisma.baseClient.emissionAttempt.count({ where: { paymentId: r.id, status: { in: ['EnCurso', 'SinGuardar'] } } })).toBe(0);
  });

  it('CP-1893 — reintentar con la clave de un cobro anulado responde 409 PAYMENT_VOIDED; con clave nueva se registra', async () => {
    const { token } = await agency('clave-anulada');
    const { contract } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const key = '0c3f2a1b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
    const first = (await pay(token, jan.id, { amount: '1000', clientRequestId: key }).expect(200)).body.registeredPayment;
    await voidPayment(token, jan.id, first.id).expect(200);
    const retry = await pay(token, jan.id, { amount: '1000', clientRequestId: key }).expect(409);
    expect(retry.body).toMatchObject({ error: 'PAYMENT_VOIDED', paymentId: first.id });
    const again = (await pay(token, jan.id, { amount: '1000', clientRequestId: '5d6e7f80-91a2-4b3c-8d4e-5f6a7b8c9d0e' }).expect(200)).body;
    expect(again.registeredPayment.id).not.toBe(first.id);
    expect(again.idempotentReplay).toBeUndefined();
  });

  it('CP-1894 — aprobar en lote no aprueba una liquidación con descuentos mayores que el subtotal: se aprueba desde el detalle', async () => {
    const { token } = await agency('lote-excedente');
    const { contract } = await contractWithLessors(token);
    await post(token, '/liquidaciones/generate', { month: 1, year: 2026 }).expect(201);
    const jan = ((await get(token, `/liquidaciones?contractId=${contract.id}&limit=100`).expect(200)).body.items as any[])[0];
    await post(token, `/liquidaciones/${jan.id}/line-items`, { type: 'Descuento', description: 'Bonificación', amount: '120000' }).expect(201);
    const res = await post(token, '/liquidaciones/bulk-approve', { ids: [jan.id] });
    expect(res.body).toMatchObject({ processed: 0, failed: 1, failures: [{ id: jan.id, error: 'BULK_DISCOUNT_EXCESS' }] });
    expect((await get(token, `/liquidaciones/${jan.id}`).expect(200)).body.status).toBe('Borrador');
    await confirmRent(token, jan.id);
    for (const status of ['Revision', 'Aprobada']) await post(token, `/liquidaciones/${jan.id}/transition`, { status }).expect(200);
  });

  it('CP-2519 — un locador eliminado se nombra en la anulación, marcado, no como un id', async () => {
    const { token } = await agency('locador-eliminado');
    const { contract, a } = await contractWithLessors(token);
    const jan = await sent(token, contract.id, 1);
    const p = (await pay(token, jan.id, { amount: '100000', inCustody: true }).expect(200)).body.registeredPayment;
    const custody = (await get(token, '/financial-accounts').expect(200)).body.items.find((x: any) => x.kind === 'Custodia' && x.ownerPersonId === a);
    await post(token, `/custody/${custody.id}/deliver`, { date: '2026-01-20', amount: '1000' }).expect(200);
    await prisma.baseClient.person.update({ where: { id: a }, data: { deletedAt: new Date() } });
    const blocked = await voidPayment(token, jan.id, p.id).expect(409);
    expect(blocked.body.delivered).toEqual([expect.objectContaining({ personId: a, name: 'Ana Locadora', deleted: true })]);
  });
});

