/**
 * Recuperación de emisiones: lo que queda a medias, los comprobantes de otros, las transiciones de estado, los
 * plazos por intento, las referencias que se validan al reservar, la sincronización de la numeración y los
 * listados por ambiente. Usa el `EmissionService` real sobre una base en memoria y un ARCA de mentira.
 */
import { FiscalCondition, todayInAR } from '@realfy/shared';
import { ISSUER, ISSUER_ID, TENANT, buildInvoicesHarness } from './invoices.testing';
import { ATTEMPT_INFLIGHT_MS } from './emission.service';

const TODAY = todayInAR().toISOString().slice(0, 10);
const KEY = '7f1f3b0e-6a52-4f0c-9d43-0c1f4f4f9a21';
const PAYMENT_ID = '11111111-1111-4111-8111-111111111111';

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

describe('recuperación de emisiones', () => {
  const previousMargin = process.env['ARCA_RECONCILE_MARGIN_MS'];
  beforeEach(() => {
    delete process.env['ARCA_MOCK'];
    process.env['ARCA_RECONCILE_MARGIN_MS'] = '0';
  });
  afterAll(() => {
    if (previousMargin === undefined) delete process.env['ARCA_RECONCILE_MARGIN_MS'];
    else process.env['ARCA_RECONCILE_MARGIN_MS'] = previousMargin;
  });

  describe('CP-2301: un comprobante recuperado solo es propio si coincide con el intento', () => {
    it('el número lo usó otro comprobante (distinto documento y total): se libera el intento y no se guarda el CAE ajeno', async () => {
      const { service, armArca, addExternal, attempts, comprobantes, emission } = await buildInvoicesHarness();
      armArca('timeout-before');
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toMatchObject({ status: 504 });
      addExternal(1); // emitido por fuera con el mismo número
      const outcome = await emission.retry(TENANT, attempts()[0].id);
      expect(outcome).toEqual({ kind: 'released' });
      expect(comprobantes()).toHaveLength(0);
      expect(attempts()[0]).toMatchObject({ status: 'Liberado', numero: null });
    });

    it.each([
      ['otro documento', { docNro: '27999999990' }],
      ['otro total', { impTotal: '999.00' }],
      ['otra fecha', { cbteFch: '2026-01-01' }],
    ])('un comprobante de ARCA con %s no se toma como propio', async (_name, change) => {
      const { service, armArca, attempts, comprobantes, emission, authorized } = await buildInvoicesHarness();
      armArca('timeout-after'); // ARCA autoriza el número 1
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toMatchObject({ status: 504 });
      Object.assign(authorized.get(`${ISSUER_ID}:1:1`)!.get(1)!, change);
      await emission.retry(TENANT, attempts()[0].id);
      expect(comprobantes()).toHaveLength(0);
      expect(attempts()[0].status).toBe('Liberado');
    });

    it('un comprobante que coincide en todo se recupera', async () => {
      const { service, armArca, attempts, comprobantes, emission } = await buildInvoicesHarness();
      armArca('timeout-after');
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toMatchObject({ status: 504 });
      expect(await emission.retry(TENANT, attempts()[0].id)).toMatchObject({ kind: 'authorized' });
      expect(comprobantes()).toHaveLength(1);
    });
  });

  describe('CP-2302: un rechazo por número usado dispara una consulta, no una liberación', () => {
    it('ARCA dice 10016 y el número es de otro comprobante: se concilia el intento y se informa, sin duplicar', async () => {
      const { service, arca, addExternal, attempts, comprobantes } = await buildInvoicesHarness();
      addExternal(1);
      // El sistema cree que el último es 0 (ARCA lo informó mal o cambió entre la consulta y el envío).
      arca.getLastVoucher.mockResolvedValueOnce(0);
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toMatchObject({
        status: 409,
        response: { error: 'ARCA_NUMBER_TAKEN' },
      });
      expect(comprobantes()).toHaveLength(0);
      expect(arca.getVoucher).toHaveBeenCalled();
      // El número no era nuestro: queda liberado y a la vista, no emitido dos veces.
      expect(attempts()[0].status).toBe('Liberado');
    });
  });

  describe('CP-2303: transiciones de estado con control de filas', () => {
    it('liberar no pisa un intento ya autorizado ni uno con el CAE guardado', async () => {
      const { service, attempts, emission, fake } = await buildInvoicesHarness();
      await service.emitFromDto(facturaA({ clientRequestId: KEY }));
      const [attempt] = attempts();
      expect(attempt.status).toBe('Autorizado');
      expect(await emission.release(attempt.id, 'tarde')).toBe(false);
      await emission.markIndeterminate(attempt.id, 'tarde');
      expect(attempts()[0]).toMatchObject({ status: 'Autorizado', numero: 1, lastError: null });

      fake.tables['emissionAttempt'][0].status = 'SinGuardar';
      expect(await emission.release(attempt.id, 'tarde')).toBe(false);
      expect(attempts()[0].status).toBe('SinGuardar');
    });

    it('un intento liberado que ARCA autorizó mientras tanto se vuelve a levantar con su CAE', async () => {
      const { service, attempts, emission, comprobantes, armArca } = await buildInvoicesHarness();
      armArca('timeout-before');
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toBeDefined();
      const attempt = { ...attempts()[0] };
      await emission.release(attempt.id, 'liberado por una conciliación vieja');
      expect(attempts()[0].status).toBe('Liberado');
      // La respuesta de ARCA llega igual: el CAE no se pierde.
      await emission.closeAuthorized(attempt as any, { cae: '70000000000001', caeFchVto: '2026-12-31' });
      expect(attempts()[0]).toMatchObject({ status: 'Autorizado', numero: 1 });
      expect(comprobantes()).toHaveLength(1);
    });
  });

  describe('CP-2304: plazos por intento y exclusión entre instancias', () => {
    it('un intento sin error y con su plazo vigente no se consulta; vencido, sí', async () => {
      const { service, armArca, attempts, arca, emission } = await buildInvoicesHarness();
      armArca('timeout-before');
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toBeDefined();
      // Como si el proceso hubiera muerto en medio de la llamada: sin error y con plazo.
      Object.assign(attempts()[0], { lastError: null, inFlightUntil: new Date(Date.now() + ATTEMPT_INFLIGHT_MS) });
      arca.getVoucher.mockClear();
      expect(await emission.reconcileStale(TENANT)).toMatchObject({ unknown: 1 });
      expect(arca.getVoucher).not.toHaveBeenCalled();
      attempts()[0].inFlightUntil = new Date(Date.now() - 1);
      await emission.reconcileStale(TENANT);
      expect(arca.getVoucher).toHaveBeenCalledTimes(1);
    });

    it('con el margen real de 5 minutos no se consulta antes, ni siquiera con el error marcado', async () => {
      process.env['ARCA_RECONCILE_MARGIN_MS'] = String(5 * 60_000);
      const { service, armArca, attempts, arca, emission } = await buildInvoicesHarness();
      armArca('timeout-after');
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toBeDefined();
      arca.getVoucher.mockClear();
      await emission.reconcileStale(TENANT);
      expect(arca.getVoucher).not.toHaveBeenCalled();
      // Pasado el margen desde el último envío sí.
      attempts()[0].sentAt = new Date(Date.now() - 6 * 60_000);
      await emission.reconcileStale(TENANT);
      expect(arca.getVoucher).toHaveBeenCalledTimes(1);
    });

    it('dos instancias no concilian el mismo intento a la vez', async () => {
      const { service, armArca, attempts, arca, emission } = await buildInvoicesHarness();
      armArca('timeout-after');
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toBeDefined();
      const [one, two] = await Promise.all([emission.resolveAttempt(attempts()[0] as any), emission.resolveAttempt(attempts()[0] as any)]);
      expect([one.kind, two.kind].sort()).toEqual(['authorized', 'pending']);
      expect(arca.getVoucher).toHaveBeenCalledTimes(1);
    });

    it('un intento que no se puede guardar no frena a los demás ni aborta la conciliación', async () => {
      const { service, fake, emission, comprobantes, attempts } = await buildInvoicesHarness();
      fake.failNext('comprobante.create', new Error('violación de clave foránea'), 3);
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toMatchObject({ status: 500 });
      fake.failNext('comprobante.create', new Error('violación de clave foránea'), 3);
      await expect(service.emitFromDto(facturaA({ clientRequestId: '7f1f3b0e-6a52-4f0c-9d43-0c1f4f4f9a22', ptoVta: 2 }))).rejects.toMatchObject({ status: 500 });
      expect(attempts().map((a) => a.status)).toEqual(['SinGuardar', 'SinGuardar']);

      // El primero sigue sin poder guardarse; el segundo sí, y el conciliador llega hasta el final.
      fake.failNext('comprobante.create', new Error('violación de clave foránea'), 1);
      const counts = await emission.reconcileStale(TENANT);
      expect(counts).toEqual({ authorized: 1, released: 0, unknown: 0, failed: 1, alerts: 1 });
      expect(comprobantes()).toHaveLength(1);
      expect(attempts().find((a) => a.status === 'SinGuardar')?.lastError).toContain('violación');
    });

    it('un fallo del conciliador con un intento deja la lista de pendientes para el administrador', async () => {
      const { service, fake, emission } = await buildInvoicesHarness();
      fake.failNext('comprobante.create', new Error('boom'), 3);
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toBeDefined();
      const pending = await emission.listUnresolved(TENANT);
      expect(pending).toHaveLength(1);
      expect(pending[0]).toMatchObject({ status: 'SinGuardar', numero: 1, cae: '70000000000001', puntoDeVenta: 1 });
      expect(await emission.countUnresolved(TENANT)).toBe(1);
    });
  });

  describe('CP-2305: referencias que se validan al reservar, antes de llamar a ARCA', () => {
    it.each([
      ['un cobro que no existe', { paymentId: PAYMENT_ID }, 'PAYMENT_NOT_FOUND'],
      ['un estado de cuenta que no existe', { ownerStatementId: '22222222-2222-4222-8222-222222222222' }, 'STATEMENT_NOT_FOUND'],
      ['una cuota de honorario que no existe', { feeInstallmentId: '33333333-3333-4333-8333-333333333333' }, 'FEE_INSTALLMENT_NOT_FOUND'],
    ])('%s es un 404 y no se emite nada', async (_name, change, code) => {
      const { service, arca, attempts, comprobantes } = await buildInvoicesHarness();
      await expect(service.emitFromDto(facturaA(change))).rejects.toMatchObject({ status: 404, response: { error: code } });
      expect(arca.emit).not.toHaveBeenCalled();
      expect(attempts()).toHaveLength(0);
      expect(comprobantes()).toHaveLength(0);
    });

    it('un cobro de otra inmobiliaria tampoco vale', async () => {
      const { service, fake, arca } = await buildInvoicesHarness();
      fake.tables['payment'].push({ id: PAYMENT_ID, tenantId: 'otra-inmobiliaria' });
      await expect(service.emitFromDto(facturaA({ paymentId: PAYMENT_ID }))).rejects.toMatchObject({ response: { error: 'PAYMENT_NOT_FOUND' } });
      expect(arca.emit).not.toHaveBeenCalled();
    });

    it('con el cobro válido el intento lo guarda, lo bloquea y cuenta como emisión en curso mientras no se resuelve', async () => {
      const { service, fake, armArca, attempts, emission } = await buildInvoicesHarness();
      fake.tables['payment'].push({ id: PAYMENT_ID, tenantId: TENANT });
      armArca('timeout-after');
      await expect(service.emitFromDto(facturaA({ paymentId: PAYMENT_ID, clientRequestId: KEY }))).rejects.toMatchObject({ status: 504 });
      expect(attempts()[0].paymentId).toBe(PAYMENT_ID);
      expect(fake.client['$queryRaw']).toHaveBeenCalled();
      expect(await emission.hasUnresolvedForPayment(TENANT, PAYMENT_ID)).toBe(true);
      expect(await emission.hasUnresolvedForPayment(TENANT, 'otro')).toBe(false);
      await emission.retry(TENANT, attempts()[0].id);
      expect(await emission.hasUnresolvedForPayment(TENANT, PAYMENT_ID)).toBe(false);
    });
  });

  describe('CP-2306: la clave de idempotencia es por ambiente', () => {
    it('un comprobante o intento simulado con la misma clave no se devuelve como si fuera real', async () => {
      const simulated = {
        id: 'old',
        tenantId: TENANT,
        clientRequestId: KEY,
        issuerId: ISSUER_ID,
        puntoDeVenta: 1,
        cbteTipo: 1,
        environment: 'simulado',
        numero: 1,
        docNro: '30000000015',
        impTotal: '1210.00',
      };
      const { service, comprobantes } = await buildInvoicesHarness({ comprobantes: [simulated] });
      const real = await service.emitFromDto(facturaA({ clientRequestId: KEY }));
      expect(real.isIdempotentReplay).toBe(false);
      expect(real.comprobante.environment).toBe('produccion');
      expect(comprobantes()).toHaveLength(2);
    });
  });

  describe('CP-2307: sincronizar la numeración con ARCA', () => {
    it('lo que ARCA tiene y el sistema no se registra como externo, sin inventar datos, y la serie vuelve a emitir', async () => {
      const { service, addExternal, emission, comprobantes } = await buildInvoicesHarness();
      addExternal(1);
      addExternal(2);
      await expect(service.emitFromDto(facturaA())).rejects.toMatchObject({ response: { error: 'ARCA_DESYNC', arcaLast: 2, systemLast: 0 } });

      const result = await emission.syncNumbering(series, issuerSnapshot);
      expect(result).toEqual({ recovered: 0, external: 2, remaining: 0, arcaLast: 2 });
      expect(comprobantes().map((c) => [c.numero, c.origin])).toEqual([[1, 'externo'], [2, 'externo']]);
      expect(comprobantes()[0].paymentId ?? null).toBeNull();
      expect(comprobantes()[0].clientRequestId ?? null).toBeNull();
      expect(comprobantes()[0]).toMatchObject({
        docNro: '27999999990',
        impTotal: '555.00',
        cae: '60000000000001',
        receptorName: null,
        receptorFiscalCondition: null,
      });

      const next = await service.emitFromDto(facturaA());
      expect(next.comprobante.numero).toBe(3);
    });

    it('un intento propio que se liberó pero ARCA sí autorizó se recupera como propio', async () => {
      const { service, armArca, attempts, emission, comprobantes } = await buildInvoicesHarness();
      armArca('timeout-after');
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toBeDefined();
      // Una conciliación vieja lo liberó por error.
      await emission.release(attempts()[0].id, 'liberado por error');
      const result = await emission.syncNumbering(series, issuerSnapshot);
      expect(result).toMatchObject({ recovered: 1, external: 0 });
      expect(comprobantes()).toHaveLength(1);
      expect(comprobantes()[0].clientRequestId).toBe(KEY);
      expect(comprobantes()[0].origin).not.toBe('externo');
      expect(attempts()[0].status).toBe('Autorizado');
    });

    it('con intentos sin resolver en la serie se rechaza, y recorre de a SYNC_LIMIT', async () => {
      const { service, armArca, addExternal, emission, comprobantes } = await buildInvoicesHarness();
      armArca('timeout-before');
      await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toBeDefined();
      await expect(emission.syncNumbering(series, issuerSnapshot)).rejects.toMatchObject({ response: { error: 'UNRESOLVED_ATTEMPTS' } });

      const other = await buildInvoicesHarness();
      for (let n = 1; n <= 55; n++) other.addExternal(n);
      const first = await other.emission.syncNumbering(series, issuerSnapshot);
      expect(first).toMatchObject({ external: 50, remaining: 5, arcaLast: 55 });
      const second = await other.emission.syncNumbering(series, issuerSnapshot);
      expect(second).toMatchObject({ external: 5, remaining: 0 });
      expect(other.comprobantes()).toHaveLength(55);
      void service; void addExternal; void comprobantes;
    });
  });

  describe('CP-2308: los listados cuentan solo el ambiente actual', () => {
    const base = { tenantId: TENANT, issuerId: ISSUER_ID, puntoDeVenta: 1, cbteTipo: 1, numero: 1, type: 'FacturaA', createdAt: new Date() };
    it('por defecto un simulado no se mezcla con lo real; `environment=all` los trae todos', async () => {
      const { service, fake } = await buildInvoicesHarness({
        comprobantes: [
          { ...base, id: 'sim', environment: 'simulado', numero: 1 },
          { ...base, id: 'prod', environment: 'produccion', numero: 2 },
        ],
      });
      void fake;
      const list = await service.findAll({});
      expect(list.items.map((c: any) => c.id)).toEqual(['prod']);
      const all = await service.findAll({ environment: 'all' });
      expect(all.items.map((c: any) => c.id).sort()).toEqual(['prod', 'sim']);
    });

    it('en un servidor simulado los simulados sí cuentan', async () => {
      const { service } = await buildInvoicesHarness({
        environment: 'simulado',
        comprobantes: [
          { ...base, id: 'sim', environment: 'simulado', numero: 1 },
          { ...base, id: 'prod', environment: 'produccion', numero: 2 },
        ],
      });
      process.env['ARCA_MOCK'] = '1';
      try {
        const list = await service.findAll({});
        expect(list.items.map((c: any) => c.id)).toEqual(['sim']);
      } finally {
        delete process.env['ARCA_MOCK'];
      }
    });
  });
});
