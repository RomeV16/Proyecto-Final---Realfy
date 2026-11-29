/**
 * InvoicesService con la emisión con reserva: el cuerpo que se arma para ARCA, las reglas de emisión, la
 * idempotencia, la recuperación después de un corte y las notas de crédito. Usa el `EmissionService` real sobre una
 * base en memoria y un ARCA de mentira que numera y puede fallar de las tres formas que importan.
 */
import { BadRequestException, ConflictException } from '@nestjs/common';
import { FiscalCondition, todayInAR } from '@realfy/shared';
import { ISSUER, ISSUER_ID, TENANT, buildInvoicesHarness } from './invoices.testing';

const TODAY = todayInAR().toISOString().slice(0, 10);
const FIRST = `${TODAY.slice(0, 8)}01`;
const KEY = '7f1f3b0e-6a52-4f0c-9d43-0c1f4f4f9a11';

const RECEPTOR_RI = {
  docTipo: 80,
  docNro: '30000000015',
  businessName: 'Cliente SA',
  fiscalCondition: FiscalCondition.ResponsableInscripto,
  condicionIVAReceptorId: 1,
};

function facturaA(overrides: Record<string, unknown> = {}): any {
  return {
    issuerId: ISSUER_ID,
    ptoVta: 1,
    cbteTipo: 1,
    concepto: 1,
    cbteFch: TODAY,
    receptor: RECEPTOR_RI,
    impTotal: '2972.50',
    impNeto: '2500.00',
    impIVA: '472.50',
    impTotConc: '0.00',
    impOpEx: '0.00',
    impTrib: '0.00',
    monId: 'PES',
    monCotiz: '1',
    iva: [
      { id: 4, baseImp: '500.00', importe: '52.50' },
      { id: 5, baseImp: '2000.00', importe: '420.00' },
    ],
    ...overrides,
  };
}

describe('CP-1908: InvoicesService: cuerpo para ARCA y lo que se guarda', () => {
  beforeEach(() => delete process.env['ARCA_MOCK']);

  it('informa los importes, la fecha y el desglose tal como los mandó el cliente, con el número reservado', async () => {
    const { service, arca } = await buildInvoicesHarness();
    await service.emitFromDto(
      facturaA({
        concepto: 2,
        fchServDesde: FIRST,
        fchServHasta: TODAY,
        fchVtoPago: TODAY,
        impTotal: '3002.50',
        impTrib: '30.00',
        tributos: [{ id: 2, desc: 'IIBB', baseImp: '2500.00', alic: '1.20', importe: '30.00' }],
        opcionales: [{ id: '2101', valor: 'x' }],
        periodoAsocDesde: FIRST,
        periodoAsocHasta: TODAY,
      }),
    );
    const [tenant, issuer, payload, numero] = arca.emit.mock.calls[0];
    expect([tenant, issuer, numero]).toEqual([TENANT, ISSUER_ID, 1]);
    expect(payload).toMatchObject({
      puntoDeVenta: 1,
      letra: 'A',
      amount: '3002.50',
      impNeto: '2500.00',
      impIVA: '472.50',
      impTrib: '30.00',
      ivaArray: [
        { Id: 4, BaseImp: 500, Importe: 52.5 },
        { Id: 5, BaseImp: 2000, Importe: 420 },
      ],
      tributos: [{ Id: 2, Desc: 'IIBB', BaseImp: 2500, Alic: 1.2, Importe: 30 }],
      opcionales: [{ Id: '2101', Valor: 'x' }],
    });
    expect(payload.cbteFch.toISOString().slice(0, 10)).toBe(TODAY);
    expect(payload.fchServDesde.toISOString().slice(0, 10)).toBe(FIRST);
    expect(payload.periodoAsocHasta.toISOString().slice(0, 10)).toBe(TODAY);
  });

  it('CP-1944 y CP-1945: guarda el ambiente, la fecha del comprobante y una copia del emisor y de los renglones', async () => {
    const { service, comprobantes } = await buildInvoicesHarness({ environment: 'homologacion' });
    const renglones = [
      { descripcion: 'Honorarios', cantidad: '2', precioUnitario: '1000.00', alicuotaId: 5 },
      { descripcion: 'Gastos', cantidad: '1', precioUnitario: '500.00', alicuotaId: 4 },
    ];
    await service.emitFromDto(
      facturaA({ concepto: 3, fchServDesde: FIRST, fchServHasta: TODAY, fchVtoPago: TODAY, opcionales: [{ id: '2101', valor: 'x' }], renglones }),
    );
    const [saved] = comprobantes();
    expect(saved).toMatchObject({
      numero: 1,
      environment: 'homologacion',
      impIva: '472.50',
      impTotConc: '0.00',
      monId: 'PES',
      currency: 'ARS',
      issuerCuit: ISSUER.cuit,
      issuerName: ISSUER.businessName,
      issuerFiscalCondition: FiscalCondition.ResponsableInscripto,
      issuerAddress: 'Calle Falsa 123',
      items: renglones,
      opcionales: [{ id: '2101', valor: 'x' }],
    });
    expect(saved.cbteFch.toISOString().slice(0, 10)).toBe(TODAY);
    expect(saved.fchServDesde.toISOString().slice(0, 10)).toBe(FIRST);
    expect(saved.ivaArray).toHaveLength(2);
  });

  it('la vista previa usa el mismo cuerpo y el número que sigue al último de ARCA', async () => {
    const { service, arca } = await buildInvoicesHarness();
    arca.getLastVoucher.mockResolvedValueOnce(6);
    const preview = await service.previewEmitFromDto(facturaA());
    expect(preview.nextNumero).toBe(7);
    expect(preview.payload.amount).toBe('2972.50');
    expect(preview.warnings).toEqual([]);
  });

  it('un IVA que no es de una sola alícuota sin desglose pide el desglose', async () => {
    const { service, arca } = await buildInvoicesHarness();
    await expect(service.emitFromDto(facturaA({ iva: undefined }))).rejects.toMatchObject({ response: { error: 'IVA_BREAKDOWN_REQUIRED' } });
    expect(arca.emit).not.toHaveBeenCalled();
  });

  it('sin desglose pero con una sola alícuota la deduce', async () => {
    const { service, arca } = await buildInvoicesHarness();
    await service.emitFromDto(facturaA({ impTotal: '1210.00', impNeto: '1000.00', impIVA: '210.00', iva: undefined }));
    expect(arca.emit.mock.calls[0][2].ivaArray).toEqual([{ Id: 5, BaseImp: 1000, Importe: 210 }]);
  });

  it('CP-1964: un IVA mal calculado se rechaza en el servidor antes de pedir el CAE', async () => {
    const { service, arca, attempts } = await buildInvoicesHarness();
    const wrong = facturaA({
      impTotal: '1100.00',
      impNeto: '1000.00',
      impIVA: '100.00',
      iva: [{ id: 5, baseImp: '1000.00', importe: '100.00' }],
    });
    await expect(service.emitFromDto(wrong)).rejects.toMatchObject({ response: { error: 'VALIDATION_ERROR' } });
    expect(arca.emit).not.toHaveBeenCalled();
    expect(attempts()).toHaveLength(0);
  });

  it('CP-1964: los caminos que arma el servidor pasan por el mismo esquema: una factura C con exento se rechaza', async () => {
    const { service, arca, fake } = await buildInvoicesHarness();
    fake.tables['arcaIssuer'][0] = { ...ISSUER, fiscalCondition: FiscalCondition.Monotributista };
    const factura = facturaA({
      cbteTipo: 11,
      receptor: { docTipo: 99, docNro: '0', businessName: 'CF', fiscalCondition: FiscalCondition.ConsumidorFinal, condicionIVAReceptorId: 5 },
      impTotal: '1000.00',
      impNeto: '800.00',
      impOpEx: '200.00',
      impIVA: '0.00',
      iva: undefined,
    });
    await expect(service.emitFromDto(factura)).rejects.toMatchObject({ response: { error: 'VALIDATION_ERROR' } });
    expect(arca.emit).not.toHaveBeenCalled();
  });
});

describe('CP-1909: InvoicesService: reglas de emisión', () => {
  beforeEach(() => delete process.env['ARCA_MOCK']);

  it('el emisor solo emite los tipos de su condición', async () => {
    const { service, arca, fake } = await buildInvoicesHarness();
    fake.tables['arcaIssuer'][0] = { ...ISSUER, fiscalCondition: FiscalCondition.Monotributista };
    await expect(service.emitFromDto(facturaA())).rejects.toMatchObject({ response: { error: 'VOUCHER_TYPE_NOT_ALLOWED' } });
    expect(arca.emit).not.toHaveBeenCalled();
  });

  it('la fecha del comprobante respeta el plazo de ARCA: 5 días con productos y 10 con servicios', async () => {
    const { service, arca } = await buildInvoicesHarness();
    const daysAgo = (n: number) => new Date(todayInAR().getTime() - n * 86_400_000).toISOString().slice(0, 10);
    await expect(service.emitFromDto(facturaA({ cbteFch: daysAgo(6) }))).rejects.toMatchObject({ response: { error: 'INVALID_CBTE_DATE' } });
    await expect(service.emitFromDto(facturaA({ cbteFch: daysAgo(5) }))).resolves.toBeDefined();
    await expect(
      service.emitFromDto(facturaA({ concepto: 2, cbteFch: daysAgo(11), fchServDesde: FIRST, fchServHasta: TODAY, fchVtoPago: TODAY })),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(arca.emit).toHaveBeenCalledTimes(1);
  });

  it('un emisor de otra inmobiliaria no se resuelve', async () => {
    const { service, fake } = await buildInvoicesHarness();
    fake.tables['arcaIssuer'].length = 0;
    await expect(service.emitFromDto(facturaA())).rejects.toMatchObject({ response: { error: 'ISSUER_NOT_FOUND' } });
  });

  it('un rechazo de ARCA se informa con su código y libera el número', async () => {
    const { service, armArca, attempts, comprobantes } = await buildInvoicesHarness();
    armArca('reject');
    await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toMatchObject({
      status: 422,
      response: { errorCode: '10015' },
    });
    expect(comprobantes()).toHaveLength(0);
    expect(attempts()[0]).toMatchObject({ status: 'Liberado', numero: null });
  });

  it('un error de la plataforma antes de salir a ARCA conserva el suyo y libera el número', async () => {
    const { service, arca, attempts } = await buildInvoicesHarness();
    arca.emit.mockRejectedValueOnce(new ConflictException({ error: 'ISSUER_INACTIVE' }));
    await expect(service.emitFromDto(facturaA())).rejects.toBeInstanceOf(ConflictException);
    expect(attempts()[0].status).toBe('Liberado');
  });

  it('rechaza un monId desconocido antes de pedir el CAE', async () => {
    const { service, arca } = await buildInvoicesHarness();
    await expect(service.emitFromDto(facturaA({ monId: 'EUR' }))).rejects.toBeInstanceOf(BadRequestException);
    expect(arca.emit).not.toHaveBeenCalled();
  });
});

describe('CP-1913: InvoicesService: idempotencia', () => {
  beforeEach(() => delete process.env['ARCA_MOCK']);

  it('la misma clave y el mismo comprobante devuelven el emitido sin llamar otra vez a ARCA', async () => {
    const { service, arca, comprobantes } = await buildInvoicesHarness();
    const first = await service.emitFromDto(facturaA({ clientRequestId: KEY }));
    const again = await service.emitFromDto(facturaA({ clientRequestId: KEY }));
    expect(first.isIdempotentReplay).toBe(false);
    expect(again).toMatchObject({ isIdempotentReplay: true, comprobante: { id: first.comprobante.id } });
    expect(arca.emit).toHaveBeenCalledTimes(1);
    expect(comprobantes()).toHaveLength(1);
  });

  it('CP-1964: el orden de los campos no cambia la huella del pedido', async () => {
    const { service, arca } = await buildInvoicesHarness();
    await service.emitFromDto(facturaA({ clientRequestId: KEY }));
    const reordered = Object.fromEntries(Object.entries(facturaA({ clientRequestId: KEY })).reverse());
    const again = await service.emitFromDto(reordered as any);
    expect(again.isIdempotentReplay).toBe(true);
    expect(arca.emit).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['otro receptor', { receptor: { ...RECEPTOR_RI, docNro: '30000000023' } }],
    ['otro punto de venta', { ptoVta: 2 }],
  ])('la misma clave con %s es un conflicto y no devuelve el primero', async (_name, change) => {
    const { service, arca } = await buildInvoicesHarness();
    await service.emitFromDto(facturaA({ clientRequestId: KEY }));
    await expect(service.emitFromDto(facturaA({ clientRequestId: KEY, ...change }))).rejects.toMatchObject({
      response: { error: 'IDEMPOTENCY_KEY_REUSED' },
    });
    expect(arca.emit).toHaveBeenCalledTimes(1);
  });

  it('CP-2523 (M3): un intento ya autorizado NO devuelve su comprobante si el pedido cambió: misma clave con otro importe es un conflicto', async () => {
    const { service, arca, comprobantes } = await buildInvoicesHarness();
    await service.emitFromDto(facturaA({ clientRequestId: KEY }));
    const recalculated = facturaA({ clientRequestId: KEY, impTotal: '2420.00', impNeto: '2000.00', impIVA: '420.00', iva: [{ id: 5, baseImp: '2000.00', importe: '420.00' }] });
    await expect(service.emitFromDto(recalculated)).rejects.toMatchObject({ status: 409, response: { error: 'IDEMPOTENCY_KEY_REUSED' } });
    // Tampoco con otra moneda y el mismo receptor.
    await expect(service.emitFromDto(facturaA({ clientRequestId: KEY, monId: 'DOL', monCotiz: '1000' }))).rejects.toMatchObject({ response: { error: 'IDEMPOTENCY_KEY_REUSED' } });
    expect(arca.emit).toHaveBeenCalledTimes(1);
    expect(comprobantes()).toHaveLength(1);
  });

  it('CP-2340: la fecha del pedido no cambia su huella: un reintento otro día es el mismo pedido', async () => {
    const { service, arca } = await buildInvoicesHarness();
    await service.emitFromDto(facturaA({ clientRequestId: KEY }));
    const yesterday = new Date(todayInAR().getTime() - 86_400_000).toISOString().slice(0, 10);
    const again = await service.emitFromDto(facturaA({ clientRequestId: KEY, cbteFch: yesterday }));
    expect(again.isIdempotentReplay).toBe(true);
    expect(arca.emit).toHaveBeenCalledTimes(1);
  });

  it('un comprobante de antes de los intentos se compara por lo que tiene', async () => {
    const legacy = {
      id: 'old-1',
      tenantId: TENANT,
      clientRequestId: KEY,
      issuerId: ISSUER_ID,
      puntoDeVenta: 1,
      cbteTipo: 1,
      environment: 'produccion',
      numero: 1,
      docNro: '30000000015',
      impTotal: '2972.5',
    };
    const same = await buildInvoicesHarness({ comprobantes: [legacy] });
    await expect(same.service.emitFromDto(facturaA({ clientRequestId: KEY }))).resolves.toMatchObject({
      isIdempotentReplay: true,
      comprobante: { id: 'old-1' },
    });
    expect(same.arca.emit).not.toHaveBeenCalled();

    const other = await buildInvoicesHarness({ comprobantes: [legacy] });
    await expect(
      other.service.emitFromDto(
        facturaA({ clientRequestId: KEY, impTotal: '2420.00', impNeto: '2000.00', impIVA: '420.00', iva: [{ id: 5, baseImp: '2000.00', importe: '420.00' }] }),
      ),
    ).rejects.toMatchObject({ response: { error: 'IDEMPOTENCY_KEY_REUSED' } });
  });

  it('CP-1956: la misma clave en dos series a la vez emite una sola y la otra es un conflicto', async () => {
    const { service, arca, comprobantes } = await buildInvoicesHarness();
    const results = await Promise.allSettled([
      service.emitFromDto(facturaA({ clientRequestId: KEY, ptoVta: 1 })),
      service.emitFromDto(facturaA({ clientRequestId: KEY, ptoVta: 2 })),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason.response).toMatchObject({ error: 'IDEMPOTENCY_KEY_REUSED' });
    expect(arca.emit).toHaveBeenCalledTimes(1);
    expect(comprobantes()).toHaveLength(1);
  });

  it('dos pedidos iguales a la vez no emiten dos comprobantes', async () => {
    const { service, arca, comprobantes } = await buildInvoicesHarness();
    const [a, b] = await Promise.all([
      service.emitFromDto(facturaA({ clientRequestId: KEY })),
      service.emitFromDto(facturaA({ clientRequestId: KEY })),
    ]);
    expect([a.isIdempotentReplay, b.isIdempotentReplay].sort()).toEqual([false, true]);
    expect(a.comprobante.id).toBe(b.comprobante.id);
    expect(arca.emit).toHaveBeenCalledTimes(1);
    expect(comprobantes()).toHaveLength(1);
  });

  it('sin clave cada pedido es un comprobante nuevo, con números consecutivos', async () => {
    const { service, comprobantes } = await buildInvoicesHarness();
    await service.emitFromDto(facturaA());
    await service.emitFromDto(facturaA());
    expect(comprobantes().map((c) => c.numero)).toEqual([1, 2]);
  });
});

describe('CP-1953: emisión con reserva: nada abierto durante la llamada a ARCA', () => {
  beforeEach(() => delete process.env['ARCA_MOCK']);

  it('reserva el número en una transacción corta y llama a ARCA sin ninguna transacción abierta', async () => {
    const { service, transactionsDuringArca, fake, attempts } = await buildInvoicesHarness();
    await service.emitFromDto(facturaA({ clientRequestId: KEY }));
    expect(transactionsDuringArca).toEqual([0]);
    // Una transacción para reservar y otra para cerrar.
    expect(fake.client['$transaction']).toHaveBeenCalledTimes(2);
    expect(attempts()[0]).toMatchObject({
      status: 'Autorizado',
      numero: 1,
      clientRequestId: KEY,
      environment: 'produccion',
      cae: expect.any(String),
    });
    expect(attempts()[0].requestHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('el intento guarda el pedido ya validado para poder cerrarlo si hace falta', async () => {
    const { service, attempts } = await buildInvoicesHarness();
    await service.emitFromDto(facturaA({ clientRequestId: KEY }));
    expect(attempts()[0].payload.dto).toMatchObject({ impTotal: '2972.50', cbteTipo: 1 });
    expect(attempts()[0].payload.issuer).toMatchObject({ cuit: ISSUER.cuit });
  });
});

describe('CP-1954 y CP-1955: lo que queda a medias se recupera sin emitir dos veces', () => {
  const previousMargin = process.env['ARCA_RECONCILE_MARGIN_MS'];
  beforeEach(() => {
    delete process.env['ARCA_MOCK'];
    // Sin esperar el margen de 5 minutos entre el envío y la consulta.
    process.env['ARCA_RECONCILE_MARGIN_MS'] = '0';
  });
  afterAll(() => {
    if (previousMargin === undefined) delete process.env['ARCA_RECONCILE_MARGIN_MS'];
    else process.env['ARCA_RECONCILE_MARGIN_MS'] = previousMargin;
  });

  it('CP-1954: si guardar falla después de autorizar, el CAE queda en el intento y el reintento lo guarda sin consultar ni emitir', async () => {
    const { service, arca, fake, attempts, comprobantes } = await buildInvoicesHarness();
    fake.failNext('comprobante.create', new Error('connection lost'), 3);

    await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toMatchObject({
      response: expect.objectContaining({ errorCode: 'COMPROBANTE_PERSIST_FAILED', numero: 1 }),
    });
    expect(comprobantes()).toHaveLength(0);
    expect(attempts()[0]).toMatchObject({ status: 'SinGuardar', numero: 1, cae: '70000000000001', caeFchVto: '2026-12-31' });
    expect(attempts()[0].lastError).toContain('authorized');
    expect(fake.tables['arcaRequestLog'][0]).toMatchObject({ operation: 'persistComprobante', errorCode: 'COMPROBANTE_PERSIST_FAILED' });

    arca.getLastVoucher.mockClear();
    const retry = await service.emitFromDto(facturaA({ clientRequestId: KEY }));
    expect(retry.isIdempotentReplay).toBe(true);
    expect(retry.comprobante).toMatchObject({ numero: 1, cae: '70000000000001' });
    expect(arca.emit).toHaveBeenCalledTimes(1);
    // N9: con el CAE ya guardado no hace falta ni consultar a ARCA ni comparar numeraciones.
    expect(arca.getVoucher).not.toHaveBeenCalled();
    expect(arca.getLastVoucher).not.toHaveBeenCalled();
    expect(comprobantes()).toHaveLength(1);
    expect(attempts()[0]).toMatchObject({ status: 'Autorizado', numero: 1 });
  });

  it('CP-1954: un fallo pasajero al guardar se reintenta y devuelve el comprobante', async () => {
    const { service, fake, comprobantes } = await buildInvoicesHarness();
    fake.failNext('comprobante.create', new Error('deadlock'), 1);
    const res = await service.emitFromDto(facturaA());
    expect(res.comprobante).toMatchObject({ numero: 1 });
    expect(comprobantes()).toHaveLength(1);
  });

  it('CP-1955: un tiempo de espera después de autorizar: el reintento consulta a ARCA, guarda y no vuelve a emitir', async () => {
    const { service, arca, armArca, attempts, comprobantes } = await buildInvoicesHarness();
    armArca('timeout-after');
    await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toMatchObject({
      status: 504,
      response: { errorCode: 'ARCA_OUTCOME_UNKNOWN' },
    });
    expect(comprobantes()).toHaveLength(0);
    expect(attempts()[0]).toMatchObject({ status: 'EnCurso', numero: 1 });

    const retry = await service.emitFromDto(facturaA({ clientRequestId: KEY }));
    expect(arca.getVoucher).toHaveBeenCalledWith(TENANT, ISSUER_ID, 1, 1, 1, 'produccion');
    expect(arca.emit).toHaveBeenCalledTimes(1);
    expect(retry.isIdempotentReplay).toBe(true);
    expect(retry.comprobante.numero).toBe(1);
    expect(comprobantes()).toHaveLength(1);
    expect(attempts()[0]).toMatchObject({ status: 'Autorizado', cae: '70000000000001' });
  });

  it('CP-1955: un tiempo de espera antes de autorizar: el número se libera tras DOS respuestas "no existe" y recién entonces se emite', async () => {
    const { service, arca, armArca, attempts, comprobantes } = await buildInvoicesHarness();
    armArca('timeout-before');
    await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toMatchObject({ status: 504 });

    // Primer reintento: primera respuesta 602; todavía no se libera.
    await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toMatchObject({
      response: { error: 'EMISSION_IN_PROGRESS' },
    });
    expect(attempts()[0]).toMatchObject({ status: 'EnCurso', numero: 1 });
    expect(attempts()[0].firstNotFoundAt).toBeInstanceOf(Date);
    expect(arca.emit).toHaveBeenCalledTimes(1);

    // Segundo reintento: segunda respuesta 602, se libera y se emite ese mismo número.
    const retry = await service.emitFromDto(facturaA({ clientRequestId: KEY }));
    expect(retry.isIdempotentReplay).toBe(false);
    expect(retry.comprobante.numero).toBe(1);
    expect(arca.emit).toHaveBeenCalledTimes(2);
    expect(comprobantes()).toHaveLength(1);
    // Es el mismo intento reutilizado, no uno nuevo.
    expect(attempts()).toHaveLength(1);
    expect(attempts()[0].status).toBe('Autorizado');
  });

  it('CP-1955: un intento sin resolver de otro pedido de la serie no se pisa: se pide reintentar', async () => {
    const stuck = {
      id: 'att-1',
      tenantId: TENANT,
      issuerId: ISSUER_ID,
      clientRequestId: 'otro',
      puntoDeVenta: 1,
      cbteTipo: 1,
      environment: 'produccion',
      numero: 1,
      requestHash: 'x',
      status: 'EnCurso',
      payload: {},
      impTotal: '10.00',
      lastError: null,
      createdAt: new Date(),
      sentAt: new Date(),
      inFlightUntil: new Date(Date.now() + 10 * 60_000),
      updatedAt: new Date(),
    };
    const { service, arca } = await buildInvoicesHarness({ attempts: [stuck] });
    await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toMatchObject({
      response: { error: 'EMISSION_IN_PROGRESS' },
    });
    expect(arca.emit).not.toHaveBeenCalled();
  });

  it('CP-1958: el proceso periódico concilia los intentos viejos: guarda lo autorizado y libera lo que no, con dos respuestas', async () => {
    const { service, emission, armArca, attempts, comprobantes } = await buildInvoicesHarness();
    armArca('timeout-after');
    await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toBeDefined();
    armArca('timeout-before');
    await expect(service.emitFromDto(facturaA({ clientRequestId: '7f1f3b0e-6a52-4f0c-9d43-0c1f4f4f9a12', ptoVta: 2 }))).rejects.toBeDefined();

    // Con el margen de 5 minutos todavía no se consulta nada.
    process.env['ARCA_RECONCILE_MARGIN_MS'] = String(5 * 60_000);
    expect(await emission.reconcileStale(TENANT)).toEqual({ authorized: 0, released: 0, unknown: 2, failed: 0, alerts: 0 });
    process.env['ARCA_RECONCILE_MARGIN_MS'] = '0';

    // Pasado el margen: el primero se recupera; el segundo recibe su primer 602.
    expect(await emission.reconcileStale(TENANT)).toEqual({ authorized: 1, released: 0, unknown: 1, failed: 0, alerts: 0 });
    // Con la segunda respuesta se libera.
    expect(await emission.reconcileStale(TENANT)).toEqual({ authorized: 0, released: 1, unknown: 0, failed: 0, alerts: 0 });
    expect(comprobantes()).toHaveLength(1);
    expect(attempts().map((a) => a.status).sort()).toEqual(['Autorizado', 'Liberado']);
  });

  it('CP-1958: si ARCA no contesta la conciliación deja el intento como estaba', async () => {
    const { service, emission, arca, armArca, attempts } = await buildInvoicesHarness();
    armArca('timeout-after');
    await expect(service.emitFromDto(facturaA({ clientRequestId: KEY }))).rejects.toBeDefined();
    arca.getVoucher.mockRejectedValueOnce(new Error('sin conexión'));
    expect(await emission.reconcileStale(TENANT)).toEqual({ authorized: 0, released: 0, unknown: 1, failed: 0, alerts: 0 });
    expect(attempts()[0].status).toBe('EnCurso');
  });
});

describe('CP-1957: numeración de ARCA y del sistema', () => {
  beforeEach(() => delete process.env['ARCA_MOCK']);

  it('si ARCA está adelantado el punto de venta se usó por fuera: ARCA_DESYNC y no se emite', async () => {
    const { service, arca, authorized, attempts } = await buildInvoicesHarness();
    authorized.set(`${ISSUER_ID}:1:1`, new Map([[7, { cae: 'externo', caeFchVto: '2026-12-31' }]]));
    await expect(service.emitFromDto(facturaA())).rejects.toMatchObject({
      status: 409,
      response: { error: 'ARCA_DESYNC', arcaLast: 7, systemLast: 0 },
    });
    expect(arca.emit).not.toHaveBeenCalled();
    expect(attempts()).toHaveLength(0);
  });

  it('si ARCA está atrasado respecto de lo guardado tampoco se emite', async () => {
    const { service, arca } = await buildInvoicesHarness({
      comprobantes: [{ id: 'c-1', tenantId: TENANT, issuerId: ISSUER_ID, puntoDeVenta: 1, cbteTipo: 1, environment: 'produccion', numero: 3 }],
    });
    await expect(service.emitFromDto(facturaA())).rejects.toMatchObject({ response: { error: 'ARCA_DESYNC', arcaLast: 0, systemLast: 3 } });
    expect(arca.emit).not.toHaveBeenCalled();
  });

  it('la numeración es por ambiente: lo emitido en pruebas no cuenta en producción', async () => {
    const { service, comprobantes } = await buildInvoicesHarness({
      comprobantes: [{ id: 'c-1', tenantId: TENANT, issuerId: ISSUER_ID, puntoDeVenta: 1, cbteTipo: 1, environment: 'homologacion', numero: 9 }],
    });
    await service.emitFromDto(facturaA());
    expect(comprobantes().map((c) => [c.environment, c.numero])).toEqual([['homologacion', 9], ['produccion', 1]]);
  });

  it('el ambiente se vuelve a leer justo antes de emitir: si cambió se libera el número', async () => {
    const { service, arca, fake, attempts } = await buildInvoicesHarness();
    const cert = fake.tables['arcaCertificate'][0];
    // El ambiente cambia mientras el pedido hace cola, después de reservar.
    const original = fake.client['arcaCertificate'].findFirst;
    let reads = 0;
    fake.client['arcaCertificate'].findFirst = jest.fn(async (...args: unknown[]) => {
      reads++;
      if (reads >= 2) cert.isProduction = false;
      return (original as any)(...args);
    });
    await expect(service.emitFromDto(facturaA())).rejects.toMatchObject({ response: { error: 'ENVIRONMENT_CHANGED' } });
    expect(arca.emit).not.toHaveBeenCalled();
    expect(attempts()[0].status).toBe('Liberado');
  });
});

describe('CP-1914: InvoicesService: cola de la serie', () => {
  it('los pedidos de una misma serie corren de a uno y el fallo de uno no frena al siguiente', async () => {
    const { service } = await buildInvoicesHarness();
    const order: string[] = [];
    const slow = (name: string, ms: number, fail = false) => async () => {
      order.push(`${name}:start`);
      await new Promise((resolve) => setTimeout(resolve, ms));
      order.push(`${name}:end`);
      if (fail) throw new Error(name);
      return name;
    };
    const queue = (key: string, work: () => Promise<string>) => (service as any).inQueue(key, work) as Promise<string>;

    const results = await Promise.allSettled([queue('a', slow('1', 20)), queue('a', slow('2', 5, true)), queue('a', slow('3', 1)), queue('b', slow('x', 1))]);

    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled', 'fulfilled']);
    expect(order.filter((o) => /^[123]:/.test(o))).toEqual(['1:start', '1:end', '2:start', '2:end', '3:start', '3:end']);
    // otra serie no espera a la primera
    expect(order.indexOf('x:start')).toBeLessThan(order.indexOf('1:end'));
  });
});

describe('CP-1910: InvoicesService: nota de crédito', () => {
  beforeEach(() => delete process.env['ARCA_MOCK']);

  async function withOriginal(extra: Record<string, unknown> = {}) {
    const harness = await buildInvoicesHarness();
    // Factura A por 1000 de neto al 21 % (1210) como original, salvo que se pida otra.
    const original = await harness.service.emitFromDto(
      facturaA({ impTotal: '1210.00', impNeto: '1000.00', impIVA: '210.00', iva: [{ id: 5, baseImp: '1000.00', importe: '210.00' }], ...extra }),
    );
    return { ...harness, original: original.comprobante };
  }
  const nc = (total: string, neto: string, iva: string, overrides: Record<string, unknown> = {}) =>
    facturaA({
      cbteTipo: 3,
      impTotal: total,
      impNeto: neto,
      impIVA: iva,
      iva: [{ id: 5, baseImp: neto, importe: iva }],
      cbtesAsoc: [{ tipo: 1, ptoVta: 1, nro: 1 }],
      ...overrides,
    });

  it('queda vinculada al comprobante que acredita y lleva el CUIT del emisor y la fecha del original', async () => {
    const { service, original, arca, comprobantes } = await withOriginal();
    await service.emitNotaCreditoFromDto(nc('121.00', '100.00', '21.00'));
    expect(comprobantes()[1].originalComprobanteId).toBe(original.id);
    const asoc = arca.emitNotaCredito.mock.calls[1][2].cbtesAsoc[0];
    expect(asoc).toMatchObject({ tipo: 1, ptoVta: 1, nro: 1, cuit: ISSUER.cuit });
    expect(asoc.fecha.toISOString().slice(0, 10)).toBe(TODAY);
  });

  it('CP-1959: una nota de crédito sin el original en el sistema es un 409 y no se emite', async () => {
    const { service, arca } = await buildInvoicesHarness();
    await expect(service.emitNotaCreditoFromDto(nc('121.00', '100.00', '21.00') as any)).rejects.toMatchObject({
      status: 409,
      response: { error: 'ORIGINAL_NOT_FOUND' },
    });
    expect(arca.emitNotaCredito).not.toHaveBeenCalled();
  });

  it('CP-1959: tampoco acepta como original uno de otro ambiente', async () => {
    const { service, comprobantes } = await withOriginal();
    comprobantes()[0].environment = 'simulado';
    await expect(service.emitNotaCreditoFromDto(nc('121.00', '100.00', '21.00') as any)).rejects.toMatchObject({
      response: { error: 'ORIGINAL_NOT_FOUND' },
    });
  });

  it('CP-1959: va al mismo receptor que el original', async () => {
    const { service, arca } = await withOriginal();
    const other = { ...RECEPTOR_RI, docNro: '30000000023' };
    await expect(service.emitNotaCreditoFromDto(nc('121.00', '100.00', '21.00', { receptor: other }) as any)).rejects.toMatchObject({
      response: { error: 'CREDIT_NOTE_RECEPTOR_MISMATCH' },
    });
    expect(arca.emitNotaCredito).toHaveBeenCalledTimes(1);
  });

  it('CP-1959: una nota de crédito no se asocia a otra nota de crédito', async () => {
    const { service, comprobantes } = await withOriginal();
    await service.emitNotaCreditoFromDto(nc('121.00', '100.00', '21.00'));
    comprobantes()[1].numero = 5;
    await expect(
      service.emitNotaCreditoFromDto(nc('121.00', '100.00', '21.00', { cbtesAsoc: [{ tipo: 3, ptoVta: 1, nro: 5 }] }) as any),
    ).rejects.toBeDefined();
  });

  it('no supera lo que queda por acreditar, sumando las notas anteriores', async () => {
    const { service, arca } = await withOriginal();
    await service.emitNotaCreditoFromDto(nc('847.00', '700.00', '147.00'));
    await expect(service.emitNotaCreditoFromDto(nc('363.01', '300.01', '63.00'))).rejects.toMatchObject({
      response: { error: 'CREDIT_NOTE_EXCEEDS_ORIGINAL', remaining: '363.00' },
    });
    expect(arca.emitNotaCredito).toHaveBeenCalledTimes(2);
    await expect(service.emitNotaCreditoFromDto(nc('363.00', '300.00', '63.00'))).resolves.toBeDefined();
  });

  it('CP-1962: tampoco supera el tope de una alícuota que el original no tiene', async () => {
    const { service } = await withOriginal();
    // El total entra (el original es de 1210) pero la alícuota de 10,5 % no existe en el original.
    const wrongRate = facturaA({
      cbteTipo: 3,
      impTotal: '110.50',
      impNeto: '100.00',
      impIVA: '10.50',
      iva: [{ id: 4, baseImp: '100.00', importe: '10.50' }],
      cbtesAsoc: [{ tipo: 1, ptoVta: 1, nro: 1 }],
    });
    await expect(service.emitNotaCreditoFromDto(wrongRate)).rejects.toMatchObject({ response: { error: 'CREDIT_NOTE_EXCEEDS_ORIGINAL' } });
  });

  it('CP-1960: dos notas simultáneas desde puntos de venta distintos no superan el original', async () => {
    const { service, arca } = await withOriginal();
    // Cada una por 700 de neto: solo una cabe en 1000.
    const results = await Promise.allSettled([
      service.emitNotaCreditoFromDto(nc('847.00', '700.00', '147.00', { ptoVta: 1 })),
      service.emitNotaCreditoFromDto(nc('847.00', '700.00', '147.00', { ptoVta: 2 })),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason.response).toMatchObject({ error: 'CREDIT_NOTE_EXCEEDS_ORIGINAL' });
    expect(arca.emitNotaCredito).toHaveBeenCalledTimes(2); // la factura y una nota
  });

  it('la nota y el comprobante tienen que ser de la misma moneda', async () => {
    const { service, comprobantes } = await withOriginal();
    comprobantes()[0].monId = 'DOL';
    await expect(service.emitNotaCreditoFromDto(nc('121.00', '100.00', '21.00'))).rejects.toMatchObject({
      response: { error: 'ASSOCIATED_CURRENCY_MISMATCH' },
    });
  });

  it('CP-1961: anular un comprobante sin notas lo acredita completo, con la fecha de hoy y el mismo desglose', async () => {
    const { service, original, arca } = await withOriginal({
      impTotal: '3002.50',
      impTrib: '30.00',
      tributos: [{ id: 2, desc: 'IIBB', baseImp: '2500.00', alic: '1.20', importe: '30.00' }],
      iva: [
        { id: 4, baseImp: '500.00', importe: '52.50' },
        { id: 5, baseImp: '2000.00', importe: '420.00' },
      ],
      impNeto: '2500.00',
      impIVA: '472.50',
    });
    await service.voidComprobante(original.id, { clientRequestId: KEY });
    const payload = arca.emitNotaCredito.mock.calls[1][2];
    expect(payload).toMatchObject({ cbteTipo: 3, amount: '3002.50', impTrib: '30.00', cbtesAsoc: [{ tipo: 1, ptoVta: 1, nro: 1 }] });
    expect(payload.cbteFch.toISOString().slice(0, 10)).toBe(TODAY);
    expect(payload.tributos).toHaveLength(1);
  });

  it('CP-1961: anular un comprobante con notas parciales acredita solo el saldo, total y por alícuota', async () => {
    const { service, original, arca, comprobantes } = await withOriginal();
    await service.emitNotaCreditoFromDto(nc('363.00', '300.00', '63.00'));
    await service.voidComprobante(original.id);
    const payload = arca.emitNotaCredito.mock.calls[2][2];
    expect(payload).toMatchObject({ amount: '847.00', impNeto: '700.00', impIVA: '147.00', ivaArray: [{ Id: 5, BaseImp: 700, Importe: 147 }] });
    expect(comprobantes()).toHaveLength(3);
    // Ya no queda nada por acreditar.
    await expect(service.voidComprobante(original.id)).rejects.toMatchObject({ response: { error: 'ALREADY_FULLY_CREDITED' } });
  });

  it('una nota de crédito no se anula con otra', async () => {
    const { service, comprobantes } = await withOriginal();
    await service.emitNotaCreditoFromDto(nc('121.00', '100.00', '21.00'));
    await expect(service.voidComprobante(comprobantes()[1].id)).rejects.toMatchObject({ response: { error: 'CANNOT_VOID_CREDIT_NOTE' } });
  });
});
