/**
 * Tercera revisión de la emisión: intentos simulados, intento propio sin ventana, cobro anulado, comprobantes externos,
 * intento sin guardar que no frena la serie, fecha anterior a la última, sincronización con candado y por tandas,
 * arrendamiento propio y errores previos al envío. Usa el `EmissionService` real sobre una base en memoria.
 */
import { FiscalCondition, todayInAR } from '@realfy/shared';
import { ISSUER, ISSUER_ID, TENANT, buildInvoicesHarness } from './invoices.testing';
import { reconcileMarginMs } from './emission.service';
import { invoicingTimings } from './payment-invoice-guard';

const TODAY = todayInAR().toISOString().slice(0, 10);
const YESTERDAY = new Date(todayInAR().getTime() - 86_400_000).toISOString().slice(0, 10);
const KEY = '8a1f3b0e-6a52-4f0c-9d43-0c1f4f4f9a31';
const KEY2 = '8a1f3b0e-6a52-4f0c-9d43-0c1f4f4f9a32';
const PAYMENT_ID = '11111111-1111-4111-8111-111111111112';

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
  ...overrides,
});

const issuerSnapshot = {
  cuit: ISSUER.cuit,
  businessName: ISSUER.businessName,
  fiscalCondition: ISSUER.fiscalCondition,
  businessAddress: null,
  ingresosBrutos: null,
};
const series = { tenantId: TENANT, issuerId: ISSUER_ID, puntoDeVenta: 1, cbteTipo: 1, environment: 'produccion' as const };

describe('tercera revisión de la emisión', () => {
  const previousMargin = process.env['ARCA_RECONCILE_MARGIN_MS'];
  beforeEach(() => {
    delete process.env['ARCA_MOCK'];
    process.env['ARCA_RECONCILE_MARGIN_MS'] = '0';
  });
  afterAll(() => {
    if (previousMargin === undefined) delete process.env['ARCA_RECONCILE_MARGIN_MS'];
    else process.env['ARCA_RECONCILE_MARGIN_MS'] = previousMargin;
  });

  describe('CP-2522 (M1): lo simulado se cierra contra la base y nunca traba', () => {
    it('un intento simulado sin resolver se resuelve localmente, sin consultar a ARCA', async () => {
      process.env['ARCA_MOCK'] = '1';
      const { service, armArca, attempts, emission, arca } = await buildInvoicesHarness({ environment: 'simulado' });
      armArca('timeout-after');
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toBeDefined();
      expect(attempts()[0]).toMatchObject({ status: 'EnCurso', environment: 'simulado' });
      // Se apagó el simulador (ARCA_MOCK): el intento no se puede consultar con ningún cliente y se cierra contra la base.
      delete process.env['ARCA_MOCK'];
      arca.getVoucher.mockClear();
      expect(await emission.retry(TENANT, attempts()[0].id)).toEqual({ kind: 'released' });
      expect(arca.getVoucher).not.toHaveBeenCalled();
      expect(attempts()[0].status).toBe('Liberado');
    });

    it('un Admin cierra un intento simulado con motivo y auditoría; uno real no se cierra a mano', async () => {
      process.env['ARCA_MOCK'] = '1';
      const sim = await buildInvoicesHarness({ environment: 'simulado' });
      sim.armArca('timeout-before');
      await expect(sim.service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toBeDefined();
      await sim.emission.closeSimulated(TENANT, sim.attempts()[0].id, 'quedó de una prueba', 'user-1');
      expect(sim.attempts()[0]).toMatchObject({ status: 'Liberado', numero: null });
      expect(sim.audit.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ metadata: expect.objectContaining({ operation: 'emission-attempt-close-simulated', reason: 'quedó de una prueba' }) }));

      delete process.env['ARCA_MOCK'];
      const real = await buildInvoicesHarness();
      real.armArca('timeout-before');
      await expect(real.service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toBeDefined();
      await expect(real.emission.closeSimulated(TENANT, real.attempts()[0].id, 'no se puede', 'user-1')).rejects.toMatchObject({
        response: { error: 'ATTEMPT_NOT_SIMULATED' },
      });
      expect(real.attempts()[0].status).toBe('EnCurso');
    });
  });

  describe('CP-2525 (M2): el intento propio se encuentra sin ventana y el cobro anulado marca el comprobante', () => {
    it('con más de cien rechazos en la serie el intento propio igual se recupera como propio', async () => {
      const { service, armArca, attempts, emission, comprobantes, fake } = await buildInvoicesHarness();
      armArca('timeout-after');
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toBeDefined();
      for (let i = 0; i < 120; i++) {
        fake.tables['emissionAttempt'].push({
          id: `filler-${i}`,
          tenantId: TENANT,
          issuerId: ISSUER_ID,
          puntoDeVenta: 1,
          cbteTipo: 1,
          environment: 'produccion',
          clientRequestId: `filler-key-${i}`,
          numero: null,
          status: 'Liberado',
          impTotal: '5.00',
          payload: { dto: { ...facturaA(), impTotal: '5.00' } },
          createdAt: new Date('2020-01-01'),
        });
      }
      const own = attempts().find((a) => a.clientRequestId === KEY)!;
      await emission.release(own.id, 'liberado por error');
      const result = await emission.syncNumbering(series, issuerSnapshot);
      expect(result).toMatchObject({ recovered: 1, external: 0 });
      expect(comprobantes()).toHaveLength(1);
      expect(comprobantes()[0].clientRequestId).toBe(KEY);
      expect(comprobantes()[0].origin).not.toBe('externo');
    });

    it('si el cobro se anuló mientras el comprobante estaba sin guardar, se guarda marcado «requiere nota de crédito», con auditoría', async () => {
      const { service, armArca, attempts, emission, comprobantes, fake, audit } = await buildInvoicesHarness();
      fake.tables['payment'].push({ id: PAYMENT_ID, tenantId: TENANT });
      armArca('timeout-after');
      await expect(service.emitFromDto(facturaA({ paymentId: PAYMENT_ID, clientRequestId: KEY }))).rejects.toBeDefined();
      fake.tables['payment'][0].voidedAt = new Date(); // el cobro se anula mientras el comprobante está sin guardar
      await emission.retry(TENANT, attempts()[0].id);
      expect(comprobantes()).toHaveLength(1);
      expect(comprobantes()[0]).toMatchObject({ requiresCreditNote: true, requiresCreditNoteReason: expect.stringContaining('nota de crédito') });
      expect(audit.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ metadata: expect.objectContaining({ operation: 'comprobante.requires-credit-note' }) }));
      expect(fake.tables['notification'].length).toBeGreaterThan(0);
    });
  });

  describe('CP-2526 (M5): un comprobante externo no se trata como propio', () => {
    it('no admite nota de crédito ni anulación desde el sistema (409)', async () => {
      const { service, addExternal, emission, comprobantes } = await buildInvoicesHarness();
      addExternal(1);
      await emission.syncNumbering(series, issuerSnapshot);
      const external = comprobantes()[0];
      expect(external.origin).toBe('externo');
      const credit = facturaA({
        cbteTipo: 3,
        impTotal: '100.00',
        impNeto: '100.00',
        impIVA: '0.00',
        iva: [{ id: 3, baseImp: '100.00', importe: '0.00' }],
        cbtesAsoc: [{ tipo: 1, ptoVta: 1, nro: 1 }],
      });
      await expect(service.emitNotaCreditoFromDto(credit)).rejects.toMatchObject({ status: 409, response: { error: 'EXTERNAL_VOUCHER_NOT_CREDITABLE' } });
      await expect(service.voidComprobante(external.id)).rejects.toMatchObject({ status: 409, response: { error: 'EXTERNAL_VOUCHER_NOT_CREDITABLE' } });
    });
  });

  describe('CP-2527 (D1): un intento autorizado sin guardar no frena la serie', () => {
    it('la serie sigue emitiendo con el número siguiente y el número del intento se respeta', async () => {
      const { service, fake, attempts, comprobantes } = await buildInvoicesHarness();
      // Tres fallos al guardar la primera y uno más cuando la serie intenta guardarla de nuevo antes de la segunda.
      fake.failNext('comprobante.create', new Error('violación de clave foránea'), 4);
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toMatchObject({ status: 500 });
      expect(attempts()[0]).toMatchObject({ status: 'SinGuardar', numero: 1 });
      const next = await service.emitFromDto(facturaA({ clientRequestId: KEY2, impTotal: '121.00', impNeto: '100.00', impIVA: '21.00', iva: [{ id: 5, baseImp: '100.00', importe: '21.00' }] }));
      expect(next.comprobante.numero).toBe(2);
      expect(comprobantes()).toHaveLength(1);
      expect(attempts().find((a) => a.clientRequestId === KEY)?.status).toBe('SinGuardar');
    });

    it('un Admin lo guarda sin la referencia rota, con motivo y auditoría que dice cuál se perdió', async () => {
      const { service, fake, attempts, emission, comprobantes, audit } = await buildInvoicesHarness();
      fake.tables['payment'].push({ id: PAYMENT_ID, tenantId: TENANT });
      fake.failNext('comprobante.create', new Error('violación de clave foránea'), 3);
      await expect(service.emitFromDto(facturaA({ paymentId: PAYMENT_ID, clientRequestId: KEY }))).rejects.toMatchObject({ status: 500 });
      fake.tables['payment'].length = 0; // el cobro ya no existe
      const { comprobante, lostReferences } = await emission.saveWithoutReference(TENANT, attempts()[0].id, 'el cobro se borró', 'user-1');
      expect(lostReferences).toEqual({ paymentId: PAYMENT_ID });
      expect(comprobante.paymentId ?? null).toBeNull();
      expect(comprobantes()).toHaveLength(1);
      expect(attempts()[0].status).toBe('Autorizado');
      expect(audit.record).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ metadata: expect.objectContaining({ operation: 'emission-attempt-save-without-reference', lostReferences: { paymentId: PAYMENT_ID } }) }),
      );
    });

    it('solo se puede con un intento sin guardar', async () => {
      const { service, armArca, attempts, emission } = await buildInvoicesHarness();
      armArca('timeout-before');
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toBeDefined();
      await expect(emission.saveWithoutReference(TENANT, attempts()[0].id, 'no corresponde', 'user-1')).rejects.toMatchObject({
        response: { error: 'ATTEMPT_NOT_UNSAVED' },
      });
    });

    it('el aviso sale una vez por intento y después, como mucho, uno por día', async () => {
      const { service, fake, attempts, emission } = await buildInvoicesHarness();
      fake.failNext('comprobante.create', new Error('boom'), 3);
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toBeDefined();
      fake.failNext('comprobante.create', new Error('boom'), 10);
      expect((await emission.reconcileStale(TENANT)).alerts).toBe(1);
      expect((await emission.reconcileStale(TENANT)).alerts).toBe(0);
      expect((await emission.reconcileStale(TENANT)).alerts).toBe(0);
      attempts()[0].alertedAt = new Date(Date.now() - 25 * 60 * 60 * 1000);
      expect((await emission.reconcileStale(TENANT)).alerts).toBe(1);
    });
  });

  describe('CP-2528 (M6): la fecha no puede ser anterior a la del último comprobante de la serie', () => {
    it('400 claro antes de reservar, sin llamar a ARCA', async () => {
      const { service, arca, attempts } = await buildInvoicesHarness();
      await service.emitFromDto(facturaA({ clientRequestId: KEY }));
      arca.emit.mockClear();
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY2, cbteFch: YESTERDAY }))).rejects.toMatchObject({
        status: 400,
        response: { error: 'CBTE_DATE_BEFORE_LAST', lastDate: TODAY },
      });
      expect(arca.emit).not.toHaveBeenCalled();
      expect(attempts()).toHaveLength(1);
      // La misma fecha o una posterior sí.
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY2 }))).resolves.toMatchObject({ comprobante: { numero: 2 } });
    });

    it('el mensaje ante un 10016 no sugiere sincronizar (la acción se rechaza con un intento sin resolver)', async () => {
      const { service, arca } = await buildInvoicesHarness();
      arca.emit.mockRejectedValueOnce(Object.assign(new Error('10016'), { afipRejected: true, afipCode: '10016', numberTaken: true }));
      const err = await service.emitFromDto(facturaA({ clientRequestId: KEY })).catch((e) => e);
      expect(err.response.error).toBe('ARCA_NUMBER_TAKEN');
      expect(err.response.message).not.toMatch(/Sync numbering/i);
      expect(err.response.message).toMatch(/date is earlier/i);
    });
  });

  describe('CP-2529 (M7): la sincronización toma el candado de la serie, guarda las alícuotas y va por tandas', () => {
    it('dos sincronizaciones a la vez no chocan: ninguna da 500 y los números quedan únicos', async () => {
      const { addExternal, emission, comprobantes } = await buildInvoicesHarness();
      for (let n = 1; n <= 4; n++) addExternal(n);
      const [one, two] = await Promise.all([emission.syncNumbering(series, issuerSnapshot), emission.syncNumbering(series, issuerSnapshot)]);
      expect(one.external + two.external).toBe(4);
      expect(comprobantes().map((c) => c.numero).sort()).toEqual([1, 2, 3, 4]);
    });

    it('guarda las alícuotas que devuelve la consulta; sin ellas, el comprobante queda sin alícuotas', async () => {
      const { addExternal, emission, comprobantes } = await buildInvoicesHarness();
      addExternal(1, { iva: [{ Id: 5, BaseImp: '1000.00', Importe: '210.00' }] });
      addExternal(2);
      await emission.syncNumbering(series, issuerSnapshot);
      expect(comprobantes()[0].ivaArray).toEqual([{ Id: 5, BaseImp: 1000, Importe: 210 }]);
      expect(comprobantes()[1].ivaArray).not.toEqual(expect.arrayContaining([expect.anything()]));
    });

    it('un pedido no se alarga más del tiempo razonable: lo que falta queda para la pasada siguiente', async () => {
      const { addExternal, emission, comprobantes } = await buildInvoicesHarness();
      for (let n = 1; n <= 5; n++) addExternal(n);
      const real = Date.now.bind(Date);
      let calls = 0;
      const spy = jest.spyOn(Date, 'now').mockImplementation(() => real() + (calls++ > 2 ? 25_000 : 0));
      let first;
      try {
        first = await emission.syncNumbering(series, issuerSnapshot);
      } finally {
        spy.mockRestore();
      }
      expect(first.remaining).toBeGreaterThan(0);
      expect(comprobantes().length).toBeLessThan(5);
      const second = await emission.syncNumbering(series, issuerSnapshot);
      expect(second.remaining).toBe(0);
      expect(comprobantes()).toHaveLength(5);
    });
  });

  describe('CP-2640 y CP-2641: plazos y fecha con intentos sin guardar', () => {
    const savedTimings = { ...invoicingTimings };
    afterEach(() => {
      Object.assign(invoicingTimings, savedTimings);
      delete process.env['ARCA_TURN_MARGIN_MS'];
    });
    const within = <T,>(promise: Promise<T>, ms: number) =>
      Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('el pedido no respondió en tiempo acotado')), ms))]);

    it('CP-2640: la fecha tampoco puede ser anterior a la de un comprobante autorizado sin guardar', async () => {
      const { service, fake, attempts } = await buildInvoicesHarness();
      fake.failNext('comprobante.create', new Error('boom'), 3);
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toMatchObject({ status: 500 });
      expect(attempts()[0].status).toBe('SinGuardar');
      fake.failNext('comprobante.create', new Error('boom'), 1); // la serie no lo guarda al pasar
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY2, cbteFch: YESTERDAY }))).rejects.toMatchObject({
        status: 400,
        response: { error: 'CBTE_DATE_BEFORE_LAST', lastDate: TODAY },
      });
    });

    it('CP-2641: una llamada a ARCA que nunca responde no deja la serie trabada: el pedido y el siguiente reciben respuesta en tiempo acotado', async () => {
      invoicingTimings.totalMs = 80;
      const { service, arca, attempts } = await buildInvoicesHarness();
      arca.emit.mockImplementationOnce(() => new Promise(() => undefined));
      await expect(within(service.emitFromDto(facturaA({ clientRequestId: KEY })), 3000)).rejects.toMatchObject({
        status: 422,
        response: { error: 'ARCA_RESULT_PENDING' },
      });
      expect(attempts()[0]).toMatchObject({ status: 'EnCurso', numero: 1 });
      expect(attempts()[0].lastError).toMatch(/did not answer/);
      // El siguiente pedido de la serie no se cuelga: responde enseguida (la serie espera que se resuelva el anterior).
      await expect(within(service.emitFromDto(facturaA({ clientRequestId: KEY2 })), 3000)).rejects.toMatchObject({
        status: 409,
        response: { error: 'EMISSION_IN_PROGRESS' },
      });
    });

    it('CP-2641: si lo que no responde es la consulta previa, el turno de la serie igual se libera', async () => {
      invoicingTimings.totalMs = 60;
      process.env['ARCA_TURN_MARGIN_MS'] = '60';
      const { service, arca } = await buildInvoicesHarness();
      arca.getLastVoucher.mockImplementationOnce(() => new Promise(() => undefined));
      await expect(within(service.emitFromDto(facturaA({ clientRequestId: KEY })), 3000)).rejects.toMatchObject({
        status: 504,
        response: { error: 'ARCA_OUTCOME_UNKNOWN' },
      });
      // El pedido que sigue en la cola se atiende y emite.
      await expect(within(service.emitFromDto(facturaA({ clientRequestId: KEY2 })), 3000)).resolves.toMatchObject({ comprobante: { numero: 1 } });
    });

    it('CP-2641: un plazo de la base (candado o consulta) en la reserva es un 409 y no un cuelgue ni un 500', async () => {
      const { service, emission } = await buildInvoicesHarness();
      jest.spyOn(emission, 'reserve').mockRejectedValueOnce(new Error('canceling statement due to lock timeout'));
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toMatchObject({ status: 409, response: { error: 'EMISSION_IN_PROGRESS' } });
    });

    it('CP-2641: las transacciones de reserva y guardado fijan lock_timeout y statement_timeout locales', async () => {
      const { service, fake } = await buildInvoicesHarness();
      await service.emitFromDto(facturaA({ clientRequestId: KEY }));
      const sqls = (fake.client as any).$queryRaw.mock.calls.map((c: any[]) => String(c[0]?.sql ?? c[0]?.strings?.join('?') ?? c[0]));
      expect(sqls.filter((q: string) => q.includes('lock_timeout') && q.includes('statement_timeout')).length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('CP-2532 (B8, B9, B10, B11): arrendamiento propio, errores previos al envío y margen mínimo', () => {
    it('B8: la conciliación no libera el arrendamiento que tomó otra instancia mientras tanto', async () => {
      const { service, armArca, attempts, emission, arca } = await buildInvoicesHarness();
      armArca('timeout-before');
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toBeDefined();
      const takeover = new Date(Date.now() + 10 * 60_000);
      arca.getVoucher.mockImplementationOnce(async () => {
        attempts()[0].claimedUntil = takeover; // otra instancia lo tomó (el nuestro venció)
        return null;
      });
      await emission.resolveAttempt(attempts()[0] as any, { force: true });
      expect(attempts()[0].claimedUntil).toBe(takeover);
    });

    it('B9: el CAE solo se guarda en el intento si sigue con el número reservado', async () => {
      const { service, armArca, attempts, emission } = await buildInvoicesHarness();
      armArca('timeout-before');
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toBeDefined();
      const row = { ...attempts()[0], numero: 99 };
      await expect(emission.closeAuthorized(row as any, { cae: '70000000000001', caeFchVto: '2026-12-31' })).rejects.toBeDefined();
      expect(attempts()[0]).toMatchObject({ status: 'EnCurso', numero: 1 });
      expect(attempts()[0].cae ?? null).toBeNull();
    });

    it('B10: un error previo al envío libera el número y no deja el intento como enviado', async () => {
      const { service, arca, attempts } = await buildInvoicesHarness();
      arca.emit.mockRejectedValueOnce(Object.assign(new Error('WSAA no responde'), { preSend: true }));
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toThrow('WSAA no responde');
      expect(attempts()[0]).toMatchObject({ status: 'Liberado', numero: null });
      // El reintento emite ese mismo número.
      const retry = await service.emitFromDto(facturaA({ clientRequestId: KEY }));
      expect(retry.comprobante.numero).toBe(1);
    });

    it('B11: fuera de las pruebas el margen no baja de un minuto', () => {
      const env = process.env['NODE_ENV'];
      process.env['ARCA_RECONCILE_MARGIN_MS'] = '0';
      try {
        process.env['NODE_ENV'] = 'production';
        expect(reconcileMarginMs()).toBe(60_000);
        process.env['NODE_ENV'] = 'test';
        expect(reconcileMarginMs()).toBe(0);
      } finally {
        process.env['NODE_ENV'] = env;
      }
    });
  });
});
