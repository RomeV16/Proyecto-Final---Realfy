/**
 * CP-2773 (M2), CP-2774 (M3) y CP-2782 (N2): intentos que vienen de una marca de emisión retirada (sin pedido, con serie y número). Bloquean
 * su cobro y no la serie; el conciliador los consulta en ARCA y los registra por el camino protegido o los cierra con dos
 * respuestas «no existe»; la sincronización de la numeración no se cae con ellos.
 */
import { EmissionService, LEGACY_HASH } from './emission.service';
import { ISSUER_ID, TENANT, buildInvoicesHarness } from './invoices.testing';
import { invoicingBlock } from './payment-invoice-guard';
import { todayInAR, todayIsoInAR } from '@realfy/shared';

const PAYMENT_ID = '11111111-1111-4111-8111-111111111113';
const OLD = () => new Date(Date.now() - 60 * 60_000);

describe('intentos heredados de una marca de emisión retirada', () => {
  const savedMargin = process.env['ARCA_RECONCILE_MARGIN_MS'];
  beforeEach(() => {
    delete process.env['ARCA_MOCK'];
    process.env['ARCA_RECONCILE_MARGIN_MS'] = '0';
  });
  afterEach(() => {
    if (savedMargin === undefined) delete process.env['ARCA_RECONCILE_MARGIN_MS'];
    else process.env['ARCA_RECONCILE_MARGIN_MS'] = savedMargin;
  });

  async function setup() {
    const harness = await buildInvoicesHarness({ environment: 'produccion' });
    harness.fake.tables['payment'].push({ id: PAYMENT_ID, tenantId: TENANT, voidedAt: null });
    const emission = harness.emission as EmissionService;
    const legacy = (over: Record<string, unknown> = {}) => {
      const row = {
        id: 'legacy-1',
        tenantId: TENANT,
        issuerId: ISSUER_ID,
        clientRequestId: 'marca-1',
        puntoDeVenta: 1,
        cbteTipo: 1,
        environment: 'produccion',
        numero: null,
        requestHash: LEGACY_HASH,
        status: 'EnCurso',
        payload: {
          legacyClaim: 'c-1',
          // Lo que la marca sabía del cobro: el documento del receptor y el total (coincide con el comprobante de `grant`).
          draft: { docTipo: 99, docNro: '0', impTotal: '1000.00' },
          legacy: { numero: 1, puntoDeVenta: 1, cbteTipo: 1 },
        },
        impTotal: '1000.00',
        cae: null,
        caeFchVto: null,
        comprobanteId: null,
        paymentId: PAYMENT_ID,
        lastError: null,
        sentAt: OLD(),
        reservedAt: OLD(),
        createdAt: OLD(),
        inFlightUntil: OLD(),
        firstNotFoundAt: null,
        claimedUntil: null,
        ...over,
      };
      harness.fake.tables['emissionAttempt'].push(row);
      return row;
    };
    const grant = (numero: number, cae = '70000000000009') => {
      // Fechas relativas a hoy: con una fija, a los diez días el comprobante queda fuera de la ventana de ARCA.
      const hoy = todayInAR();
      const caeFchVto = new Date(hoy.getTime() + 10 * 86_400_000).toISOString().slice(0, 10);
      harness.authorized.set(`${ISSUER_ID}:1:1`, new Map([[numero, { cae, caeFchVto, impTotal: '1000.00', docNro: '0', docTipo: 99, cbteFch: todayIsoInAR() }]]));
    };
    return { ...harness, emission, legacy, grant };
  }

  it('CP-2774 — un heredado «en curso» bloquea SU cobro (resultado desconocido) pero no la serie: otra emisión sigue', async () => {
    const { fake, legacy, emission } = await setup();
    const row = legacy();
    const block = await invoicingBlock(fake.client, PAYMENT_ID);
    expect(block).toMatchObject({ code: 'RESULT_UNKNOWN', claimId: row.id });
    // La serie no está bloqueada: el número esperado se calcula sin esperar al heredado.
    await expect(emission.expectedNumber({ tenantId: TENANT, issuerId: ISSUER_ID, puntoDeVenta: 1, cbteTipo: 11, environment: 'produccion' })).resolves.toBeGreaterThanOrEqual(1);
  });

  it('CP-2773 — con el comprobante en ARCA, el conciliador lo registra por el camino protegido con lo que devuelve la consulta, con auditoría', async () => {
    const { legacy, grant, emission, comprobantes, attempts, audit } = await setup();
    legacy();
    grant(1);
    const outcome = await emission.retry(TENANT, 'legacy-1');
    expect(outcome.kind).toBe('authorized');
    expect(comprobantes()).toHaveLength(1);
    expect(comprobantes()[0]).toMatchObject({ paymentId: PAYMENT_ID, cae: '70000000000009', numero: 1, receptorName: null });
    expect(comprobantes()[0].requiresCreditNote).toBeFalsy();
    expect(attempts()[0]).toMatchObject({ status: 'Autorizado', numero: 1, comprobanteId: comprobantes()[0].id });
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ metadata: expect.objectContaining({ operation: 'comprobante.registered-from-legacy-claim', legacyClaim: 'c-1' }) }),
    );
  });

  it('CP-2773 — si el cobro se anuló, queda registrado marcado «requiere nota de crédito», con aviso', async () => {
    const { legacy, grant, emission, comprobantes, fake } = await setup();
    legacy();
    grant(1);
    fake.tables['payment'][0].voidedAt = new Date();
    await emission.retry(TENANT, 'legacy-1');
    expect(comprobantes()[0]).toMatchObject({ requiresCreditNote: true });
    expect(fake.tables['notification'].length).toBeGreaterThan(0);
  });

  it('CP-2773 — un heredado con CAE conocido: el mismo CAE se registra; otro CAE o ningún comprobante NO lo libera ni lo registra', async () => {
    const { legacy, grant, emission, comprobantes, attempts } = await setup();
    legacy({ status: 'SinGuardar', numero: 1, cae: 'CAE-DE-LA-MARCA' });
    grant(1, 'OTRO-CAE');
    expect((await emission.retry(TENANT, 'legacy-1')).kind).toBe('failed');
    expect(comprobantes()).toHaveLength(0);
    expect(attempts()[0].status).toBe('SinGuardar');
    grant(1, 'CAE-DE-LA-MARCA');
    expect((await emission.retry(TENANT, 'legacy-1')).kind).toBe('authorized');
    expect(comprobantes()).toHaveLength(1);
  });

  it('CP-2774 — ARCA confirma dos veces que no existe: se cierra; con CAE conocido nunca se libera solo', async () => {
    const { legacy, emission, attempts } = await setup();
    legacy();
    expect((await emission.retry(TENANT, 'legacy-1')).kind).toBe('pending');
    expect(attempts()[0].firstNotFoundAt).toBeInstanceOf(Date);
    expect((await emission.retry(TENANT, 'legacy-1')).kind).toBe('released');
    expect(attempts()[0].status).toBe('Liberado');

    const other = await setup();
    other.legacy({ id: 'legacy-2', clientRequestId: 'marca-2', status: 'SinGuardar', numero: 1, cae: 'CAE-CONOCIDO' });
    expect((await other.emission.retry(TENANT, 'legacy-2')).kind).toBe('failed');
    expect(other.attempts()[0].status).toBe('SinGuardar');
  });

  it('CP-2782 (N2) — un heredado SIN CAE no se adueña del comprobante de otra emisión: la nueva emisión toma el número y el heredado queda sin resolver, con aviso', async () => {
    const { service, legacy, emission, comprobantes, attempts, fake } = await setup();
    legacy();
    // Otra emisión (otro receptor y otro total) toma el número 1 de la serie, que el heredado también conocía.
    const fresh = await service.emitFromDto({
      issuerId: ISSUER_ID,
      ptoVta: 1,
      cbteTipo: 1,
      concepto: 1,
      cbteFch: new Date().toISOString().slice(0, 10),
      receptor: { docTipo: 80, docNro: '20222222223', businessName: 'Otro Cliente', fiscalCondition: 'ResponsableInscripto', condicionIVAReceptorId: 1 },
      iva: [{ id: 5, baseImp: '2000.00', importe: '420.00' }],
      impTotal: '2420.00',
      impNeto: '2000.00',
      impIVA: '420.00',
      impTotConc: '0.00',
      impOpEx: '0.00',
      impTrib: '0.00',
      monId: 'PES',
      monCotiz: '1',
      clientRequestId: '9a1f3b0e-6a52-4f0c-9d43-0c1f4f4f9a77',
    } as never);
    expect(fresh.comprobante.numero).toBe(1);
    const outcome = await emission.retry(TENANT, 'legacy-1');
    expect(outcome.kind).toBe('failed');
    expect(comprobantes()).toHaveLength(1);
    expect(comprobantes()[0]).toMatchObject({ id: fresh.comprobante.id, docNro: '20222222223' });
    expect(comprobantes()[0].paymentId ?? null).toBeNull();
    const legacyRow = attempts().find((a) => a.id === 'legacy-1')!;
    expect(legacyRow.status).toBe('EnCurso');
    expect(legacyRow.lastError).toMatch(/does not match|already belongs/);
    expect(fake.tables['notification'].some((n) => n.entityType === 'EmissionAttempt' && n.entityId === 'legacy-1')).toBe(true);
  });

  it('CP-2782 (N2) — un comprobante de ARCA que no coincide con el documento o el total de la marca no se registra, ni sin otro intento sobre ese número', async () => {
    const { legacy, grant, emission, comprobantes, attempts } = await setup();
    legacy({ payload: { legacyClaim: 'c-1', draft: { docTipo: 80, docNro: '20000000028', impTotal: '1000.00' }, legacy: { numero: 1, puntoDeVenta: 1, cbteTipo: 1 } } });
    grant(1);
    expect((await emission.retry(TENANT, 'legacy-1')).kind).toBe('failed');
    expect(comprobantes()).toHaveLength(0);
    expect(attempts()[0].status).toBe('EnCurso');
    // Una marca que no sabe nada de su cobro (sin borrador) tampoco se adueña de nada.
    attempts()[0].payload = { legacyClaim: 'c-1', legacy: { numero: 1, puntoDeVenta: 1, cbteTipo: 1 } };
    expect((await emission.retry(TENANT, 'legacy-1')).kind).toBe('failed');
    expect(comprobantes()).toHaveLength(0);
  });

  it('CP-2773 — la sincronización de la numeración no se cae con un heredado liberado del mismo total y registra el heredado con CAE', async () => {
    const { legacy, grant, emission, comprobantes } = await setup();
    legacy({ id: 'legacy-lib', clientRequestId: 'marca-lib', status: 'Liberado', numero: null });
    legacy({ id: 'legacy-cae', clientRequestId: 'marca-cae' });
    grant(1);
    const series = { tenantId: TENANT, issuerId: ISSUER_ID, puntoDeVenta: 1, cbteTipo: 1, environment: 'produccion' as const };
    const result = await emission.syncNumbering(series, { cuit: '20111111112', businessName: 'Inmobiliaria', fiscalCondition: 'Monotributista', businessAddress: null, ingresosBrutos: null });
    expect(result).toMatchObject({ recovered: 1, external: 0 });
    expect(comprobantes()).toHaveLength(1);
    expect(comprobantes()[0]).toMatchObject({ paymentId: PAYMENT_ID, numero: 1 });
  });
});
