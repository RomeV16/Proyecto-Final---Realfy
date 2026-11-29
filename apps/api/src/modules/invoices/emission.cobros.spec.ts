/**
 * Una emisión sobre un cobro, con los intentos de emisión como única fuente de verdad: una sola emisión viva por cobro, el
 * cobro se bloquea y se relee al reservar y al guardar, «pedido» queda anotado antes de pedir el CAE, el plazo total deja un
 * resultado desconocido que se resuelve solo y nunca se da por abandonada una emisión que pudo pedir el CAE.
 * CP-1872, CP-2500, CP-2504, CP-2509, CP-2515 (H1 y H2) y CP-2630.
 */
import { FiscalCondition, todayInAR } from '@realfy/shared';
import { ISSUER_ID, TENANT, buildInvoicesHarness } from './invoices.testing';
import { emissionMaxLifetimeMs, invoicingTimings } from './payment-invoice-guard';

const TODAY = todayInAR().toISOString().slice(0, 10);
const PAYMENT_ID = '11111111-1111-4111-8111-111111111113';
const KEY = '9a1f3b0e-6a52-4f0c-9d43-0c1f4f4f9a41';
const KEY2 = '9a1f3b0e-6a52-4f0c-9d43-0c1f4f4f9a42';

const RECEPTOR = {
  docTipo: 80,
  docNro: '30000000015',
  businessName: 'Cliente SA',
  fiscalCondition: FiscalCondition.ResponsableInscripto,
  condicionIVAReceptorId: 1,
};
const facturaA = (overrides: Record<string, unknown> = {}): any => ({
  issuerId: ISSUER_ID,
  ptoVta: 1,
  cbteTipo: 1,
  concepto: 1,
  cbteFch: TODAY,
  receptor: RECEPTOR,
  impTotal: '1210.00',
  impNeto: '1000.00',
  impIVA: '210.00',
  impTotConc: '0.00',
  impOpEx: '0.00',
  impTrib: '0.00',
  monId: 'PES',
  monCotiz: '1',
  iva: [{ id: 5, baseImp: '1000.00', importe: '210.00' }],
  paymentId: PAYMENT_ID,
  ...overrides,
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('emisión sobre un cobro', () => {
  const savedTimings = { ...invoicingTimings };
  const savedMargin = process.env['ARCA_RECONCILE_MARGIN_MS'];
  beforeEach(() => {
    delete process.env['ARCA_MOCK'];
    process.env['ARCA_RECONCILE_MARGIN_MS'] = '0';
  });
  afterEach(() => {
    Object.assign(invoicingTimings, savedTimings);
    if (savedMargin === undefined) delete process.env['ARCA_RECONCILE_MARGIN_MS'];
    else process.env['ARCA_RECONCILE_MARGIN_MS'] = savedMargin;
  });

  async function setup() {
    const harness = await buildInvoicesHarness();
    harness.fake.tables['payment'].push({ id: PAYMENT_ID, tenantId: TENANT, voidedAt: null });
    return harness;
  }

  it('CP-1872 — un cobro vigente deja su intento con su cobro; anulado es un 409 sin llamar a ARCA; inexistente, un 404', async () => {
    const { service, attempts, arca, fake } = await setup();
    await service.emitFromDto(facturaA({ clientRequestId: KEY }));
    expect(attempts()[0]).toMatchObject({ paymentId: PAYMENT_ID, status: 'Autorizado' });

    fake.tables['payment'][0].voidedAt = new Date();
    arca.emit.mockClear();
    await expect(service.emitFromDto(facturaA({ clientRequestId: KEY2 }))).rejects.toMatchObject({ status: 409, response: { error: 'PAYMENT_VOIDED' } });
    expect(arca.emit).not.toHaveBeenCalled();
    await expect(service.emitFromDto(facturaA({ clientRequestId: KEY2, paymentId: '22222222-2222-4222-8222-222222222222' }))).rejects.toMatchObject({
      status: 404,
      response: { error: 'PAYMENT_NOT_FOUND' },
    });
  });

  it('CP-2506 — si el cobro se anula entre la lectura y la reserva, la reserva (con el cobro bloqueado) lo ve: 409 y nada reservado', async () => {
    const { service, emission, attempts, fake } = await setup();
    const original = emission.reserve.bind(emission);
    jest.spyOn(emission, 'reserve').mockImplementationOnce(async (args) => {
      fake.tables['payment'][0].voidedAt = new Date(); // la anulación gana la carrera
      return original(args);
    });
    await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toMatchObject({ status: 409, response: { error: 'PAYMENT_VOIDED' } });
    expect(attempts()).toHaveLength(0);
  });

  it('CP-2510 y CP-2504 — una sola emisión viva por cobro: otra responde 409 enseguida mientras la primera espera a ARCA; una reserva abandonada no frena', async () => {
    const { service, arca, attempts } = await setup();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const original = arca.emit.getMockImplementation()!;
    arca.emit.mockImplementationOnce(async (...args: any[]) => {
      await (args[5] as any)?.beforeCae?.();
      await gate;
      return (original as any)(...args);
    });
    const first = service.emitFromDto(facturaA({ clientRequestId: KEY }));
    await sleep(60);
    expect(attempts()[0]).toMatchObject({ status: 'EnCurso', sentAt: expect.any(Date) });
    await expect(service.emitFromDto(facturaA({ clientRequestId: KEY2 }))).rejects.toMatchObject({
      status: 409,
      response: { error: 'PAYMENT_INVOICE_IN_PROGRESS' },
    });
    release();
    await expect(first).resolves.toMatchObject({ comprobante: { numero: 1 } });

    // Una reserva que nunca pidió el CAE y ya pasó su vigencia no frena a las demás.
    attempts()[0].status = 'EnCurso';
    attempts()[0].sentAt = null;
    attempts()[0].reservedAt = new Date(Date.now() - 20 * 60_000);
    attempts()[0].comprobanteId = null;
    await expect(service.emitFromDto(facturaA({ clientRequestId: KEY2 }))).rejects.not.toMatchObject({ response: { error: 'PAYMENT_INVOICE_IN_PROGRESS' } });
  });

  it('CP-2500 — si el cobro se anula mientras ARCA autoriza, el comprobante se guarda marcado «requiere nota de crédito» y la emisión responde 409', async () => {
    const { service, arca, fake, comprobantes, audit } = await setup();
    const original = arca.emit.getMockImplementation()!;
    arca.emit.mockImplementationOnce(async (...args: any[]) => {
      const answer = await (original as any)(...args);
      fake.tables['payment'][0].voidedAt = new Date(); // se anuló mientras ARCA respondía
      return answer;
    });
    await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toMatchObject({
      status: 409,
      response: { error: 'PAYMENT_VOIDED_DURING_INVOICING', comprobanteId: expect.any(String) },
    });
    expect(comprobantes()).toHaveLength(1);
    expect(comprobantes()[0]).toMatchObject({ requiresCreditNote: true, paymentId: PAYMENT_ID });
    expect(audit.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ metadata: expect.objectContaining({ operation: 'comprobante.requires-credit-note' }) }));
    expect(fake.tables['notification'].some((n) => n.entityType === 'Comprobante')).toBe(true);
  });

  it('CP-2630 — antes de pedir el CAE queda anotado en el intento que se pidió; si no se puede anotar, el CAE no se pide', async () => {
    const { service, arca, attempts, emission, authorized } = await setup();
    let atCall: unknown;
    const original = arca.emit.getMockImplementation()!;
    arca.emit.mockImplementationOnce(async (...args: any[]) => {
      const result = await (original as any)(...args);
      atCall = attempts()[0].sentAt;
      return result;
    });
    await service.emitFromDto(facturaA({ clientRequestId: KEY }));
    expect(atCall).toBeInstanceOf(Date);

    const second = await setup();
    jest.spyOn(second.emission, 'markSent').mockRejectedValue(new Error('la base no responde'));
    await expect(second.service.emitFromDto(facturaA({ clientRequestId: KEY2 }))).rejects.toMatchObject({
      status: 422,
      response: { error: 'CAE_REQUEST_NOT_RECORDED' },
    });
    expect([...second.authorized.values()].every((m) => m.size === 0)).toBe(true); // ARCA no autorizó nada
    expect(second.attempts()[0].status).toBe('Liberado');
    void [emission, authorized];
  });

  it('CP-2515 (H2) — fuera de la ventana de inicio no se llama a ARCA: el intento se libera y se pide volver a intentar', async () => {
    invoicingTimings.startWindowMs = 0;
    const { service, arca, attempts } = await setup();
    const reserve = jest.spyOn((service as any).emission, 'reserve');
    reserve.mockImplementationOnce(async (args: any) => {
      const result = await (reserve.getMockImplementation() as any)?.(args);
      return result;
    });
    reserve.mockRestore();
    // La ventana es 0: apenas pasa un milisegundo desde la reserva ya está vencida.
    const original = (service as any).emission.reserve.bind((service as any).emission);
    jest.spyOn((service as any).emission, 'reserve').mockImplementationOnce(async (args: any) => {
      const reserved = await original(args);
      await sleep(5);
      return reserved;
    });
    await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toMatchObject({
      status: 422,
      response: { error: 'INVOICING_CLAIM_EXPIRING' },
    });
    expect(arca.emit).not.toHaveBeenCalled();
    expect(attempts()[0].status).toBe('Liberado');
  });

  it('CP-2515 (H1) — ARCA responde con CAE después del plazo total: el usuario recibe «resultado desconocido», el comprobante se guarda solo y se avisa', async () => {
    invoicingTimings.totalMs = 40;
    const { service, arca, attempts, comprobantes, fake } = await setup();
    const original = arca.emit.getMockImplementation()!;
    arca.emit.mockImplementationOnce(async (...args: any[]) => {
      const answer = await (original as any)(...args); // ARCA ya autorizó; la respuesta se demora
      await sleep(150);
      return answer;
    });
    await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toMatchObject({
      status: 422,
      response: { error: 'ARCA_RESULT_PENDING', message: expect.stringContaining('lo resuelve solo') },
    });
    expect(attempts()[0]).toMatchObject({ status: 'EnCurso', lastError: expect.stringContaining('did not answer') });
    await sleep(400);
    expect(comprobantes()).toHaveLength(1);
    expect(attempts()[0].status).toBe('Autorizado');
    expect(fake.tables['notification'].some((n) => n.entityType === 'EmissionAttempt' && n.entityId === attempts()[0].id)).toBe(true);
  });

  it('CP-2515 — si la llamada que venció el plazo termina en rechazo, el intento se libera', async () => {
    invoicingTimings.totalMs = 40;
    const { service, arca, attempts } = await setup();
    arca.emit.mockImplementationOnce(async (...args: any[]) => {
      await (args[5] as any)?.beforeCae?.();
      await sleep(120);
      throw Object.assign(new Error('AFIP WSFEv1 error 10015: rechazado'), { afipRejected: true, afipCode: '10015' });
    });
    await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toMatchObject({ status: 422, response: { error: 'ARCA_RESULT_PENDING' } });
    await sleep(300);
    expect(attempts()[0].status).toBe('Liberado');
  });

  it('CP-2509 — un Admin no libera un intento que pudo pedir el CAE hace menos que la vida de una emisión; pasada, sí, con motivo y auditoría', async () => {
    const { service, arca, attempts, emission, audit } = await setup();
    arca.emit.mockImplementationOnce(async (...args: any[]) => {
      await (args[5] as any)?.beforeCae?.();
      throw new Error('WSFEv1 request timed out'); // pidió el CAE y no hubo respuesta
    });
    await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toMatchObject({ status: 504 });
    const id = attempts()[0].id;
    await expect(emission.releaseUnresolved(TENANT, id, 'verificado en ARCA', 'user-1')).rejects.toMatchObject({
      status: 409,
      response: { error: 'PAYMENT_INVOICE_IN_PROGRESS' },
    });
    attempts()[0].sentAt = new Date(Date.now() - emissionMaxLifetimeMs() - 1000);
    attempts()[0].reservedAt = new Date(Date.now() - emissionMaxLifetimeMs() - 2000);
    await expect(emission.releaseUnresolved(TENANT, id, 'verificado en ARCA: no existe', 'user-1')).resolves.toMatchObject({ released: 1 });
    expect(attempts()[0].status).toBe('Liberado');
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ entity: 'Payment', entityId: PAYMENT_ID, metadata: expect.objectContaining({ operation: 'emission-attempt-release', reason: 'verificado en ARCA: no existe' }) }),
    );
    await expect(emission.releaseUnresolved(TENANT, id, 'otra vez', 'user-1')).rejects.toMatchObject({ response: { error: 'ATTEMPT_ALREADY_RESOLVED' } });
  });
});
