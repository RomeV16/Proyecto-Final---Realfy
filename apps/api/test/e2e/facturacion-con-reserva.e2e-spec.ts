import { readFileSync } from 'fs';
import { join } from 'path';
import { randomBytes, randomUUID } from 'crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import * as forge from 'node-forge';
import { EmitInvoiceDtoSchema, FiscalCondition, UserRole, todayInAR } from '@realfy/shared';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  createTestUser,
  createUserDirect,
  loginUser,
} from '../helpers/test-utils';
import { rawPrisma } from '../helpers/raw-prisma';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { EmissionService } from '../../src/modules/invoices/emission.service';
import { InvoicesService } from '../../src/modules/invoices/invoices.service';
import { FiscalScheduler } from '../../src/modules/invoices/fiscal.scheduler';
import { ArcaService } from '../../src/modules/invoices/arca/arca.service';
import { ClsService } from 'nestjs-cls';
import { TenantContextService } from '../../src/common/tenant/tenant-context.service';
import { MockAfip, resetAfipMock } from '../../src/modules/invoices/arca/__mocks__/afip-mock';

/**
 * Emisión con reserva sobre una base real y el simulador de ARCA (ARCA_MOCK=1): los cortes que no se pueden
 * provocar en una prueba unitaria. El simulador numera desde la base, recuerda lo que autorizó y falla a pedido:
 * rechazo, tiempo de espera antes de autorizar y tiempo de espera después de autorizar.
 */

interface WizardCase {
  name: string;
  expected: { path: string; body: Record<string, any> };
}
const FIXTURE: { cases: WizardCase[] } = JSON.parse(
  readFileSync(join(__dirname, '..', 'fixtures', 'asistente-factura.json'), 'utf8'),
);

const TODAY = todayInAR().toISOString().slice(0, 10);
const FIRST_OF_MONTH = `${TODAY.slice(0, 8)}01`;
const RI_CUIT = '30-00000002-3';
const MONO_CUIT = '30-00000003-1';

describe('Emisión con reserva y conciliación (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const previousArcaMock = process.env['ARCA_MOCK'];
  const previousMasterKey = process.env['ARCA_MASTER_KEY'];
  const previousMargin = process.env['ARCA_RECONCILE_MARGIN_MS'];
  const previousProduction = process.env['ARCA_PRODUCTION_ENABLED'];

  beforeAll(async () => {
    process.env['ARCA_MOCK'] = '1';
    // Sin esperar los 5 minutos de margen entre el envío y la consulta.
    process.env['ARCA_RECONCILE_MARGIN_MS'] = '0';
    process.env['ARCA_PRODUCTION_ENABLED'] = '1';
    process.env['ARCA_MASTER_KEY'] = previousMasterKey ?? randomBytes(32).toString('base64');
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await teardownTestApp();
    if (previousArcaMock === undefined) delete process.env['ARCA_MOCK'];
    else process.env['ARCA_MOCK'] = previousArcaMock;
    if (previousMasterKey === undefined) delete process.env['ARCA_MASTER_KEY'];
    else process.env['ARCA_MASTER_KEY'] = previousMasterKey;
    if (previousMargin === undefined) delete process.env['ARCA_RECONCILE_MARGIN_MS'];
    else process.env['ARCA_RECONCILE_MARGIN_MS'] = previousMargin;
    if (previousProduction === undefined) delete process.env['ARCA_PRODUCTION_ENABLED'];
    else process.env['ARCA_PRODUCTION_ENABLED'] = previousProduction;
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    resetAfipMock();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    resetAfipMock();
  });

  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function tenantWithAdmin() {
    const { accessToken, user } = await createTestUser(app);
    return { token: accessToken, tenantId: user.tenantId as string };
  }

  async function createIssuer(token: string, cuit: string, fiscalCondition: FiscalCondition, pdvs = [1]) {
    const res = await http()
      .post('/api/invoices/issuers')
      .set(auth(token))
      .send({ cuit, businessName: `Emisor ${cuit}`, fiscalCondition })
      .expect(201);
    for (const number of pdvs) {
      await http().post(`/api/invoices/issuers/${res.body.id}/pdv`).set(auth(token)).send({ number }).expect(201);
    }
    return res.body.id as string;
  }

  /** Factura C a consumidor final (caso 0 del asistente) con los importes pedidos. */
  function facturaC(issuerId: string, overrides: Record<string, any> = {}) {
    const body = JSON.parse(JSON.stringify(FIXTURE.cases[0].expected.body));
    return {
      ...body,
      issuerId,
      clientRequestId: randomUUID(),
      cbteFch: TODAY,
      fchServDesde: FIRST_OF_MONTH,
      fchServHasta: TODAY,
      fchVtoPago: TODAY,
      renglones: [{ descripcion: 'Servicio', cantidad: '1', precioUnitario: '1000.00', alicuotaId: 5 }],
      impTotal: '1000.00',
      impNeto: '1000.00',
      ...overrides,
    };
  }

  /** Factura A a un responsable inscripto: 1000 de neto al 21 %. */
  function facturaA(issuerId: string, overrides: Record<string, any> = {}) {
    const body = JSON.parse(JSON.stringify(FIXTURE.cases[1].expected.body));
    return {
      ...body,
      issuerId,
      clientRequestId: randomUUID(),
      cbteFch: TODAY,
      concepto: 1,
      fchServDesde: undefined,
      fchServHasta: undefined,
      fchVtoPago: undefined,
      renglones: [{ descripcion: 'Honorarios', cantidad: '1', precioUnitario: '1000.00', alicuotaId: 5 }],
      impTotal: '1210.00',
      impNeto: '1000.00',
      impIVA: '210.00',
      iva: [{ id: 5, baseImp: '1000.00', importe: '210.00' }],
      ...overrides,
    };
  }

  const creditNote = (original: any, total: string, overrides: Record<string, any> = {}) => {
    const neto = (Number(total) / 1.21).toFixed(2);
    const iva = (Number(total) - Number(neto)).toFixed(2);
    return {
      ...JSON.parse(JSON.stringify(FIXTURE.cases[3].expected.body)),
      issuerId: original.issuerId,
      clientRequestId: randomUUID(),
      cbteFch: TODAY,
      cbteTipo: 3,
      renglones: undefined,
      impTotal: total,
      impNeto: neto,
      impIVA: iva,
      iva: [{ id: 5, baseImp: neto, importe: iva }],
      cbtesAsoc: [{ tipo: original.cbteTipo, ptoVta: original.puntoDeVenta, nro: original.numero }],
      ...overrides,
    };
  };

  // ─── Cortes después de autorizar ──────────────────────────

  describe('lo que queda a medias se recupera sin duplicados', () => {
    it('CP-1954: si guardar falla después de autorizar, el CAE queda en el intento y el reintento lo guarda sin consultar a ARCA', async () => {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      const body = facturaC(issuerId);

      // El guardado falla las tres veces que se reintenta; ARCA (el simulador) ya autorizó el número 1.
      const persist = jest.spyOn(app.get(EmissionService), 'persistFromAttempt').mockRejectedValue(new Error('conexión perdida'));
      const failed = await http().post('/api/invoices/emit').set(auth(token)).send(body);
      expect(failed.status).toBe(500);
      expect(failed.body).toMatchObject({ errorCode: 'COMPROBANTE_PERSIST_FAILED', numero: 1 });
      expect(persist).toHaveBeenCalledTimes(3);
      expect(await rawPrisma().comprobante.count()).toBe(0);
      expect((await rawPrisma().emissionAttempt.findMany())[0]).toMatchObject({ status: 'SinGuardar', numero: 1, caeFchVto: expect.any(String) });

      // Con la base de vuelta, el mismo pedido guarda el CAE que ya estaba en el intento: no pide otro.
      persist.mockRestore();
      const retry = await http().post('/api/invoices/emit').set(auth(token)).send(body);
      expect(retry.status).toBe(201);
      expect(retry.headers['x-idempotent-replay']).toBe('true');
      expect(retry.body).toMatchObject({ numero: 1, environment: 'simulado' });
      expect(await rawPrisma().comprobante.count()).toBe(1);
      expect((await rawPrisma().emissionAttempt.findMany())[0]).toMatchObject({ status: 'Autorizado', comprobanteId: retry.body.id });

      // El número siguiente es el 2: no se salteó ni se repitió nada.
      const next = await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId)).expect(201);
      expect(next.body.numero).toBe(2);
    });

    it('CP-1955: un tiempo de espera después de autorizar no genera un duplicado al reintentar', async () => {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      const body = facturaC(issuerId);

      MockAfip.armFailure('timeout-after');
      const timedOut = await http().post('/api/invoices/emit').set(auth(token)).send(body);
      expect(timedOut.status).toBe(504);
      expect(timedOut.body.errorCode).toBe('ARCA_OUTCOME_UNKNOWN');
      expect(await rawPrisma().comprobante.count()).toBe(0);

      const retry = await http().post('/api/invoices/emit').set(auth(token)).send(body).expect(201);
      expect(retry.body.numero).toBe(1);
      expect(await rawPrisma().comprobante.count()).toBe(1);
      // El próximo número es el 2: ARCA autorizó una sola vez.
      const next = await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId)).expect(201);
      expect(next.body.numero).toBe(2);
    });

    it('CP-1955: un tiempo de espera antes de autorizar: el número se libera tras dos respuestas "no existe" y el reintento emite ese mismo', async () => {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      const body = facturaC(issuerId);

      MockAfip.armFailure('timeout-before');
      expect((await http().post('/api/invoices/emit').set(auth(token)).send(body)).status).toBe(504);
      // La primera consulta dice "no existe": todavía no se libera.
      const first = await http().post('/api/invoices/emit').set(auth(token)).send(body);
      expect(first.status).toBe(409);
      expect(first.body.errorCode).toBe('EMISSION_IN_PROGRESS');
      // La segunda lo confirma y se emite ese mismo número.
      const retry = await http().post('/api/invoices/emit').set(auth(token)).send(body).expect(201);
      expect(retry.body.numero).toBe(1);
      expect(await rawPrisma().emissionAttempt.count()).toBe(1);
    });

    it('un rechazo de ARCA libera el número y deja el intento cerrado', async () => {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      MockAfip.armFailure('reject');
      const res = await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId));
      expect(res.status).toBe(422);
      expect(res.body.errorCode).toBe('ARCA_REJECTED');
      // CP-3498: el motivo que informa ARCA viaja aparte, como texto, para mostrarlo debajo del texto traducido.
      expect(typeof res.body.detail).toBe('string');
      expect(res.body.detail).toBe(res.body.message);
      expect(res.body.afipCode).toBe('10015');
      expect((await rawPrisma().emissionAttempt.findMany())[0]).toMatchObject({ status: 'Liberado', numero: null });
      const ok = await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId)).expect(201);
      expect(ok.body.numero).toBe(1);
    });

    it('CP-2770 (A1): tras un rechazo, repetir la MISMA clave pasada la ventana de inicio emite: la reserva reutilizada cuenta desde que se reutiliza', async () => {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      const body = facturaC(issuerId, { clientRequestId: randomUUID() });
      MockAfip.armFailure('reject');
      expect((await http().post('/api/invoices/emit').set(auth(token)).send(body)).status).toBe(422);
      const released = (await rawPrisma().emissionAttempt.findMany())[0];
      expect(released.status).toBe('Liberado');
      // Pasa más que la ventana de inicio (60 s) desde la primera reserva: el reloj se adelanta moviendo la reserva original.
      const old = new Date(Date.now() - 5 * 60_000);
      await rawPrisma().$executeRawUnsafe('UPDATE emission_attempts SET "createdAt" = $1, "updatedAt" = $1 WHERE id = $2', old, released.id);
      await rawPrisma().$executeRawUnsafe('UPDATE emission_attempts SET "reservedAt" = $1 WHERE id = $2', old, released.id);
      const retry = await http().post('/api/invoices/emit').set(auth(token)).send(body);
      expect(retry.status).toBe(201);
      expect(retry.body.numero).toBe(1);
      expect(await rawPrisma().emissionAttempt.count()).toBe(1);
      expect((await rawPrisma().emissionAttempt.findMany())[0]).toMatchObject({ status: 'Autorizado' });
    });

    it('CP-1958: el proceso periódico concilia un intento viejo que quedó autorizado sin guardarse', async () => {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      MockAfip.armFailure('timeout-after');
      expect((await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId))).status).toBe(504);

      const scheduler = app.get(FiscalScheduler);
      // Dentro del margen de 5 minutos no se toca.
      process.env['ARCA_RECONCILE_MARGIN_MS'] = String(5 * 60_000);
      expect(await scheduler.reconcileEmissions()).toEqual({ authorized: 0, released: 0, unknown: 1, failed: 0 });
      process.env['ARCA_RECONCILE_MARGIN_MS'] = '0';
      expect(await scheduler.reconcileEmissions()).toEqual({ authorized: 1, released: 0, unknown: 0, failed: 0 });
      expect(await rawPrisma().comprobante.count()).toBe(1);
    });
  });

  // ─── Idempotencia en paralelo ─────────────────────────────

  describe('claves de idempotencia', () => {
    it('CP-1956: la misma clave en dos series a la vez emite un solo comprobante', async () => {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista, [1, 2]);
      const clientRequestId = randomUUID();
      const [a, b] = await Promise.all([
        http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId, { clientRequestId, ptoVta: 1 })),
        http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId, { clientRequestId, ptoVta: 2 })),
      ]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      const loser = a.status === 409 ? a : b;
      expect(loser.body.error).toBe('IDEMPOTENCY_KEY_REUSED');
      expect(await rawPrisma().comprobante.count()).toBe(1);
      expect(await rawPrisma().emissionAttempt.count()).toBe(1);
    });

    it('CP-1956: entre procesos (sin la cola en memoria) la reserva de la base impide emitir dos veces', async () => {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      // Dos instancias de la API no comparten la cola en memoria de una serie: acá se la saca de en medio.
      jest.spyOn(app.get(InvoicesService) as any, 'inQueue').mockImplementation((...args: any[]) => (args[1] as () => Promise<unknown>)());
      const post = (body: Record<string, unknown>) => http().post('/api/invoices/emit').set(auth(token)).send(body);

      // El mismo pedido dos veces a la vez: un solo comprobante.
      const same = facturaC(issuerId);
      const twins = await Promise.all([post(same), post(same)]);
      expect(twins.map((r) => r.status).sort()).toEqual(expect.arrayContaining([201]));
      for (const res of twins) expect([201, 409]).toContain(res.status);
      for (const res of twins.filter((r) => r.status === 409)) expect(res.body.errorCode).toBe('EMISSION_IN_PROGRESS');
      expect(await rawPrisma().comprobante.count()).toBe(1);

      // Dos pedidos distintos de la misma serie a la vez: números distintos y consecutivos, o uno espera.
      const pair = await Promise.all([post(facturaC(issuerId)), post(facturaC(issuerId))]);
      const created = pair.filter((r) => r.status === 201);
      expect(created.length).toBeGreaterThanOrEqual(1);
      for (const res of pair.filter((r) => r.status !== 201)) expect(res.body.errorCode).toBe('EMISSION_IN_PROGRESS');
      const numbers = (await rawPrisma().comprobante.findMany({ orderBy: { numero: 'asc' } })).map((c) => c.numero);
      expect(numbers).toEqual(Array.from({ length: numbers.length }, (_, i) => i + 1));
    });
  });

  // ─── Notas de crédito ─────────────────────────────────────

  describe('notas de crédito', () => {
    async function withInvoice() {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, RI_CUIT, FiscalCondition.ResponsableInscripto, [1, 2]);
      const original = (await http().post('/api/invoices/emit').set(auth(token)).send(facturaA(issuerId)).expect(201)).body;
      return { token, issuerId, original };
    }

    it('CP-1959: una nota de crédito sobre un comprobante que el sistema no emitió es un 409', async () => {
      const { token, issuerId } = await withInvoice();
      const external = creditNote({ issuerId, cbteTipo: 1, puntoDeVenta: 1, numero: 999 }, '100.00');
      const res = await http().post('/api/invoices/emit-nc').set(auth(token)).send(external);
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('ORIGINAL_NOT_FOUND');
    });

    it('CP-1960: dos notas simultáneas desde puntos de venta distintos no superan el original', async () => {
      const { token, original } = await withInvoice();
      // Cada una por 847 (700 de neto): en el original de 1210 solo cabe una.
      const [a, b] = await Promise.all([
        http().post('/api/invoices/emit-nc').set(auth(token)).send(creditNote(original, '847.00', { ptoVta: 1 })),
        http().post('/api/invoices/emit-nc').set(auth(token)).send(creditNote(original, '847.00', { ptoVta: 2 })),
      ]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      const loser = a.status === 409 ? a : b;
      expect(loser.body.error).toBe('CREDIT_NOTE_EXCEEDS_ORIGINAL');
      const notes = await rawPrisma().comprobante.findMany({ where: { originalComprobanteId: original.id } });
      expect(notes).toHaveLength(1);
    });

    it('CP-1961: anular un comprobante con una nota parcial acredita el saldo', async () => {
      const { token, original } = await withInvoice();
      await http().post('/api/invoices/emit-nc').set(auth(token)).send(creditNote(original, '363.00')).expect(201);
      const voided = await http().post(`/api/invoices/${original.id}/void`).set(auth(token)).send({}).expect(201);
      expect(Number(voided.body.impTotal)).toBe(847);
      // Ya está todo acreditado.
      const again = await http().post(`/api/invoices/${original.id}/void`).set(auth(token)).send({});
      expect(again.status).toBe(409);
      expect(again.body.error).toBe('ALREADY_FULLY_CREDITED');
    });

    it('CP-1962: la nota no supera el tope de una alícuota aunque el total alcance', async () => {
      const { token, original } = await withInvoice();
      const wrongRate = creditNote(original, '110.50', {
        impNeto: '100.00',
        impIVA: '10.50',
        iva: [{ id: 4, baseImp: '100.00', importe: '10.50' }],
      });
      const res = await http().post('/api/invoices/emit-nc').set(auth(token)).send(wrongRate);
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('CREDIT_NOTE_EXCEEDS_ORIGINAL');
    });
  });

  // ─── Numeración y ambiente ────────────────────────────────

  describe('numeración del simulador y ambiente guardado', () => {
    it('CP-1963: tras reiniciar el simulador la numeración sigue desde la base', async () => {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId)).expect(201);
      await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId)).expect(201);

      resetAfipMock(); // el proceso del simulador se reinició: pierde lo que tenía en memoria
      const next = await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId)).expect(201);
      expect(next.body.numero).toBe(3);
    });

    it('CP-1957: si ARCA tiene un número que el sistema no tiene, no se emite sobre una numeración que no coincide', async () => {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId)).expect(201);
      // El comprobante 1 sigue autorizado en ARCA pero el sistema lo perdió (el punto de venta se usó por fuera).
      await rawPrisma().emissionAttempt.deleteMany();
      await rawPrisma().comprobante.deleteMany();
      const res = await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId));
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ error: 'ARCA_DESYNC', arcaLast: 1, systemLast: 0 });
    });

    it('CP-1945: el comprobante guarda su ambiente, la fecha informada y la copia del emisor y de los renglones', async () => {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      const res = await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId)).expect(201);
      expect(res.body).toMatchObject({
        environment: 'simulado',
        issuerCuit: MONO_CUIT,
        issuerName: `Emisor ${MONO_CUIT}`,
        items: [{ descripcion: 'Servicio', cantidad: '1', precioUnitario: '1000.00', alicuotaId: 5 }],
      });
      expect(res.body.cbteFch.slice(0, 10)).toBe(TODAY);
    });

    it('CP-1964: el servidor recalcula el IVA y rechaza lo que no suma', async () => {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, RI_CUIT, FiscalCondition.ResponsableInscripto);
      const wrong = facturaA(issuerId, { impTotal: '1100.00', impIVA: '100.00', iva: [{ id: 5, baseImp: '1000.00', importe: '100.00' }], renglones: undefined });
      const res = await http().post('/api/invoices/emit').set(auth(token)).send(wrong);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('VALIDATION_ERROR');
      expect(await rawPrisma().emissionAttempt.count()).toBe(0);
    });

    it('CP-1947: el CUIT de un emisor con comprobantes no se cambia', async () => {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId)).expect(201);
      const res = await http().patch(`/api/invoices/issuers/${issuerId}`).set(auth(token)).send({ cuit: RI_CUIT });
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('ISSUER_CUIT_LOCKED');
      // Los demás datos sí se editan.
      await http().patch(`/api/invoices/issuers/${issuerId}`).set(auth(token)).send({ businessName: 'Otro nombre' }).expect(200);
    });

    it('CP-1969: con el simulador encendido el padrón devuelve datos de relleno marcados y no sale a ARCA', async () => {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      const res = await http().get(`/api/invoices/padron/30-00000001-5?issuerId=${issuerId}`).set(auth(token)).expect(200);
      expect(res.body).toMatchObject({ simulated: true });
      expect(res.body.businessName).toContain('SIMULADOS');
    });
  });
  // ─── Acciones del administrador ───────────────────────────

  describe('emisiones sin resolver y numeración', () => {
    async function gerenteOf(tenantId: string) {
      const email = `gerente-${randomUUID()}@test.com`;
      await createUserDirect(prisma, tenantId, { email, password: 'Password123!', role: UserRole.Gerente });
      return (await loginUser(app, email, 'Password123!')).accessToken as string;
    }

    it('CP-2331: el administrador ve las emisiones sin resolver y reintenta su conciliación; un Gerente no', async () => {
      const { token, tenantId } = await tenantWithAdmin();
      const gerente = await gerenteOf(tenantId);
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      MockAfip.armFailure('timeout-after');
      expect((await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId))).status).toBe(504);

      await http().get('/api/invoices/emission-attempts').set(auth(gerente)).expect(403);
      const list = await http().get('/api/invoices/emission-attempts').set(auth(token)).expect(200);
      expect(list.body).toHaveLength(1);
      expect(list.body[0]).toMatchObject({ status: 'EnCurso', numero: 1, puntoDeVenta: 1, environment: 'simulado' });

      await http().post(`/api/invoices/emission-attempts/${list.body[0].id}/retry`).set(auth(gerente)).expect(403);
      const retried = await http().post(`/api/invoices/emission-attempts/${list.body[0].id}/retry`).set(auth(token)).expect(201);
      expect(retried.body.outcome).toBe('authorized');
      expect((await http().get('/api/invoices/emission-attempts').set(auth(token))).body).toHaveLength(0);
      expect(await rawPrisma().comprobante.count()).toBe(1);
      await http().post('/api/invoices/emission-attempts/no-existe/retry').set(auth(token)).expect(404);
    });

    it('CP-2332: sincronizar la numeración registra lo que ARCA tiene y el sistema no como externo y la serie vuelve a emitir', async () => {
      const { token, tenantId } = await tenantWithAdmin();
      const gerente = await gerenteOf(tenantId);
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId)).expect(201);
      // El sistema perdió ese comprobante (o el punto de venta se usó por fuera).
      await rawPrisma().emissionAttempt.deleteMany();
      await rawPrisma().comprobante.deleteMany();
      const blocked = await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId));
      expect(blocked.status).toBe(409);
      expect(blocked.body.errorCode).toBe('ARCA_DESYNC');
      expect(blocked.body.message).toContain('Sync numbering');

      const sync = (t: string, body: Record<string, unknown>) => http().post('/api/invoices/numbering/sync').set(auth(t)).send(body);
      expect((await sync(gerente, { issuerId, ptoVta: 1, cbteTipo: 11, confirm: true })).status).toBe(403);
      expect((await sync(token, { issuerId, ptoVta: 1, cbteTipo: 11 })).status).toBe(400);
      const done = await sync(token, { issuerId, ptoVta: 1, cbteTipo: 11, confirm: true });
      expect(done.status).toBe(201);
      expect(done.body).toMatchObject({ recovered: 0, external: 1, remaining: 0, arcaLast: 1 });

      const external = await rawPrisma().comprobante.findMany();
      expect(external).toHaveLength(1);
      expect(external[0]).toMatchObject({ origin: 'externo', numero: 1, paymentId: null, environment: 'simulado' });
      const listed = await http().get('/api/invoices').set(auth(token)).expect(200);
      expect(listed.body.items[0].origin).toBe('externo');

      const next = await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId)).expect(201);
      expect(next.body.numero).toBe(2);
      const audits = await rawPrisma().auditLog.findMany({ where: { tenantId, entity: 'Comprobante' } });
      expect(audits.some((a: any) => (a.changes as any)?.operation === 'numbering-sync')).toBe(true);
    });
  });

  describe('candado de producción', () => {
    function certificate(cuit: string) {
      const keys = forge.pki.rsa.generateKeyPair(1024);
      const cert = forge.pki.createCertificate();
      cert.publicKey = keys.publicKey;
      cert.serialNumber = '01';
      cert.validity.notBefore = new Date(Date.now() - 86_400_000);
      cert.validity.notAfter = new Date(Date.now() + 365 * 86_400_000);
      const attrs: forge.pki.CertificateField[] = [
        { name: 'commonName', value: 'ficticio' },
        { name: 'serialNumber', value: `CUIT ${cuit}` },
      ];
      cert.setSubject(attrs);
      cert.setIssuer(attrs);
      cert.sign(keys.privateKey, forge.md.sha256.create());
      return { certPem: forge.pki.certificateToPem(cert), keyPem: forge.pki.privateKeyToPem(keys.privateKey) };
    }

    it('CP-2333: sin ARCA_PRODUCTION_ENABLED ningún certificado queda en producción y con emisiones sin resolver no se cambia de ambiente', async () => {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, RI_CUIT, FiscalCondition.ResponsableInscripto);
      const pems = certificate(RI_CUIT.replace(/-/g, ''));
      const upload = (body: Record<string, unknown>) => http().post('/api/invoices/certificate').set(auth(token)).send({ ...pems, ...body });

      delete process.env['ARCA_PRODUCTION_ENABLED'];
      try {
        const locked = await upload({ isProduction: true, confirmProduction: true });
        expect(locked.status).toBe(409);
        expect(locked.body.errorCode).toBe('ARCA_PRODUCTION_DISABLED');
        await upload({}).expect(201); // homologación sí
        const patch = await http().patch('/api/invoices/certificate/environment').set(auth(token)).send({ isProduction: true, confirmProduction: true });
        expect(patch.body.errorCode).toBe('ARCA_PRODUCTION_DISABLED');
      } finally {
        process.env['ARCA_PRODUCTION_ENABLED'] = '1';
      }

      // M1: una emisión SIMULADA sin resolver no traba el paso a producción (el simulador no se puede consultar después).
      MockAfip.armFailure('timeout-after');
      expect((await http().post('/api/invoices/emit').set(auth(token)).send(facturaA(issuerId))).status).toBe(504);
      expect((await rawPrisma().emissionAttempt.findMany())[0]).toMatchObject({ environment: 'simulado', status: 'EnCurso' });

      // Una emisión sin resolver del ambiente que se abandona (homologación) sí: no se cambia ni se quita el certificado.
      const simulated = (await rawPrisma().emissionAttempt.findMany())[0];
      const homologation = await rawPrisma().emissionAttempt.create({
        data: { ...simulated, payload: simulated.payload as never, id: randomUUID(), environment: 'homologacion', clientRequestId: randomUUID(), numero: 77, claimedUntil: null },
      });
      const blocked = await http().patch('/api/invoices/certificate/environment').set(auth(token)).send({ isProduction: true, confirmProduction: true });
      expect(blocked.status).toBe(409);
      expect(blocked.body.errorCode).toBe('UNRESOLVED_ATTEMPTS');
      expect((await http().delete('/api/invoices/certificate?force=true').set(auth(token))).status).toBe(409);
      // Resuelta, ya se puede; el simulado sigue sin resolver y no molesta.
      await rawPrisma().emissionAttempt.delete({ where: { id: homologation.id } });
      const changed = await http().patch('/api/invoices/certificate/environment').set(auth(token)).send({ isProduction: true, confirmProduction: true });
      expect(changed.status).toBe(200);
    });
  });

  // ─── Carreras con barreras sobre la base real ─────────────

  /**
   * Cada prueba frena una de las partes en un punto exacto (la llamada a ARCA, la consulta o el cálculo del número) con una
   * barrera, deja pasar a la otra y recién entonces suelta la primera: el entrelazado es siempre el mismo y no depende del
   * azar. Cada una falla si se quita la condición o el candado que la protege (el registro está en el informe).
   */
  describe('carreras del intento (base real, con barreras)', () => {
    jest.setTimeout(90_000);
    /** Corre algo como un proceso de la inmobiliaria (el conciliador, un reintento del administrador), con su contexto. */
    const inTenant = <T,>(tenantId: string, work: () => Promise<T>): Promise<T> =>
      app.get(ClsService).run(async () => {
        app.get(TenantContextService).setTenantId(tenantId);
        return work();
      });

    async function gerenteOf(tenantId: string) {
      return roleToken(tenantId, UserRole.Gerente);
    }
    async function roleToken(tenantId: string, role: UserRole) {
      const email = `${role.toLowerCase()}-${randomUUID()}@test.com`;
      await createUserDirect(prisma, tenantId, { email, password: 'Password123!', role });
      return (await loginUser(app, email, 'Password123!')).accessToken as string;
    }

    function deferred<T = void>() {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((r) => {
        resolve = r;
      });
      return { promise, resolve };
    }

    it('CP-2540: reserva ↔ reserva: dos pedidos de la misma serie que llegan juntos a reservar (sin la cola en memoria) reservan solo uno', async () => {
      const { token, tenantId } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      const emission = app.get(EmissionService);
      const arca = app.get(ArcaService);
      const invoices = app.get(InvoicesService) as any;
      // Como dos procesos distintos: sin la cola en memoria que ordena los pedidos de un mismo proceso.
      jest.spyOn(invoices, 'inQueue').mockImplementation(((_key: string, work: () => Promise<unknown>) => work()) as never);
      // Los dos pasan el cálculo del número esperado y llegan JUNTOS a reservar.
      const arrived = deferred();
      let waiting = 0;
      const reserve = emission.reserve.bind(emission);
      jest.spyOn(emission, 'reserve').mockImplementation(async (args) => {
        if (++waiting === 2) arrived.resolve();
        await Promise.race([arrived.promise, new Promise((r) => setTimeout(r, 2000))]);
        return reserve(args);
      });
      // El que gana la reserva queda esperando a ARCA hasta que el otro termine.
      const emitGate = deferred();
      let first = true;
      const emitOriginal = arca.emit.bind(arca);
      const emit = jest.spyOn(arca, 'emit').mockImplementation(async (...args: Parameters<ArcaService['emit']>) => {
        if (first) {
          first = false;
          await emitGate.promise;
        }
        return emitOriginal(...args);
      });
      // Se llama al servicio con el contexto de la inmobiliaria (sin HTTP): lo que se prueba es la reserva, no el transporte.
      const run = (dto: Record<string, unknown>) =>
        inTenant(tenantId, () => invoices.emitFromDto(EmitInvoiceDtoSchema.parse(dto))).then(
          (value: any) => ({ ok: true as const, value }),
          (error: any) => ({ ok: false as const, error }),
        );
      const a = run(facturaC(issuerId));
      const b = run(facturaC(issuerId));
      let loser;
      try {
        loser = await Promise.race([a, b]); // el primero que contesta es el que no pudo reservar
      } finally {
        emitGate.resolve();
      }
      expect(loser.ok).toBe(false);
      expect((loser as any).error.response.error).toBe('EMISSION_IN_PROGRESS');
      const winner = (await Promise.all([a, b])).find((r) => r.ok) as { ok: true; value: any } | undefined;
      expect(winner?.value.comprobante.numero).toBe(1);
      expect(emit).toHaveBeenCalledTimes(1);
      const attempts = await rawPrisma().emissionAttempt.findMany();
      expect(attempts).toHaveLength(1);
      expect(attempts[0]).toMatchObject({ numero: 1, status: 'Autorizado' });
    });

    it('CP-2644: carrera real por HTTP con la cola en memoria de la serie ACTIVA (un proceso, dos pedidos de la misma serie): se ordenan, roles, 409 y auditoría', async () => {
      const { token, tenantId } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      const gerente = await gerenteOf(tenantId);
      const lectura = await roleToken(tenantId, UserRole.Lectura);
      const arca = app.get(ArcaService);

      // El primer pedido queda esperando a ARCA; el segundo, de la misma serie, tiene que esperar su turno en la cola.
      const gate = deferred();
      const entered = deferred();
      const original = arca.emit.bind(arca);
      const starts: number[] = [];
      const ends: number[] = [];
      const emit = jest.spyOn(arca, 'emit').mockImplementation(async (...args: Parameters<ArcaService['emit']>) => {
        starts.push(Date.now());
        if (starts.length === 1) {
          entered.resolve();
          await gate.promise;
        }
        const result = await original(...args);
        ends.push(Date.now());
        return result;
      });

      const a = http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId)).then((r) => r);
      let b: Promise<request.Response> | undefined;
      try {
        await entered.promise;
        b = http().post('/api/invoices/emit').set(auth(gerente)).send(facturaC(issuerId)).then((r) => r);
        await new Promise((r) => setTimeout(r, 400));
        expect(emit).toHaveBeenCalledTimes(1); // el segundo espera su turno: no llegó a ARCA en paralelo
      } finally {
        gate.resolve();
      }
      const [first, second] = await Promise.all([a, b as Promise<request.Response>]);
      expect([first.status, second.status]).toEqual([201, 201]);
      expect([first.body.numero, second.body.numero]).toEqual([1, 2]);
      expect(starts).toHaveLength(2);
      expect(starts[1]).toBeGreaterThanOrEqual(ends[0]); // la cola serializa: el segundo empieza cuando termina el primero

      // Roles: sin permiso de facturación no se emite.
      expect((await http().post('/api/invoices/emit').set(auth(lectura)).send(facturaC(issuerId))).status).toBe(403);
      // Mapeo a 409: la misma clave con otro contenido, y la serie con una emisión en curso.
      const body = facturaC(issuerId);
      await http().post('/api/invoices/emit').set(auth(token)).send(body).expect(201);
      const reused = await http().post('/api/invoices/emit').set(auth(token)).send({ ...body, impTotal: '999.00', impNeto: '999.00', renglones: [{ descripcion: 'Servicio', cantidad: '1', precioUnitario: '999.00', alicuotaId: 5 }] });
      expect(reused.status).toBe(409);
      expect(reused.body.errorCode ?? reused.body.error).toBe('IDEMPOTENCY_KEY_REUSED');
      // Con el margen real de conciliación, una emisión sin respuesta deja la serie esperando: 409 para el que sigue.
      process.env['ARCA_RECONCILE_MARGIN_MS'] = String(5 * 60_000);
      MockAfip.armFailure('timeout-after');
      expect((await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId))).status).toBe(504);
      const busy = await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId));
      process.env['ARCA_RECONCILE_MARGIN_MS'] = '0';
      expect(busy.status).toBe(409);
      expect(busy.body.errorCode).toBe('EMISSION_IN_PROGRESS');

      // Auditoría: las emisiones y los rechazos quedan en la bitácora de la inmobiliaria, sin secretos.
      const audits = await rawPrisma().auditLog.findMany({ where: { tenantId } });
      expect(audits.length).toBeGreaterThanOrEqual(3);
      expect(JSON.stringify(audits)).not.toMatch(/BEGIN (RSA )?PRIVATE KEY/);
    });

    it('CP-2541: liberar ↔ autorizar: un conciliador que libera el intento mientras ARCA autoriza no pierde el CAE', async () => {
      const { token, tenantId } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      const arca = app.get(ArcaService);
      const emission = app.get(EmissionService);
      const gate = deferred();
      const entered = deferred();
      const original = arca.emit.bind(arca);
      jest.spyOn(arca, 'emit').mockImplementationOnce(async (...args: Parameters<ArcaService['emit']>) => {
        const result = await original(...args); // ARCA ya autorizó
        entered.resolve();
        await gate.promise; // la respuesta todavía no volvió al sistema
        return result;
      });
      const request = inTenant(tenantId, () => (app.get(InvoicesService) as any).emitFromDto(EmitInvoiceDtoSchema.parse(facturaC(issuerId))));
      await entered.promise;
      const [attempt] = await rawPrisma().emissionAttempt.findMany();
      try {
        // El conciliador (con una decisión vieja) libera el intento justo ahora.
        expect(await inTenant(tenantId, () => emission.release(attempt.id, 'conciliador con una decisión vieja'))).toBe(true);
        expect((await rawPrisma().emissionAttempt.findMany())[0].status).toBe('Liberado');
      } finally {
        gate.resolve();
      }
      const res = (await request) as { comprobante: { numero: number } };
      // La respuesta tardía de ARCA levanta el intento: el comprobante queda guardado con su CAE y nada se duplica.
      expect(res.comprobante.numero).toBe(1);
      expect(await rawPrisma().comprobante.count()).toBe(1);
      expect((await rawPrisma().emissionAttempt.findMany())[0]).toMatchObject({ status: 'Autorizado', numero: 1 });
    });

    it('CP-2541b: autorizar → liberar: una liberación que llega después de autorizar no pisa el intento', async () => {
      const { token, tenantId } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      const emission = app.get(EmissionService);
      const res = await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId)).expect(201);
      const [attempt] = await rawPrisma().emissionAttempt.findMany();
      expect(attempt.status).toBe('Autorizado');
      expect(await inTenant(tenantId, () => emission.release(attempt.id, 'tarde'))).toBe(false);
      await inTenant(tenantId, () => emission.markIndeterminate(attempt.id, 'tarde'));
      expect((await rawPrisma().emissionAttempt.findMany())[0]).toMatchObject({ status: 'Autorizado', numero: 1, lastError: null, comprobanteId: res.body.id });
    });

    it('CP-2542: conciliador ↔ reintento del usuario: solo uno consulta a ARCA y no se guarda dos veces', async () => {
      const { token, tenantId } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      const arca = app.get(ArcaService);
      const emission = app.get(EmissionService);
      MockAfip.armFailure('timeout-after');
      expect((await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId))).status).toBe(504);
      const [attempt] = await rawPrisma().emissionAttempt.findMany({ where: { tenantId } });

      const gate = deferred();
      const inConsult = deferred();
      const original = arca.getVoucher.bind(arca);
      const consult = jest.spyOn(arca, 'getVoucher').mockImplementation(async (...args: Parameters<ArcaService['getVoucher']>) => {
        inConsult.resolve();
        await gate.promise;
        return original(...args);
      });
      const cron = inTenant(tenantId, () => emission.resolveAttempt(attempt as any));
      await inConsult.promise; // el proceso periódico está en medio de la consulta
      let user;
      try {
        user = await inTenant(tenantId, () => emission.resolveAttempt(attempt as any, { force: true })); // el reintento del administrador
      } finally {
        gate.resolve();
      }
      expect(user).toMatchObject({ kind: 'pending' });
      expect(await cron).toMatchObject({ kind: 'authorized' });
      expect(consult).toHaveBeenCalledTimes(1);
      expect(await rawPrisma().comprobante.count()).toBe(1);
      expect((await rawPrisma().emissionAttempt.findMany())[0]).toMatchObject({ status: 'Autorizado', claimedUntil: null });
    });

    it('CP-2543: sincronización ↔ sincronización y sincronización ↔ emisión: sin 500, sin números repetidos y sin emitir sobre una numeración sin sincronizar', async () => {
      const { token, tenantId } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      for (let n = 0; n < 4; n++) await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId)).expect(201);
      // El sistema pierde sus registros: ARCA recuerda los 4 números.
      await rawPrisma().emissionAttempt.deleteMany();
      await rawPrisma().comprobante.deleteMany();

      const arca = app.get(ArcaService);
      const original = arca.getVoucher.bind(arca);
      const bothInside = deferred();
      let inside = 0;
      jest.spyOn(arca, 'getVoucher').mockImplementation(async (...args: Parameters<ArcaService['getVoucher']>) => {
        const found = await original(...args);
        if (++inside === 2) bothInside.resolve();
        await Promise.race([bothInside.promise, new Promise((r) => setTimeout(r, 1500))]);
        return found;
      });
      const body = { issuerId, ptoVta: 1, cbteTipo: 11, confirm: true };
      const sync = () => http().post('/api/invoices/numbering/sync').set(auth(token)).send(body);
      const [one, two, emitted] = await Promise.all([
        sync(),
        sync(),
        http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId)),
      ]);
      expect([one.status, two.status]).toEqual([201, 201]); // ninguna da 500
      expect(emitted.status).toBe(409); // no se emite sobre una numeración sin sincronizar
      expect(emitted.body.errorCode).toBe('ARCA_DESYNC');
      jest.restoreAllMocks();
      const rows = await rawPrisma().comprobante.findMany({ where: { tenantId }, orderBy: { numero: 'asc' } });
      expect(rows.map((r: any) => r.numero)).toEqual([...new Set(rows.map((r: any) => r.numero))]);
      expect(rows.every((r: any) => r.origin === 'externo')).toBe(true);
      // Terminar de sincronizar y emitir da el número que sigue.
      let remaining = 1;
      for (let pass = 0; pass < 3 && remaining > 0; pass++) remaining = (await sync()).body.remaining;
      const next = await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId)).expect(201);
      expect(next.body.numero).toBe(5);
    });
  });

});
