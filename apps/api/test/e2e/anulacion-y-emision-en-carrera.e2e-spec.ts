import { INestApplication, InternalServerErrorException } from '@nestjs/common';
import request from 'supertest';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser, createUserDirect, loginUser } from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { InvoicesService } from '../../src/modules/invoices/invoices.service';
import { ArcaService } from '../../src/modules/invoices/arca/arca.service';
import { PaymentVoidService } from '../../src/modules/liquidaciones/payment-void.service';
import { invoicingTimings } from '../../src/modules/invoices/payment-invoice-guard';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import { PersonRole, PropertyType, ContractType, ContractStatus, AdjustmentType, AdjustmentPeriod, FiscalCondition, UserRole } from '@realfy/shared';

/**
 * Emisión de un comprobante sobre un cobro contra su anulación, en cada entrelazado (CP-1885):
 * la emisión se detiene con barreras en cada punto (en ARCA, con la respuesta de ARCA antes de
 * guardar, con el comprobante guardado antes de quitar la marca) y la anulación corre en ese punto,
 * libre o detenida justo después de leer el cobro. El invariante final se mira en la base: nunca un
 * cobro anulado con un comprobante vigente.
 */

interface Gate {
  reached: Promise<void>;
  wait: () => Promise<void>;
  open: () => void;
}
function gate(): Gate {
  let reach!: () => void;
  let release!: () => void;
  const reached = new Promise<void>((r) => (reach = r));
  const opened = new Promise<void>((r) => (release = r));
  return {
    reached,
    wait: async () => {
      reach();
      await opened;
    },
    open: () => release(),
  };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Point = 'enArca' | 'antesDeGuardar' | 'despuesDeGuardar';
const gates: Partial<Record<Point | 'anulacion' | 'respuestaArca', Gate>> = {};
/**
 * `failStore`: el próximo guardado falla antes de intentarlo. `failInsert`: el próximo guardado
 * intenta y la base rechaza cada inserción (queda registrado para recuperarlo).
 */
const faults = { failStore: false, failInsert: false };
/** Espera en la barrera del punto si está puesta (una sola vez por barrera). */
async function at(point: Point | 'anulacion' | 'respuestaArca') {
  const g = gates[point];
  if (!g) return;
  delete gates[point];
  await g.wait();
}

describe('Anulación y emisión de un comprobante en carrera (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const previousArcaMock = process.env['ARCA_MOCK'];
  const spies: jest.SpyInstance[] = [];

  beforeAll(async () => {
    process.env['ARCA_MOCK'] = '1';
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
    const emit = ArcaService.prototype.emit;
    spies.push(
      jest.spyOn(ArcaService.prototype, 'emit').mockImplementation(async function (this: ArcaService, ...args: any[]) {
        await at('enArca');
        const answer = await (emit as any).apply(this, args);
        // ARCA ya autorizó; la respuesta se demora (para pasar el plazo total con el CAE en camino).
        await at('respuestaArca');
        return answer;
      }),
    );
    const persist = (InvoicesService.prototype as any).persistAuthorized;
    spies.push(
      jest.spyOn(InvoicesService.prototype as any, 'persistAuthorized').mockImplementation(async function (this: any, ...args: any[]) {
        await at('antesDeGuardar');
        if (faults.failStore) {
          faults.failStore = false;
          throw new InternalServerErrorException({ errorCode: 'COMPROBANTE_PERSIST_FAILED', message: 'no se pudo guardar' });
        }
        if (faults.failInsert) {
          faults.failInsert = false;
          const [data, result] = args;
          return persist.apply(this, [data, result, async () => Promise.reject(new Error('la base no responde'))]);
        }
        const saved = await persist.apply(this, args);
        await at('despuesDeGuardar');
        return saved;
      }),
    );
    const check = (PaymentVoidService.prototype as any).assertNoInvoicingInProgress;
    spies.push(
      jest.spyOn(PaymentVoidService.prototype as any, 'assertNoInvoicingInProgress').mockImplementation(async function (this: any, ...args: any[]) {
        await at('anulacion');
        return check.apply(this, args);
      }),
    );
  });

  afterAll(async () => {
    for (const s of spies) s.mockRestore();
    await cleanDatabase(prisma);
    await teardownTestApp();
    if (previousArcaMock === undefined) delete process.env['ARCA_MOCK'];
    else process.env['ARCA_MOCK'] = previousArcaMock;
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
  });

  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const get = (token: string, path: string) => http().get(`/api${path}`).set(auth(token));
  const post = (token: string, path: string, body: object = {}) => http().post(`/api${path}`).set(auth(token)).send(body);

  async function setupPayment(tag: string, opts: { otherInvoice?: boolean } = {}) {
    const admin = await registerUser(app, { email: `admin@${tag}.test`, password: 'Password123!', firstName: 'Admin', lastName: 'Prueba' });
    const token = admin.accessToken as string;
    const lessor = (await post(token, '/persons', { firstName: 'Ana', lastName: 'Locadora' }).expect(201)).body.id as string;
    const tenant = (await post(token, '/persons', { firstName: 'Ines', lastName: 'Inquilina' }).expect(201)).body.id;
    await post(token, `/persons/${tenant}/roles`, { role: PersonRole.Inquilino }).expect(201);
    const property = await post(token, '/properties', { title: 'Unidad', type: PropertyType.Departamento }).expect(201);
    const contract = (
      await post(token, '/contracts', {
        propertyId: property.body.id,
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
          { personId: lessor, role: PersonRole.Propietario },
          { personId: tenant, role: PersonRole.Inquilino },
        ],
      }).expect(201)
    ).body;
    const sentLiquidacion = async (month: number) => {
      await post(token, '/liquidaciones/generate', { month, year: 2026 }).expect(201);
      const items = (await get(token, `/liquidaciones?contractId=${contract.id}&limit=10`).expect(200)).body.items as any[];
      const liq = items.find((l) => new Date(l.period).getUTCMonth() + 1 === month);
      for (const status of ['Revision', 'Aprobada', 'Enviada']) await post(token, `/liquidaciones/${liq.id}/transition`, { status }).expect(200);
      return liq;
    };
    const liq = await sentLiquidacion(1);
    const payment = (
      await post(token, `/liquidaciones/${liq.id}/payments`, { amount: '40000', method: 'Efectivo', paidAt: '2026-01-08' }).expect(200)
    ).body.registeredPayment;
    const issuer = (
      await post(token, '/invoices/issuers', { cuit: '20111111112', businessName: 'Inmobiliaria de prueba', fiscalCondition: 'Monotributista' }).expect(201)
    ).body;
    await post(token, `/invoices/issuers/${issuer.id}/pdv`, { number: 1 }).expect(201);
    const emitFor = (paymentId: string, extra: Record<string, unknown> = {}) =>
      post(token, '/invoices/emit', {
        issuerId: issuer.id,
        ptoVta: 1,
        cbteTipo: 11,
        concepto: 2,
        cbteFch: '2026-01-08',
        receptor: { docTipo: 99, docNro: '0', businessName: 'Ines Inquilina', fiscalCondition: 'ConsumidorFinal', condicionIVAReceptorId: 5 },
        impTotal: '40000.00',
        impNeto: '40000.00',
        fchServDesde: '2026-01-01',
        fchServHasta: '2026-01-31',
        fchVtoPago: '2026-01-10',
        paymentId,
        description: 'Alquiler 01/2026',
        ...extra,
      }).then((r) => r);
    const emit = () => emitFor(payment.id);
    if (opts.otherInvoice) {
      // Otro cobro de la misma inmobiliaria ya facturado. El simulador de ARCA devuelve siempre el
      // mismo CAE: es el orden en que el CI encontró la falla (CP-1888).
      const feb = await sentLiquidacion(2);
      const other = (
        await post(token, `/liquidaciones/${feb.id}/payments`, { amount: '30000', method: 'Efectivo', paidAt: '2026-02-08' }).expect(200)
      ).body.registeredPayment;
      expect((await emitFor(other.id)).status).toBe(201);
    }
    const voidIt = () => post(token, `/liquidaciones/${liq.id}/payments/${payment.id}/void`, { reason: 'cheque rechazado' }).then((r) => r);
    return { payment, emit, emitFor, voidIt, token, tenantId: admin.user.tenantId as string, lessor, liq };
  }

  /** Nunca un cobro anulado con un comprobante vigente (emitido y sin nota de crédito emitida). */
  async function invariant(paymentId: string) {
    const p = await prisma.baseClient.payment.findFirst({
      where: { id: paymentId },
      include: { comprobantes: { include: { creditNotes: true } } },
    });
    const active = (p?.comprobantes ?? []).filter(
      (c) => c.status === 'Emitido' && !c.originalComprobanteId && !c.creditNotes.some((n) => n.status === 'Emitido'),
    );
    return {
      voided: Boolean(p?.voidedAt),
      activeInvoices: active.filter((c) => !c.requiresCreditNote).length,
      flagged: active.filter((c) => c.requiresCreditNote).length,
    };
  }

  const cases: [Point, 'libre' | 'detenida', 'sola' | 'con otra factura del mismo CAE'][] = [];
  for (const point of ['enArca', 'antesDeGuardar', 'despuesDeGuardar'] as Point[]) {
    for (const mode of ['libre', 'detenida'] as const) {
      for (const other of ['sola', 'con otra factura del mismo CAE'] as const) cases.push([point, mode, other]);
    }
  }

  it.each(cases)('CP-1885 — emisión detenida %s, anulación %s, %s: nunca las dos', async (point, mode, other) => {
    const { payment, emit, voidIt } = await setupPayment(`${point}-${mode}-${other === 'sola' ? 's' : 'o'}`.toLowerCase(), {
      otherInvoice: other !== 'sola',
    });
    const emissionGate = gate();
    gates[point] = emissionGate;
    const emitting = emit();
    await emissionGate.reached;

    let voiding: Promise<request.Response>;
    if (mode === 'detenida') {
      // La anulación lee el cobro y se detiene; la emisión sigue hasta donde la dejen los bloqueos.
      const voidGate = gate();
      gates.anulacion = voidGate;
      voiding = voidIt();
      await voidGate.reached;
      emissionGate.open();
      await sleep(500);
      voidGate.open();
    } else {
      voiding = voidIt();
      await Promise.race([voiding, sleep(500)]);
      emissionGate.open();
    }
    const [emitted, voided] = await Promise.all([emitting, voiding]);
    delete gates.anulacion;

    const end = await invariant(payment.id);
    expect({ point, mode, other, broken: end.voided && end.activeInvoices > 0 }).toEqual({ point, mode, other, broken: false });
    // Una de las dos gana y la otra lo dice.
    if (voided.status === 200) expect(emitted.status).not.toBe(201);
    if (emitted.status === 201) {
      expect(voided.status).toBe(409);
      expect(['PAYMENT_INVOICE_IN_PROGRESS', 'PAYMENT_HAS_INVOICE']).toContain(voided.body.error);
    }
    expect(await prisma.baseClient.paymentInvoicingClaim.count({ where: { paymentId: payment.id } })).toBe(0);
  });

  const broken = async (paymentId: string) => {
    const end = await invariant(paymentId);
    return end.voided && end.activeInvoices > 0;
  };

  it('CP-2506 — la anulación detenida con el cobro bloqueado y la emisión empezando: la emisión ve el cobro anulado', async () => {
    const { payment, emit, voidIt } = await setupPayment('anulacion-primero');
    const voidGate = gate();
    gates.anulacion = voidGate;
    const voiding = voidIt();
    await voidGate.reached;
    const emitting = emit();
    await sleep(400);
    voidGate.open();
    const [voided, emitted] = await Promise.all([voiding, emitting]);
    expect(voided.status).toBe(200);
    expect(emitted.status).toBe(409);
    expect(emitted.body.error).toBe('PAYMENT_VOIDED');
    expect(await broken(payment.id)).toBe(false);
  });

  it('CP-2507 — si guardar falla después de autorizar, la anulación espera; recuperado el comprobante, la factura vigente la frena y con su nota de crédito pasa', async () => {
    const { payment, emit, voidIt, tenantId } = await setupPayment('fallo-al-guardar');
    faults.failStore = true;
    const failed = await emit();
    expect(failed.status).toBe(500);
    const mark = await prisma.baseClient.paymentInvoicingClaim.findFirstOrThrow({ where: { paymentId: payment.id } });
    expect(mark).toMatchObject({ outcome: 'AutorizadoSinGuardar', cae: '12345678901234' });
    expect(mark.finishedAt).toBeTruthy();
    expect((await voidIt()).body.error).toBe('PAYMENT_INVOICE_IN_PROGRESS');
    // Recuperación: quien administra la base carga el comprobante de esa emisión.
    const issuer = await prisma.baseClient.arcaIssuer.findFirstOrThrow({ where: { tenantId } });
    const base = {
      tenantId,
      issuerId: issuer.id,
      status: 'Emitido',
      concepto: 2,
      docTipo: 99,
      docNro: '0',
      receptorName: 'Ines Inquilina',
      receptorFiscalCondition: 'ConsumidorFinal',
      impTotal: '40000.00',
      impNeto: '40000.00',
      impIva: '0.00',
      impExento: '0.00',
      currency: 'ARS',
      caeFchVto: new Date('2026-02-01'),
      emittedAt: new Date(),
    } as any;
    const recovered = await prisma.baseClient.comprobante.create({
      data: { ...base, paymentId: payment.id, type: 'FacturaC', cbteTipo: mark.cbteTipo!, puntoDeVenta: mark.puntoDeVenta!, numero: mark.numero!, cae: mark.cae! },
    });
    expect((await voidIt()).body.error).toBe('PAYMENT_HAS_INVOICE');
    await prisma.baseClient.comprobante.create({
      data: { ...base, type: 'NotaCreditoC', cbteTipo: 13, puntoDeVenta: 1, numero: 1, cae: '99', originalComprobanteId: recovered.id },
    });
    expect((await voidIt()).status).toBe(200);
    expect(await broken(payment.id)).toBe(false);
  });

  it('CP-2508 — una emisión que supera la vigencia de su marca: la anulación pasa, pero el comprobante queda marcado «requiere nota de crédito» y la emisión responde con un error', async () => {
    const { payment, emit, voidIt } = await setupPayment('vencida');
    const inArca = gate();
    gates.enArca = inArca;
    const emitting = emit();
    await inArca.reached;
    // La marca ya venció mientras ARCA respondía (como con el reloj adelantado).
    await prisma.baseClient.paymentInvoicingClaim.updateMany({ where: { paymentId: payment.id }, data: { startedAt: new Date(Date.now() - 20 * 60_000) } });
    const voided = await voidIt();
    inArca.open();
    const emitted = await emitting;
    expect(voided.status).toBe(200);
    expect(emitted.status).toBe(409);
    expect(emitted.body.error).toBe('PAYMENT_VOIDED_DURING_INVOICING');
    const end = await invariant(payment.id);
    expect(end).toMatchObject({ voided: true, activeInvoices: 0, flagged: 1 });
    const flagged = await prisma.baseClient.comprobante.findFirstOrThrow({ where: { paymentId: payment.id } });
    const audit = await prisma.baseClient.auditLog.findFirst({ where: { entity: 'Comprobante', entityId: flagged.id } });
    expect((audit?.changes as any).operation).toBe('comprobante.requires-credit-note');
    expect(await prisma.baseClient.notification.count({ where: { entityType: 'Comprobante', entityId: flagged.id } })).toBeGreaterThan(0);
  });

  it('CP-2509 — un Admin no libera la marca de una emisión que no terminó (ARCA ya autorizó y falta guardar)', async () => {
    const { payment, emit, voidIt, token } = await setupPayment('liberar-antes');
    const beforeStore = gate();
    gates.antesDeGuardar = beforeStore;
    const emitting = emit();
    await beforeStore.reached;
    const release = await post(token, `/payments/${payment.id}/invoicing-claims/release`, { reason: 'verificado en ARCA' });
    const voided = await voidIt();
    beforeStore.open();
    const emitted = await emitting;
    expect(release.status).toBe(409);
    expect(voided.status).toBe(409);
    expect(emitted.status).toBe(201);
    expect(await broken(payment.id)).toBe(false);
  });

  it('CP-2510 — dos emisiones a la vez sobre el mismo cobro: la segunda responde 409 mientras la primera sigue', async () => {
    const { payment, emit, emitFor } = await setupPayment('dos-emisiones');
    const inArca = gate();
    gates.enArca = inArca;
    const first = emit();
    await inArca.reached;
    const second = await emitFor(payment.id, { clientRequestId: '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d' });
    inArca.open();
    expect((await first).status).toBe(201);
    expect(second.status).toBe(409);
    expect(second.body.error).toBe('PAYMENT_INVOICE_IN_PROGRESS');
    expect(await prisma.baseClient.comprobante.count({ where: { paymentId: payment.id } })).toBe(1);
  });

  it('CP-2511 — facturación por cuenta del locador detenida en ARCA: la anulación responde 409 y el trabajo termina emitido', async () => {
    const { payment, voidIt, token, lessor } = await setupPayment('locador');
    await prisma.baseClient.person.update({ where: { id: lessor }, data: { cuit: '20-12345678-6', fiscalCondition: FiscalCondition.Monotributista } });
    const issuer = (await post(token, `/persons/${lessor}/invoicing-issuer`).expect(201)).body;
    await post(token, `/invoices/issuers/${issuer.id}/pdv`, { number: 1 }).expect(201);
    await prisma.baseClient.arcaIssuer.update({ where: { id: issuer.id }, data: { delegationStatus: 'Active' } });
    const inArca = gate();
    gates.enArca = inArca;
    const invoicing = post(token, `/payments/${payment.id}/invoices`).then((r) => r);
    await inArca.reached;
    const voided = await voidIt();
    inArca.open();
    const done = await invoicing;
    expect(voided.status).toBe(409);
    expect(voided.body.error).toBe('PAYMENT_INVOICE_IN_PROGRESS');
    expect(done.status).toBe(200);
    expect(done.body.results[0]).toMatchObject({ status: 'Emitido' });
    expect(await broken(payment.id)).toBe(false);
  });

  it('CP-2512 — con el simulador, que repite el CAE: una factura anterior del mismo cobro anulada por nota de crédito no resuelve la marca de la nueva', async () => {
    const { payment, emit, voidIt } = await setupPayment('nota-previa');
    const f1 = await emit();
    expect(f1.status).toBe(201);
    // Su nota de crédito (la anulación de F1): F1 deja de estar vigente y tiene el CAE que el simulador repite.
    const original = await prisma.baseClient.comprobante.findFirstOrThrow({ where: { id: f1.body.id } });
    const { id: _id, createdAt: _c, paymentId: _p, clientRequestId: _k, ...rest } = original as any;
    const copy = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== null));
    await prisma.baseClient.comprobante.create({
      data: { ...copy, type: 'NotaCreditoC', cbteTipo: 13, numero: 1, cae: '99999999999999', originalComprobanteId: original.id } as any,
    });
    const beforeStore = gate();
    gates.antesDeGuardar = beforeStore;
    const f2 = emit();
    await beforeStore.reached;
    const voided = await voidIt();
    beforeStore.open();
    const emitted = await f2;
    expect(voided.status).toBe(409);
    expect(voided.body.error).toBe('PAYMENT_INVOICE_IN_PROGRESS');
    expect(emitted.status).toBe(201);
    expect(await broken(payment.id)).toBe(false);
  });

  const waitFor = async (check: () => Promise<boolean>, ms = 5000) => {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      if (await check()) return true;
      await sleep(50);
    }
    return false;
  };

  it('CP-2514 (H1) — ARCA responde con CAE después del plazo total: el comprobante se guarda solo, la marca se resuelve y una liberación entre medio se rechaza', async () => {
    const { payment, emit, voidIt, token } = await setupPayment('cae-tarde');
    const saved = { ...invoicingTimings };
    Object.assign(invoicingTimings, { totalMs: 400 });
    try {
      const slowAnswer = gate();
      gates.respuestaArca = slowAnswer;
      const emitted = await emit();
      expect(emitted.status).toBe(422);
      // Entre el vencimiento y la respuesta, un Admin no puede liberar la marca ni se anula el cobro.
      const release = await post(token, `/payments/${payment.id}/invoicing-claims/release`, { reason: 'verificado en ARCA' });
      expect(release.status).toBe(409);
      const voided = await voidIt();
      expect(voided.status).toBe(409);
      expect(voided.body.error).toBe('PAYMENT_INVOICE_RESULT_UNKNOWN');
      // Vence el plazo con el CAE en camino: «resultado desconocido», la llamada sigue y la marca no termina.
      expect(emitted.body.message).toContain('lo resuelve solo');
      const mark = await prisma.baseClient.paymentInvoicingClaim.findFirstOrThrow({ where: { paymentId: payment.id } });
      expect(mark).toMatchObject({ outcome: 'Desconocido', finishedAt: null });

      slowAnswer.open();
      expect(await waitFor(async () => (await prisma.baseClient.comprobante.count({ where: { paymentId: payment.id } })) === 1)).toBe(true);
      expect(await waitFor(async () => (await prisma.baseClient.paymentInvoicingClaim.count({ where: { paymentId: payment.id } })) === 0)).toBe(true);
      const stored = await prisma.baseClient.comprobante.findFirstOrThrow({ where: { paymentId: payment.id } });
      expect(stored).toMatchObject({ cae: '12345678901234', requiresCreditNote: false });
      expect(await prisma.baseClient.notification.count({ where: { entityType: 'PaymentInvoicingClaim', entityId: mark.id } })).toBeGreaterThan(0);
      expect((await voidIt()).body.error).toBe('PAYMENT_HAS_INVOICE');
      expect(await broken(payment.id)).toBe(false);
    } finally {
      Object.assign(invoicingTimings, saved);
    }
  });

  it('CP-2516 — una marca «desconocido» que ya no se resuelve sola: la anulación responde su propio código, se avisa una sola vez y un Admin la libera', async () => {
    const { payment, voidIt, token, tenantId } = await setupPayment('desconocida');
    const mark = await prisma.baseClient.paymentInvoicingClaim.create({
      data: { tenantId, paymentId: payment.id, startedAt: new Date(Date.now() - 60 * 60_000), outcome: 'Desconocido' },
    });
    const first = await voidIt();
    expect(first.status).toBe(409);
    expect(first.body).toMatchObject({ error: 'PAYMENT_INVOICE_RESULT_UNKNOWN', stuck: true, claimId: mark.id });
    expect(first.body.message).toContain('verificá en ARCA');
    const notices = () => prisma.baseClient.notification.count({ where: { entityType: 'PaymentInvoicingClaim', entityId: mark.id } });
    const sent = await notices();
    expect(sent).toBeGreaterThan(0);
    await voidIt();
    expect(await notices()).toBe(sent);
    await post(token, `/payments/${payment.id}/invoicing-claims/release`, { reason: 'verificado en ARCA: no existe' }).expect(200);
    expect((await voidIt()).status).toBe(200);
  });

  it('CP-2517 — el comprobante marcado «requiere nota de crédito» deja de estarlo al emitir la nota que lo anula por completo; la auditoría lleva el usuario', async () => {
    const { payment, emit, voidIt, token } = await setupPayment('apagar-marca');
    const inArca = gate();
    gates.enArca = inArca;
    const emitting = emit();
    await inArca.reached;
    await prisma.baseClient.paymentInvoicingClaim.updateMany({ where: { paymentId: payment.id }, data: { startedAt: new Date(Date.now() - 20 * 60_000) } });
    expect((await voidIt()).status).toBe(200);
    inArca.open();
    expect((await emitting).body.error).toBe('PAYMENT_VOIDED_DURING_INVOICING');
    const flagged = await prisma.baseClient.comprobante.findFirstOrThrow({ where: { paymentId: payment.id } });
    expect(flagged.requiresCreditNote).toBe(true);
    const audit = await prisma.baseClient.auditLog.findFirst({ where: { entity: 'Comprobante', entityId: flagged.id } });
    expect(audit?.userId).toBeTruthy();

    const nc = await post(token, `/invoices/${flagged.id}/void`, {});
    expect([200, 201]).toContain(nc.status);
    expect((await prisma.baseClient.comprobante.findFirstOrThrow({ where: { id: flagged.id } })).requiresCreditNote).toBe(false);
    expect(await broken(payment.id)).toBe(false);
  });

  it('CP-2518 — el comprobante autorizado que no se pudo guardar se recupera por el camino que revisa el cobro, no por SQL', async () => {
    const { payment, emit, voidIt, token, tenantId } = await setupPayment('recuperar');
    faults.failInsert = true;
    expect((await emit()).status).toBe(500);
    const mark = await prisma.baseClient.paymentInvoicingClaim.findFirstOrThrow({ where: { paymentId: payment.id } });
    expect(mark.outcome).toBe('AutorizadoSinGuardar');
    expect((await voidIt()).body.error).toBe('PAYMENT_INVOICE_IN_PROGRESS');
    await createUserDirect(prisma, tenantId, { email: 'liq@recuperar.test', password: 'Password123!', role: UserRole.Liquidaciones });
    const liq = (await loginUser(app, 'liq@recuperar.test', 'Password123!')).accessToken;
    await post(liq, `/payments/${payment.id}/invoicing-claims/recover`, { reason: 'recuperar' }).expect(403);
    const recovered = (await post(token, `/payments/${payment.id}/invoicing-claims/recover`, { reason: 'el CAE existe en ARCA' }).expect(200)).body;
    expect(recovered).toMatchObject({ requiresCreditNote: false });
    const stored = await prisma.baseClient.comprobante.findFirstOrThrow({ where: { id: recovered.comprobanteId } });
    expect(stored).toMatchObject({ paymentId: payment.id, cae: mark.cae, numero: mark.numero });
    expect(await prisma.baseClient.paymentInvoicingClaim.count({ where: { paymentId: payment.id } })).toBe(0);
    expect((await voidIt()).body.error).toBe('PAYMENT_HAS_INVOICE');
    const audit = await prisma.baseClient.auditLog.findFirst({
      where: { entity: 'Payment', entityId: payment.id, changes: { path: ['operation'], equals: 'payment.invoicing-claim.recover' } },
    });
    expect((audit?.changes as any).reason).toBe('el CAE existe en ARCA');
    // Una segunda recuperación sobre lo ya recuperado: 409 claro, no un error de clave repetida (DEF-461).
    expect((await post(token, `/payments/${payment.id}/invoicing-claims/recover`, { reason: 'otra vez' }).expect(409)).body.error).toBe(
      'ALREADY_RECOVERED',
    );
  });

  it('CP-2635 (M1) — la emisión pide el CAE y el proceso muere: la marca nunca se da por abandonada y, al arrancar, se resuelve sola con lo que ARCA tiene', async () => {
    const { payment, emit, emitFor, voidIt } = await setupPayment('reinicio');
    // El plazo total (3 minutos) no llega a vencer durante la prueba: nada del proceso «muerto» corre.
    const dead = gate();
    gates.respuestaArca = dead;
    // ARCA autorizó, pero la respuesta nunca vuelve mientras dura la prueba: el proceso murió.
    const ghost = emit();
    try {
      await dead.reached;
      // 15 minutos y más después (reloj adelantado).
      const later = new Date(Date.now() - 20 * 60_000);
      await prisma.baseClient.paymentInvoicingClaim.updateMany({ where: { paymentId: payment.id }, data: { startedAt: later } });

      const voided = await voidIt();
      expect(voided.status).toBe(409);
      expect(voided.body).toMatchObject({ error: 'PAYMENT_INVOICE_RESULT_UNKNOWN', stuck: true });
      const second = await emitFor(payment.id, { clientRequestId: '7a6b5c4d-3e2f-4a1b-8c9d-0e1f2a3b4c5e' });
      expect(second.status).toBe(409);
      expect(second.body.error).toBe('PAYMENT_INVOICE_IN_PROGRESS');
      const mark = await prisma.baseClient.paymentInvoicingClaim.findFirstOrThrow({ where: { paymentId: payment.id } });
      expect(mark.caeRequestedAt).toBeTruthy();
      expect(mark).toMatchObject({ finishedAt: null, authorizedAt: null, cbteTipo: 11, puntoDeVenta: 1 });
      expect(mark.numero).not.toBeNull();

      // Reinicio: un módulo nuevo arranca y resuelve sola la emisión (en simulado, contra la base).
      const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
      const restarted = moduleFixture.createNestApplication({ rawBody: true });
      restarted.setGlobalPrefix('api');
      await restarted.init();
      await restarted.close();

      const stored = await prisma.baseClient.comprobante.findFirstOrThrow({ where: { paymentId: payment.id } });
      expect(stored).toMatchObject({ cae: '12345678901234', numero: mark.numero, requiresCreditNote: false });
      expect(await prisma.baseClient.paymentInvoicingClaim.count({ where: { paymentId: payment.id } })).toBe(0);
      expect((await voidIt()).body.error).toBe('PAYMENT_HAS_INVOICE');
      expect(await broken(payment.id)).toBe(false);

      // Si la emisión «muerta» igual termina, no guarda un segundo comprobante del mismo CAE.
      delete gates.respuestaArca;
      dead.open();
      await ghost;
      expect(await prisma.baseClient.comprobante.count({ where: { paymentId: payment.id } })).toBe(1);
      expect(await broken(payment.id)).toBe(false);
    } finally {
      delete gates.respuestaArca;
      dead.open();
      await ghost;
    }
  });
});
