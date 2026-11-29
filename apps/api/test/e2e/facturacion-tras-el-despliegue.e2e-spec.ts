import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';
import { resetAfipMock } from '../../src/modules/invoices/arca/__mocks__/afip-mock';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { PaymentVoidService } from '../../src/modules/liquidaciones/payment-void.service';
import { EmissionService } from '../../src/modules/invoices/emission.service';
import { PersonRole, PropertyType, ContractType, ContractStatus, AdjustmentType, AdjustmentPeriod, todayInAR } from '@realfy/shared';

const PASSWORD = 'Password123!';
const TODAY = todayInAR().toISOString().slice(0, 10);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Barrera: la anulación se detiene ahí (con el cobro bloqueado) hasta que la prueba la suelta. */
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
  return { reached, wait: async () => { reach(); await opened; }, open: () => release() };
}

const RECEPTOR = { docTipo: 99, docNro: '0', businessName: 'Ines Inquilina', fiscalCondition: 'ConsumidorFinal', condicionIVAReceptorId: 5 };

/**
 * Lo que apareció al desplegar la facturación en demo y probarla por HTTP en modo simulado (DEF-530 a DEF-536): un cobro
 * con su factura acreditada solo en parte, «Anular» repetido con la misma clave, la vista previa de una nota por más de lo
 * pendiente, la auditoría de un reintento y las sumas del panel fiscal y de los reportes. Todo con el simulador de ARCA
 * y por los mismos endpoints que usa la web.
 */
describe('Facturación después del despliegue (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const previousArcaMock = process.env['ARCA_MOCK'];

  /** Barrera de la anulación: justo DESPUÉS de leer los comprobantes del cobro (y decidir), con el cobro bloqueado. */
  let voidGate: Gate | null = null;
  let spy: jest.SpyInstance | undefined;
  /** Cuántos de los próximos guardados del comprobante autorizado fallan antes de entrar (la emisión reintenta tres veces). */
  const faults = { failStore: 0 };
  let persistSpy: jest.SpyInstance | undefined;

  beforeAll(async () => {
    process.env['ARCA_MOCK'] = '1';
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
    const original = (PaymentVoidService.prototype as any).assertNoActiveInvoice;
    spy = jest.spyOn(PaymentVoidService.prototype as any, 'assertNoActiveInvoice').mockImplementation(async function (this: any, ...args: any[]) {
      let outcome: unknown = null;
      try {
        await original.apply(this, args);
      } catch (error) {
        outcome = error;
      }
      const g = voidGate;
      voidGate = null;
      if (g) await g.wait();
      if (outcome) throw outcome;
    });
    const persist = EmissionService.prototype.persistFromAttempt;
    persistSpy = jest.spyOn(EmissionService.prototype, 'persistFromAttempt').mockImplementation(async function (this: EmissionService, ...args: any[]) {
      if (faults.failStore > 0) {
        faults.failStore--;
        throw new Error('la base no responde');
      }
      return (persist as any).apply(this, args);
    });
  });

  afterAll(async () => {
    spy?.mockRestore();
    persistSpy?.mockRestore();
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

  /** Inmobiliaria monotributista con su punto de venta, un contrato de 10000 y su liquidación de enero cobrada entera. */
  async function cobro(tag: string) {
    const admin = await registerUser(app, { email: `admin@${tag}.test`, password: PASSWORD, firstName: 'Admin', lastName: 'Prueba' });
    const token = admin.accessToken as string;
    const tenantId = admin.user.tenantId as string;
    const lessor = (await post(token, '/persons', { firstName: 'Ana', lastName: 'Locadora' }).expect(201)).body.id;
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
        rentAmount: '10000.00',
        rentCurrency: 'ARS',
        adjustmentType: AdjustmentType.IPC,
        adjustmentPeriod: AdjustmentPeriod.Anual,
        guarantees: [],
        persons: [
          { personId: lessor, role: PersonRole.Propietario },
          { personId: tenantPerson, role: PersonRole.Inquilino },
        ],
      }).expect(201)
    ).body;
    await post(token, '/liquidaciones/generate', { month: 1, year: 2026 }).expect(201);
    const list = (await get(token, `/liquidaciones?contractId=${contract.id}&limit=100`).expect(200)).body.items as any[];
    const liq = list.find((l) => new Date(l.period).getUTCMonth() === 0);
    for (const status of ['Revision', 'Aprobada', 'Enviada']) {
      await post(token, `/liquidaciones/${liq.id}/transition`, { status }).expect(200);
    }
    const payment = (await post(token, `/liquidaciones/${liq.id}/payments`, { method: 'Efectivo', paidAt: '2026-01-08', amount: '10000' }).expect(200))
      .body.registeredPayment;
    const issuer = (
      await post(token, '/invoices/issuers', { cuit: '20111111112', businessName: 'Inmobiliaria de prueba', fiscalCondition: 'Monotributista' }).expect(201)
    ).body;
    await post(token, `/invoices/issuers/${issuer.id}/pdv`, { number: 1 }).expect(201);
    return { token, tenantId, liqId: liq.id as string, paymentId: payment.id as string, issuerId: issuer.id as string };
  }

  const service = { fchServDesde: '2026-01-01', fchServHasta: '2026-01-31', fchVtoPago: TODAY };
  const invoiceBody = (issuerId: string, paymentId: string, amount = '10000.00', clientRequestId = randomUUID()) => ({
    clientRequestId,
    issuerId,
    ptoVta: 1,
    cbteTipo: 11,
    concepto: 2,
    cbteFch: TODAY,
    receptor: RECEPTOR,
    impTotal: amount,
    impNeto: amount,
    ...service,
    paymentId,
    description: 'Alquiler 01/2026',
  });
  const noteBody = (issuerId: string, original: { cbteTipo: number; numero: number }, cbteTipo: number, amount: string, clientRequestId = randomUUID()) => ({
    clientRequestId,
    issuerId,
    ptoVta: 1,
    cbteTipo,
    concepto: 2,
    cbteFch: TODAY,
    receptor: RECEPTOR,
    impTotal: amount,
    impNeto: amount,
    impIVA: '0.00',
    ...service,
    cbtesAsoc: [{ tipo: original.cbteTipo, ptoVta: 1, nro: original.numero }],
    description: cbteTipo === 13 ? 'Acreditación' : 'Ajuste',
  });
  const voidPayment = (token: string, liqId: string, paymentId: string) =>
    post(token, `/liquidaciones/${liqId}/payments/${paymentId}/void`, { reason: 'cheque rechazado' });

  async function invoiced(tag: string, amount = '10000.00') {
    const ctx = await cobro(tag);
    const invoice = (await post(ctx.token, '/invoices/emit', invoiceBody(ctx.issuerId, ctx.paymentId, amount)).expect(201)).body;
    return { ...ctx, invoice };
  }

  describe('anulación de un cobro facturado (DEF-530)', () => {
    it('CP-2880 — con la factura acreditada solo en parte el cobro no se anula: 409 PAYMENT_HAS_INVOICE con lo pendiente; «Anular comprobante» y después sí', async () => {
      const { token, liqId, paymentId, issuerId, invoice } = await invoiced('parcial');
      await post(token, '/invoices/emit-nc', noteBody(issuerId, invoice, 13, '3000.00')).expect(201);

      const blocked = await voidPayment(token, liqId, paymentId).expect(409);
      expect(blocked.body.error).toBe('PAYMENT_HAS_INVOICE');
      expect(blocked.body.invoices).toEqual([
        expect.objectContaining({ id: invoice.id, cbteTipo: 11, numero: invoice.numero, currency: 'ARS', total: '10000.00', pending: '7000.00' }),
      ]);
      const stored = await prisma.baseClient.payment.findFirst({ where: { id: paymentId } });
      expect(stored?.voidedAt).toBeNull();

      const rest = await post(token, `/invoices/${invoice.id}/void`, {}).expect(201);
      expect(rest.body.impTotal).toBe('7000');
      await voidPayment(token, liqId, paymentId).expect(200);
    });

    it('CP-2881 — acreditada por completo con dos notas, el cobro se anula', async () => {
      const { token, liqId, paymentId, issuerId, invoice } = await invoiced('dos-notas');
      await post(token, '/invoices/emit-nc', noteBody(issuerId, invoice, 13, '3000.00')).expect(201);
      await post(token, '/invoices/emit-nc', noteBody(issuerId, invoice, 13, '7000.00')).expect(201);
      await voidPayment(token, liqId, paymentId).expect(200);
    });

    it('CP-2882 — una nota de débito posterior vuelve a dejar saldo: queda en el cobro, bloquea la anulación y se anula con su propia nota', async () => {
      const { token, liqId, paymentId, issuerId, invoice } = await invoiced('debito');
      await post(token, `/invoices/${invoice.id}/void`, {}).expect(201);
      const debit = (await post(token, '/invoices/emit', noteBody(issuerId, invoice, 12, '2000.00')).expect(201)).body;
      expect(debit.paymentId).toBe(paymentId);

      const blocked = await voidPayment(token, liqId, paymentId).expect(409);
      expect(blocked.body.error).toBe('PAYMENT_HAS_INVOICE');
      expect(blocked.body.invoices).toEqual([expect.objectContaining({ id: debit.id, cbteTipo: 12, pending: '2000.00' })]);

      const note = (await post(token, `/invoices/${debit.id}/void`, {}).expect(201)).body;
      expect(note.cbteTipo).toBe(13);
      expect(note.originalComprobanteId).toBe(debit.id);
      expect(note.impTotal).toBe('2000');
      await voidPayment(token, liqId, paymentId).expect(200);
    });

    it('CP-2883 — un comprobante de otro ambiente acreditado en parte no cuenta: el cobro se anula', async () => {
      const { token, tenantId, liqId, paymentId, issuerId } = await cobro('otro-ambiente');
      const base = {
        tenantId, issuerId, status: 'Emitido', puntoDeVenta: 1, concepto: 2, docTipo: 99, docNro: '0', receptorName: 'Ines Inquilina',
        receptorFiscalCondition: 'ConsumidorFinal', impNeto: '0.00', impIva: '0.00', impExento: '0.00', currency: 'ARS', cae: '1',
        caeFchVto: new Date('2026-02-01'), environment: 'produccion', cbteFch: new Date('2026-01-08'), emittedAt: new Date(),
      } as any;
      const invoice = await prisma.baseClient.comprobante.create({
        data: { ...base, impTotal: '10000.00', impNeto: '10000.00', paymentId, type: 'FacturaC', cbteTipo: 11, numero: 1 },
      });
      await prisma.baseClient.comprobante.create({
        data: { ...base, impTotal: '3000.00', impNeto: '3000.00', type: 'NotaCreditoC', cbteTipo: 13, numero: 1, originalComprobanteId: invoice.id },
      });
      await voidPayment(token, liqId, paymentId).expect(200);
    });
  });

  describe('anulación y emisión en carrera, con barrera (DEF-530)', () => {
    it('CP-2888 — la anulación decidió «acreditada por completo» y sigue con el cobro bloqueado: una nota de débito sobre la factura espera y ve el cobro anulado; nunca queda un comprobante vigente sin marcar', async () => {
      const { token, liqId, paymentId, issuerId, invoice } = await invoiced('carrera-debito');
      await post(token, `/invoices/${invoice.id}/void`, {}).expect(201);

      const g = gate();
      voidGate = g;
      const voiding = voidPayment(token, liqId, paymentId).then((r) => r);
      await g.reached;
      const debit = post(token, '/invoices/emit', noteBody(issuerId, invoice, 12, '2000.00')).then((r) => r);
      // La nota de débito lleva el cobro: su reserva espera el bloqueo de la anulación (menos que su plazo de 5 s).
      await sleep(1500);
      expect(await prisma.baseClient.comprobante.count({ where: { paymentId, cbteTipo: 12 } })).toBe(0);
      g.open();
      const [v, d] = await Promise.all([voiding, debit]);
      expect(v.status).toBe(200);
      expect(d.status).toBe(409);
      expect(['PAYMENT_VOIDED', 'EMISSION_IN_PROGRESS']).toContain(d.body.error);

      const final = await prisma.baseClient.payment.findFirst({ where: { id: paymentId }, include: { comprobantes: true } });
      expect(final?.voidedAt).toBeTruthy();
      expect((final?.comprobantes ?? []).filter((c: any) => c.cbteTipo === 12)).toHaveLength(0);
      expect(await prisma.baseClient.emissionAttempt.count({ where: { paymentId, status: { in: ['EnCurso', 'SinGuardar'] } } })).toBe(0);
    });

    it('CP-2889 — la anulación leyó la factura acreditada en parte y está detenida: la nota por lo pendiente no espera su bloqueo; la anulación responde 409 y al reintentar se anula', async () => {
      const { token, liqId, paymentId, issuerId, invoice } = await invoiced('carrera-credito');
      await post(token, '/invoices/emit-nc', noteBody(issuerId, invoice, 13, '3000.00')).expect(201);

      const g = gate();
      voidGate = g;
      const voiding = voidPayment(token, liqId, paymentId).then((r) => r);
      await g.reached;
      // Con la anulación detenida (cobro y liquidación bloqueados), la nota de crédito se emite entera: no toma el cobro.
      const rest = await post(token, `/invoices/${invoice.id}/void`, {});
      expect(rest.status).toBe(201);
      g.open();
      const v = await voiding;
      expect(v.status).toBe(409);
      expect(v.body.error).toBe('PAYMENT_HAS_INVOICE');
      expect(v.body.invoices[0].pending).toBe('7000.00');
      expect((await prisma.baseClient.payment.findFirst({ where: { id: paymentId } }))?.voidedAt).toBeNull();

      await voidPayment(token, liqId, paymentId).expect(200);
    });
  });

  it('CP-2907 (DEF-537) — una nota de débito con un cobro distinto del de su comprobante responde 400', async () => {
    const { token, issuerId, invoice } = await invoiced('debito-otro-cobro');
    const res = await post(token, '/invoices/emit', { ...noteBody(issuerId, invoice, 12, '500.00'), paymentId: randomUUID() }).expect(400);
    expect(res.body.error).toBe('DEBIT_NOTE_PAYMENT_MISMATCH');
  });

  it('CP-2908 (DEF-537) — una nota de crédito con el cobro (anulado) de su factura se emite: no toma el cobro y apaga «requiere nota de crédito»', async () => {
    const { token, paymentId, issuerId, invoice } = await invoiced('credito-cobro-anulado');
    // Como queda cuando ARCA autorizó la factura mientras se anulaba el cobro.
    await prisma.baseClient.payment.update({ where: { id: paymentId }, data: { voidedAt: new Date(), voidReason: 'prueba' } });
    await prisma.baseClient.comprobante.update({ where: { id: invoice.id }, data: { requiresCreditNote: true } });
    const note = await post(token, '/invoices/emit-nc', { ...noteBody(issuerId, invoice, 13, '10000.00'), paymentId }).expect(201);
    expect(note.body.originalComprobanteId).toBe(invoice.id);
    expect((await prisma.baseClient.comprobante.findFirst({ where: { id: invoice.id } }))?.requiresCreditNote).toBe(false);
  });

  it('CP-2909 (DEF-533) — «Anular» repetido con la misma clave días después devuelve la nota emitida antes de mirar la fecha', async () => {
    const { token, tenantId, invoice } = await invoiced('anular-tarde');
    const key = randomUUID();
    const first = await post(token, `/invoices/${invoice.id}/void`, { clientRequestId: key }).expect(201);
    // El pedido guardado en el intento queda con una fecha fuera de la ventana de ARCA (como un reintento a los 15 días).
    const attempt = await prisma.baseClient.emissionAttempt.findFirst({ where: { tenantId, clientRequestId: key } });
    const old = new Date(Date.now() - 15 * 86_400_000).toISOString().slice(0, 10);
    const payload = attempt!.payload as any;
    await prisma.baseClient.emissionAttempt.update({
      where: { id: attempt!.id },
      data: { payload: { ...payload, dto: { ...payload.dto, cbteFch: old, fchVtoPago: old } } },
    });
    const again = await post(token, `/invoices/${invoice.id}/void`, { clientRequestId: key }).expect(201);
    expect(again.headers['x-idempotent-replay']).toBe('true');
    expect(again.body.id).toBe(first.body.id);
  });

  it('CP-2884 (DEF-533) — «Anular» repetido con la misma clave devuelve la misma nota como reintento; con otra clave, 409', async () => {
    const { token, invoice } = await invoiced('anular-dos-veces');
    const key = randomUUID();
    const first = await post(token, `/invoices/${invoice.id}/void`, { clientRequestId: key }).expect(201);
    const again = await post(token, `/invoices/${invoice.id}/void`, { clientRequestId: key }).expect(201);
    expect(again.headers['x-idempotent-replay']).toBe('true');
    expect(again.body.id).toBe(first.body.id);
    expect(await prisma.baseClient.comprobante.count({ where: { originalComprobanteId: invoice.id } })).toBe(1);

    const other = await post(token, `/invoices/${invoice.id}/void`, { clientRequestId: randomUUID() }).expect(409);
    expect(other.body.error).toBe('ALREADY_FULLY_CREDITED');
  });

  it('CP-2885 (DEF-534) — la vista previa de una nota por más de lo pendiente responde el mismo 409 que la emisión', async () => {
    const { token, issuerId, invoice } = await invoiced('vista-previa');
    await post(token, '/invoices/emit-nc', noteBody(issuerId, invoice, 13, '3000.00')).expect(201);

    const over = await post(token, '/invoices/preview', noteBody(issuerId, invoice, 13, '8000.00')).expect(409);
    expect(over.body.error).toBe('CREDIT_NOTE_EXCEEDS_ORIGINAL');
    expect(over.body.remaining).toBe('7000.00');
    await post(token, '/invoices/preview', noteBody(issuerId, invoice, 13, '7000.00')).expect(201);
  });

  it('CP-2886 (DEF-535) — el reintento idempotente de una factura no deja otra fila CREATE en la auditoría', async () => {
    const { token, tenantId, issuerId, paymentId } = await cobro('auditoria');
    const body = invoiceBody(issuerId, paymentId);
    const first = await post(token, '/invoices/emit', body).expect(201);
    const again = await post(token, '/invoices/emit', body).expect(201);
    expect(again.headers['x-idempotent-replay']).toBe('true');
    // La fila del interceptor se escribe sin esperar a la respuesta: se le da un momento.
    await new Promise((r) => setTimeout(r, 300));
    const rows = await prisma.baseClient.auditLog.findMany({ where: { tenantId, action: 'CREATE', entity: 'Comprobante', entityId: first.body.id } });
    expect(rows).toHaveLength(1);
  });

  it('CP-2904 (DEF-535) — un reintento que GUARDA el comprobante autorizado deja su única fila de alta; otro reintento no agrega ninguna', async () => {
    const { token, tenantId, issuerId, paymentId } = await cobro('auditoria-guardado');
    const body = invoiceBody(issuerId, paymentId);
    faults.failStore = 3; // ARCA autoriza y el guardado falla las tres veces: el intento queda «autorizado sin guardar»
    const failed = await post(token, '/invoices/emit', body);
    expect(failed.status).toBe(500);
    expect(failed.body.error).toBe('COMPROBANTE_PERSIST_FAILED');
    expect(await prisma.baseClient.comprobante.count({ where: { tenantId } })).toBe(0);

    const saved = await post(token, '/invoices/emit', body).expect(201);
    await new Promise((r) => setTimeout(r, 300));
    const creates = () =>
      prisma.baseClient.auditLog.count({ where: { tenantId, action: 'CREATE', entity: 'Comprobante', entityId: saved.body.id } });
    expect(await creates()).toBe(1);

    const again = await post(token, '/invoices/emit', body).expect(201);
    expect(again.headers['x-idempotent-replay']).toBe('true');
    await new Promise((r) => setTimeout(r, 300));
    expect(await creates()).toBe(1);
  });

  it('CP-2887 (DEF-536) — panel fiscal y reportes: la nota de crédito resta, la de débito suma, por moneda y por ambiente', async () => {
    const { token, liqId, issuerId, invoice } = await invoiced('panel');
    await post(token, `/invoices/${invoice.id}/void`, {}).expect(201);
    const debit = (await post(token, '/invoices/emit', noteBody(issuerId, invoice, 12, '2000.00')).expect(201)).body;

    const fiscal = (await get(token, '/dashboard/fiscal').expect(200)).body;
    expect(fiscal.emissionsLast30d.byIssuer).toEqual([
      expect.objectContaining({
        issuerId,
        currency: 'ARS',
        environment: 'simulado',
        count: 3,
        invoiced: '12000.00',
        credited: '10000.00',
        totalAmount: '2000.00',
      }),
    ]);

    // Cobrado 10000 y facturado neto 2000 (la factura acreditada por completo no cuenta; la nota de débito sí).
    const profitability = (await get(token, '/reports/propertyProfitability?from=2026-01-01&to=2026-01-31').expect(200)).body;
    expect(profitability.totals).toEqual([expect.objectContaining({ moneda: 'ARS', values: expect.objectContaining({ cobrado: '10000.00', facturado: '2000.00' }) })]);
    const cashFlow = (await get(token, '/reports/cashFlow?from=2026-01-01&to=2026-01-31').expect(200)).body;
    expect(cashFlow.totals).toEqual([expect.objectContaining({ moneda: 'ARS', values: expect.objectContaining({ facturado: '2000.00' }) })]);
    void debit;
    void liqId;
  });
});
