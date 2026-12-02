import { readFileSync } from 'fs';
import { join } from 'path';
import { randomBytes, randomUUID } from 'crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import * as forge from 'node-forge';
import ExcelJS from 'exceljs';
import { DEFAULT_READ_POLICY, FiscalCondition, UserRole, todayInAR } from '@realfy/shared';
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
import { S3Service } from '../../src/common/media/s3.service';
import { OBJECT_STORAGE } from '../../src/common/storage/object-storage';
import { FakeObjectStorage } from '../helpers/fake-object-storage';
import { resetAfipMock } from '../../src/modules/invoices/arca/__mocks__/afip-mock';

/**
 * Facturación electrónica de punta a punta, con ARCA simulado (ARCA_MOCK=1).
 *
 * Emite desde el cuerpo exacto que arma el asistente de "Nueva factura" (el
 * mismo fixture que usa la prueba del asistente en la web), con facturas A, B y
 * C, nota de crédito y de débito asociadas a un comprobante, y recorre lo que
 * rodea a la emisión: reintentos, tope de la nota de crédito, emisores,
 * certificado (ambiente y reemplazo) y Libro IVA.
 */

interface WizardCase {
  name: string;
  associatedTo?: number;
  expected: { path: string; body: Record<string, any> };
}
const FIXTURE: { cases: WizardCase[] } = JSON.parse(
  readFileSync(join(__dirname, '..', 'fixtures', 'asistente-factura.json'), 'utf8'),
);

const TODAY = todayInAR().toISOString().slice(0, 10);
const FIRST_OF_MONTH = `${TODAY.slice(0, 8)}01`;
const PERIOD = TODAY.slice(0, 7);
const RI_CUIT = '30-00000002-3';
const MONO_CUIT = '30-00000003-1';

describe('Facturación electrónica de punta a punta (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const previousArcaMock = process.env['ARCA_MOCK'];
  const previousMasterKey = process.env['ARCA_MASTER_KEY'];
  const stored = new Map<string, Buffer>();
  /** El almacén cifrado de archivos (ADR-0024): un almacenamiento en memoria en lugar del bucket privado. */
  const files = new FakeObjectStorage();

  beforeAll(async () => {
    process.env['ARCA_MOCK'] = '1';
    // La emisión real se habilita en el servidor; estas pruebas ejercitan certificados de producción.
    process.env['ARCA_PRODUCTION_ENABLED'] = '1';
    // El certificado se guarda cifrado: hace falta la clave maestra.
    process.env['ARCA_MASTER_KEY'] = previousMasterKey ?? randomBytes(32).toString('base64');
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
    // El almacenamiento no está en el e2e: el libro IVA se guarda cifrado en el almacén de archivos, en memoria.
    const objectStorage = app.get<any>(OBJECT_STORAGE);
    jest.spyOn(objectStorage, 'put').mockImplementation((...args: any[]) => (files.put as any)(...args));
    jest.spyOn(objectStorage, 'get').mockImplementation((...args: any[]) => (files.get as any)(...args));
    jest.spyOn(objectStorage, 'delete').mockImplementation((...args: any[]) => (files.delete as any)(...args));
    // Los libros anteriores al almacén cifrado conservan su clave en el almacenamiento de objetos anterior.
    const s3 = app.get(S3Service);
    jest.spyOn(s3, 'upload').mockImplementation(async (key: string, buffer: Buffer) => {
      stored.set(key, buffer);
    });
    jest.spyOn(s3, 'getObject').mockImplementation(async (key: string) => {
      const found = stored.get(key);
      if (!found) throw new Error('missing object');
      return found;
    });
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await teardownTestApp();
    if (previousArcaMock === undefined) delete process.env['ARCA_MOCK'];
    else process.env['ARCA_MOCK'] = previousArcaMock;
    if (previousMasterKey === undefined) delete process.env['ARCA_MASTER_KEY'];
    else process.env['ARCA_MASTER_KEY'] = previousMasterKey;
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    resetAfipMock();
    stored.clear();
  });

  // ─── Helpers ──────────────────────────────────────────

  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function tenantWithAdmin() {
    const { accessToken, user } = await createTestUser(app);
    return { token: accessToken, tenantId: user.tenantId as string };
  }

  async function tokenFor(tenantId: string, role: UserRole) {
    const email = `${role.toLowerCase()}-${randomUUID()}@test.com`;
    await createUserDirect(prisma, tenantId, { email, password: 'Password123!', role });
    return (await loginUser(app, email, 'Password123!')).accessToken as string;
  }

  async function createIssuer(token: string, cuit: string, fiscalCondition: FiscalCondition) {
    const res = await http()
      .post('/api/invoices/issuers')
      .set(auth(token))
      .send({ cuit, businessName: `Emisor ${cuit}`, fiscalCondition })
      .expect(201);
    await http().post(`/api/invoices/issuers/${res.body.id}/pdv`).set(auth(token)).send({ number: 1 }).expect(201);
    return res.body.id as string;
  }

  /** El cuerpo del asistente con el emisor real y las fechas de hoy (ARCA acepta fechas cercanas). */
  function bodyOf(c: WizardCase, issuerId: string, overrides: Record<string, any> = {}) {
    const body = JSON.parse(JSON.stringify(c.expected.body));
    body.issuerId = issuerId;
    body.clientRequestId = randomUUID();
    body.cbteFch = TODAY;
    if (body.fchServDesde) {
      body.fchServDesde = FIRST_OF_MONTH;
      body.fchServHasta = TODAY;
      body.fchVtoPago = TODAY;
    }
    if (body.periodoAsocDesde) {
      body.periodoAsocDesde = FIRST_OF_MONTH;
      body.periodoAsocHasta = TODAY;
    }
    // Con importes o tipo distintos a los del renglón cargado, los renglones ya no los explican: se omiten.
    if (!('renglones' in overrides) && ['cbteTipo', 'impTotal', 'impNeto', 'impIVA', 'iva'].some((key) => key in overrides)) {
      delete body.renglones;
    }
    return { ...body, ...overrides };
  }

  const wizard = (index: number) => FIXTURE.cases[index];

  // ─── 1. El cuerpo del asistente ───────────────────────

  describe('cuerpo del asistente de Nueva factura', () => {
    it('CP-1901: emite factura C, A y B, y la nota de crédito y la de débito asociadas, con la vista previa de cada una', async () => {
      const { token } = await tenantWithAdmin();
      const mono = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      const ri = await createIssuer(token, RI_CUIT, FiscalCondition.ResponsableInscripto);
      const issuerFor = (c: WizardCase) => (c.expected.body.cbteTipo === 11 ? mono : ri);

      const emitted: Record<number, any> = {};
      for (const [index, c] of FIXTURE.cases.entries()) {
        const issuerId = issuerFor(c);
        const body = bodyOf(c, issuerId);
        // La nota apunta al número que ARCA le dio al comprobante original.
        if (c.associatedTo !== undefined) body.cbtesAsoc[0].nro = emitted[c.associatedTo].numero;

        const preview = await http().post('/api/invoices/preview').set(auth(token)).send(body).expect(201);
        expect(preview.body.nextNumero).toBeGreaterThan(0);
        expect(preview.body.payload.puntoDeVenta).toBe(1);

        const res = await http().post(`/api${c.expected.path}`).set(auth(token)).send(body);
        expect({ name: c.name, status: res.status, body: res.status === 201 ? undefined : res.body }).toEqual({
          name: c.name,
          status: 201,
          body: undefined,
        });
        expect(res.body.cae).toMatch(/^\d{14}$/);
        expect(res.body.cbteTipo).toBe(body.cbteTipo);
        expect(Number(res.body.impTotal)).toBe(Number(body.impTotal));
        emitted[index] = res.body;
      }

      // La factura A guardó el desglose por alícuota y la nota de crédito quedó vinculada a ella.
      const invoiceA = await http().get(`/api/invoices/${emitted[1].id}`).set(auth(token)).expect(200);
      expect(invoiceA.body.ivaArray).toEqual([
        { Id: 4, BaseImp: 500, Importe: 52.5 },
        { Id: 5, BaseImp: 2000, Importe: 420 },
      ]);
      expect(invoiceA.body.impIva).toBe('472.5');
      expect(invoiceA.body.creditNotes).toHaveLength(1);
      expect(invoiceA.body.creditNotes[0].id).toBe(emitted[3].id);
      expect(invoiceA.body.creditNotes[0].impTotal).toBe('121');

      // La nota de crédito sabe a cuál acredita y la de débito no se cuenta como acreditación.
      const creditNote = await http().get(`/api/invoices/${emitted[3].id}`).set(auth(token)).expect(200);
      expect(creditNote.body.originalComprobante.id).toBe(emitted[1].id);
      const invoiceB = await http().get(`/api/invoices/${emitted[2].id}`).set(auth(token)).expect(200);
      expect(invoiceB.body.creditNotes).toHaveLength(0);
      expect(invoiceB.body.monId).toBe('DOL');
      expect(invoiceB.body.currency).toBe('USD');
      expect(Number(invoiceB.body.monCotiz)).toBe(1050.5);

      // La factura C con tributo guarda tributos, opcionales, fechas de servicio y período asociado.
      const withTax = await http().get(`/api/invoices/${emitted[5].id}`).set(auth(token)).expect(200);
      expect(withTax.body.impTrib).toBe('30');
      expect(withTax.body.tributos).toEqual([{ id: 2, desc: 'Percepción IIBB', baseImp: '1000.01', alic: '3.00', importe: '30.00' }]);
      expect(withTax.body.opcionales).toEqual([{ id: '2101', valor: '0123456789012345678901' }]);
      expect(withTax.body.fchServDesde.slice(0, 10)).toBe(FIRST_OF_MONTH);
      expect(withTax.body.fchVtoPago.slice(0, 10)).toBe(TODAY);
      expect(withTax.body.periodoAsocDesde.slice(0, 10)).toBe(FIRST_OF_MONTH);
    });

    it('CP-1902: rechaza con un 400 el cuerpo que armaba el asistente antes (pdvId, fechas AAAAMMDD, importes numéricos)', async () => {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      const legacy = {
        clientRequestId: randomUUID(),
        issuerId,
        pdvId: randomUUID(),
        cbteTipo: 11,
        concepto: 2,
        cbteFch: TODAY.replace(/-/g, ''),
        receptor: { docTipo: 99, docNro: '0', razonSocial: 'Consumidor Final', condicionIvaReceptorId: 5 },
        items: [{ descripcion: 'Alquiler', cantidad: 1, precioUnitario: 1000, alicuotaIvaId: 5 }],
        impNeto: 1000,
        impIva: 0,
        impTotal: 1000,
        monId: 'PES',
        monCotiz: 1,
      };
      for (const path of ['/api/invoices/preview', '/api/invoices/emit']) {
        const res = await http().post(path).set(auth(token)).send(legacy);
        expect(res.status).toBe(400);
        expect(res.body.error ?? res.body.errorCode).toBe('VALIDATION_ERROR');
      }
      expect(await prisma.baseClient.comprobante.count()).toBe(0);
    });

    it('CP-1903: rechaza lo que el esquema no admite: importes inconsistentes, condición del receptor inválida y comprobantes sin su original', async () => {
      const { token } = await tenantWithAdmin();
      const ri = await createIssuer(token, RI_CUIT, FiscalCondition.ResponsableInscripto);
      const factura = wizard(1);
      const post = (body: any, path = '/api/invoices/emit') => http().post(path).set(auth(token)).send(body);

      expect((await post(bodyOf(factura, ri, { impTotal: '3000.00' }))).status).toBe(400); // la suma no cierra
      expect((await post(bodyOf(factura, ri, { impTotal: 2972.5 }))).status).toBe(400); // importe numérico
      expect((await post(bodyOf(factura, ri, { receptor: { ...factura.expected.body.receptor, condicionIVAReceptorId: 99 } }))).status).toBe(400);
      expect((await post(bodyOf(factura, ri, { receptor: { ...factura.expected.body.receptor, condicionIVAReceptorId: 5 } }))).status).toBe(400); // A solo a RI o monotributo
      expect((await post(bodyOf(factura, ri, { cbteFch: '2026-02-31' }))).status).toBe(400); // fecha que no existe
      expect((await post(bodyOf(factura, ri, { iva: [{ id: 5, baseImp: '2500.00', importe: '400.00' }] }))).status).toBe(400); // el IVA del desglose no suma
      // Una nota de débito sin comprobante asociado, y una de crédito por la ruta de la factura.
      expect((await post(bodyOf(wizard(4), ri, { cbtesAsoc: undefined }))).status).toBe(400);
      expect((await post(bodyOf(wizard(3), ri), '/api/invoices/emit')).status).toBe(400);
      expect(await prisma.baseClient.comprobante.count()).toBe(0);
    });

    it('CP-1909: no deja emitir un tipo que el emisor no puede ni una fecha fuera del plazo de ARCA', async () => {
      const { token } = await tenantWithAdmin();
      const mono = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      const c = wizard(0);
      const notAllowed = await http()
        .post('/api/invoices/emit')
        .set(auth(token))
        .send(bodyOf(c, mono, { cbteTipo: 6, receptor: c.expected.body.receptor }));
      expect(notAllowed.status).toBe(400);
      expect(notAllowed.body.error).toBe('VOUCHER_TYPE_NOT_ALLOWED');

      const old = await http().post('/api/invoices/emit').set(auth(token)).send(bodyOf(c, mono, { cbteFch: '2026-01-02', fchVtoPago: TODAY }));
      expect(old.status).toBe(400);
      expect(old.body.error).toBe('INVALID_CBTE_DATE');
      expect(await prisma.baseClient.comprobante.count()).toBe(0);
    });
  });

  // ─── 2. Un reintento no emite dos veces ───────────────

  describe('idempotencia', () => {
    it('CP-1913: un reintento con la misma clave devuelve el comprobante y no emite otro', async () => {
      const { token, tenantId } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      const body = bodyOf(wizard(0), issuerId);

      const first = await http().post('/api/invoices/emit').set(auth(token)).send(body).expect(201);
      const retry = await http().post('/api/invoices/emit').set(auth(token)).send(body).expect(201);

      expect(retry.headers['x-idempotent-replay']).toBe('true');
      expect(retry.body.id).toBe(first.body.id);
      expect(retry.body.numero).toBe(first.body.numero);
      expect(await prisma.baseClient.comprobante.count({ where: { tenantId } })).toBe(1);
    });

    it('CP-1914: dos pedidos simultáneos con la misma clave (doble clic) emiten un solo comprobante', async () => {
      const { token, tenantId } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      const body = bodyOf(wizard(0), issuerId);

      const [a, b, c] = await Promise.all(
        [1, 2, 3].map(() => http().post('/api/invoices/emit').set(auth(token)).send(body)),
      );

      expect([a.status, b.status, c.status]).toEqual([201, 201, 201]);
      expect(new Set([a.body.id, b.body.id, c.body.id]).size).toBe(1);
      expect([a, b, c].filter((r) => r.headers['x-idempotent-replay'] === 'true')).toHaveLength(2);
      expect(await prisma.baseClient.comprobante.count({ where: { tenantId } })).toBe(1);
    });

    it('CP-1914: dos pedidos simultáneos sin clave igual no repiten número', async () => {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      const make = () => ({ ...bodyOf(wizard(0), issuerId), clientRequestId: undefined });

      const [a, b] = await Promise.all([
        http().post('/api/invoices/emit').set(auth(token)).send(make()),
        http().post('/api/invoices/emit').set(auth(token)).send(make()),
      ]);

      expect([a.status, b.status]).toEqual([201, 201]);
      expect([a.body.numero, b.body.numero].sort()).toEqual([1, 2]);
    });

    it('CP-1915: la misma clave para otro comprobante es un conflicto y no devuelve el primero', async () => {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      const body = bodyOf(wizard(0), issuerId);
      await http().post('/api/invoices/emit').set(auth(token)).send(body).expect(201);

      // Otra serie con la misma clave: conflicto.
      const other = { ...body, ptoVta: 2 };
      const res = await http().post('/api/invoices/emit').set(auth(token)).send(other);
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('IDEMPOTENCY_KEY_REUSED');
      // Tampoco con el mismo emisor, serie y receptor pero otro importe: el comprobante de antes no es la respuesta.
      const recalculated = { ...body, impTotal: '500.00', impNeto: '500.00', renglones: undefined };
      const changed = await http().post('/api/invoices/emit').set(auth(token)).send(recalculated);
      expect(changed.status).toBe(409);
      expect(changed.body.error ?? changed.body.errorCode).toBe('IDEMPOTENCY_KEY_REUSED');
      // El mismo pedido sí devuelve el ya autorizado.
      const again = await http().post('/api/invoices/emit').set(auth(token)).send(body).expect(201);
      expect(again.headers['x-idempotent-replay']).toBe('true');
      expect(await prisma.baseClient.comprobante.count()).toBe(1);
    });
  });

  // ─── 3. Nota de crédito ───────────────────────────────

  describe('nota de crédito', () => {
    async function invoiceC(token: string, issuerId: string) {
      const res = await http()
        .post('/api/invoices/emit')
        .set(auth(token))
        .send(bodyOf(wizard(0), issuerId, { impTotal: '1000.00', impNeto: '1000.00' }))
        .expect(201);
      return res.body;
    }
    const creditBody = (original: any, issuerId: string, amount: string) => ({
      clientRequestId: randomUUID(),
      issuerId,
      ptoVta: 1,
      cbteTipo: 13,
      concepto: 2,
      cbteFch: TODAY,
      receptor: { docTipo: 99, docNro: '0', businessName: 'Consumidor Final', fiscalCondition: 'ConsumidorFinal', condicionIVAReceptorId: 5 },
      impTotal: amount,
      impNeto: amount,
      impIVA: '0.00',
      fchServDesde: FIRST_OF_MONTH,
      fchServHasta: TODAY,
      fchVtoPago: TODAY,
      cbtesAsoc: [{ tipo: 11, ptoVta: 1, nro: original.numero }],
      description: 'Acreditación',
    });

    it('CP-1910: no acredita más de lo que queda del comprobante, sumando las notas anteriores', async () => {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      const original = await invoiceC(token, issuerId);
      const emitNc = (amount: string) =>
        http().post('/api/invoices/emit-nc').set(auth(token)).send(creditBody(original, issuerId, amount));

      await emitNc('600.00').expect(201);
      const over = await emitNc('500.00');
      expect(over.status).toBe(409);
      expect(over.body.error).toBe('CREDIT_NOTE_EXCEEDS_ORIGINAL');
      expect(over.body.remaining).toBe('400.00');
      await emitNc('400.00').expect(201);

      const detail = await http().get(`/api/invoices/${original.id}`).set(auth(token)).expect(200);
      expect(detail.body.creditNotes.map((n: any) => n.impTotal).sort()).toEqual(['400', '600']);
      expect((await emitNc('0.01')).status).toBe(409); // ya no queda nada
    });

    it('CP-1911: anular un comprobante lo acredita completo y vincula la nota; otra anulación no se emite', async () => {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      const original = await invoiceC(token, issuerId);

      const voided = await http().post(`/api/invoices/${original.id}/void`).set(auth(token)).send({}).expect(201);
      expect(voided.body.cbteTipo).toBe(13);
      expect(voided.body.originalComprobanteId).toBe(original.id);
      expect(voided.body.impTotal).toBe(original.impTotal);

      const again = await http().post(`/api/invoices/${original.id}/void`).set(auth(token)).send({});
      expect(again.status).toBe(409);
      // Una nota de crédito no se anula con otra.
      const onNote = await http().post(`/api/invoices/${voided.body.id}/void`).set(auth(token)).send({});
      expect(onNote.status).toBe(409);
      expect(onNote.body.error).toBe('CANNOT_VOID_CREDIT_NOTE');
    });
  });

  // ─── 4. Emisores ──────────────────────────────────────

  describe('emisores', () => {
    it('CP-1920 y CP-1921: la baja del emisor sale del listado y dar de alta el mismo CUIT lo reactiva sobre la misma fila', async () => {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, RI_CUIT, FiscalCondition.ResponsableInscripto);

      await http().delete(`/api/invoices/issuers/${issuerId}`).set(auth(token)).expect(200);
      const afterDelete = await http().get('/api/invoices/issuers').set(auth(token)).expect(200);
      expect(afterDelete.body).toHaveLength(0);

      const again = await http()
        .post('/api/invoices/issuers')
        .set(auth(token))
        .send({ cuit: RI_CUIT, businessName: 'Emisor reactivado', fiscalCondition: FiscalCondition.ResponsableInscripto })
        .expect(201);
      expect(again.body.id).toBe(issuerId);
      expect(again.body.isActive).toBe(true);
      expect(again.body.businessName).toBe('Emisor reactivado');
      const listed = await http().get('/api/invoices/issuers').set(auth(token)).expect(200);
      expect(listed.body).toHaveLength(1);

      // Con el emisor activo, el mismo CUIT sigue siendo un duplicado.
      const duplicate = await http()
        .post('/api/invoices/issuers')
        .set(auth(token))
        .send({ cuit: RI_CUIT, businessName: 'Otra vez', fiscalCondition: FiscalCondition.ResponsableInscripto });
      expect(duplicate.status).toBe(409);
    });

    it('CP-1922: no se da de baja un emisor que ya emitió comprobantes', async () => {
      const { token } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      await http().post('/api/invoices/emit').set(auth(token)).send(bodyOf(wizard(0), issuerId)).expect(201);

      const res = await http().delete(`/api/invoices/issuers/${issuerId}`).set(auth(token));
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('ISSUER_HAS_COMPROBANTES');
    });

    it('CP-1923: el dígito verificador del CUIT es el de ARCA', async () => {
      const { token } = await tenantWithAdmin();
      // Resto 0: el verificador es 0. Con resto 1 el número no es válido (CP-2997).
      const res = await http()
        .post('/api/invoices/issuers')
        .set(auth(token))
        .send({ cuit: '30-00000043-0', businessName: 'Resto uno', fiscalCondition: FiscalCondition.Monotributista });
      expect(res.status).toBe(201);
      const wrong = await http()
        .post('/api/invoices/issuers')
        .set(auth(token))
        .send({ cuit: '30-00000003-9', businessName: 'Mal', fiscalCondition: FiscalCondition.Monotributista });
      expect(wrong.status).toBe(400);
      expect(wrong.body.error).toBe('INVALID_CUIT');
    });
  });

  // ─── 5. Certificado y ambiente ────────────────────────

  describe('certificado', () => {
    function makeCertificate(options: { cuit?: string; expired?: boolean } = {}) {
      const keys = forge.pki.rsa.generateKeyPair(1024);
      const cert = forge.pki.createCertificate();
      cert.publicKey = keys.publicKey;
      cert.serialNumber = '01';
      const now = Date.now();
      cert.validity.notBefore = new Date(now - 2 * 86_400_000 - (options.expired ? 400 * 86_400_000 : 0));
      cert.validity.notAfter = new Date(now + (options.expired ? -86_400_000 : 365 * 86_400_000));
      const attrs: forge.pki.CertificateField[] = [{ name: 'commonName', value: 'realfy-test' }];
      if (options.cuit) attrs.push({ name: 'serialNumber', value: `CUIT ${options.cuit}` });
      cert.setSubject(attrs);
      cert.setIssuer(attrs);
      cert.sign(keys.privateKey, forge.md.sha256.create());
      return { certPem: forge.pki.certificateToPem(cert), keyPem: forge.pki.privateKeyToPem(keys.privateKey) };
    }
    const upload = (token: string, body: Record<string, unknown>) =>
      http().post('/api/invoices/certificate').set(auth(token)).send(body);

    it('CP-1926 y CP-1928: informa si la facturación es simulada sin revelar nada del certificado, y solo el Admin lo cambia de ambiente', async () => {
      const { token, tenantId } = await tenantWithAdmin();
      await createIssuer(token, RI_CUIT, FiscalCondition.ResponsableInscripto);
      const gerente = await tokenFor(tenantId, UserRole.Gerente);
      const marketing = await tokenFor(tenantId, UserRole.Marketing);

      const before = await http().get('/api/invoices/environment').set(auth(gerente)).expect(200);
      expect(before.body).toEqual({ simulated: true, hasCertificate: false, isProduction: null, keyReadable: null });
      await http().get('/api/invoices/environment').set(auth(marketing)).expect(403);

      await upload(token, makeCertificate({ cuit: RI_CUIT.replace(/-/g, '') })).expect(201);
      const homologation = await http().get('/api/invoices/environment').set(auth(gerente)).expect(200);
      expect(homologation.body).toEqual({ simulated: true, hasCertificate: true, isProduction: false, keyReadable: true });
      expect(JSON.stringify(homologation.body)).not.toMatch(/PEM|KEY|commonName/);

      // Pasar a producción es explícito y exclusivo del Admin.
      const patch = (t: string, b: Record<string, unknown>) =>
        http().patch('/api/invoices/certificate/environment').set(auth(t)).send(b);
      expect((await patch(token, { isProduction: true })).body.error).toBe('PRODUCTION_CONFIRMATION_REQUIRED');
      await patch(gerente, { isProduction: true, confirmProduction: true }).expect(403);
      expect((await http().get('/api/invoices/environment').set(auth(gerente))).body.isProduction).toBe(false);

      const changed = await patch(token, { isProduction: true, confirmProduction: true }).expect(200);
      expect(changed.body.isProduction).toBe(true);
      expect(changed.body.simulated).toBe(true); // con ARCA_MOCK el cambio no tiene efecto
      expect((await http().get('/api/invoices/environment').set(auth(gerente))).body.isProduction).toBe(true);
      await patch(token, { isProduction: false }).expect(200);

      // Quedó registrado quién lo cambió y a qué ambiente, sin ningún material del certificado.
      const audits = await rawPrisma().auditLog.findMany({ where: { tenantId, entity: 'ArcaCertificate' }, orderBy: { createdAt: 'asc' } });
      const operations = audits.map((a: any) => (a.changes as any)?.operation);
      expect(operations).toEqual(expect.arrayContaining(['certificate-upload', 'certificate-environment']));
      expect(audits.every((a: any) => a.userId)).toBe(true);
      const log = await rawPrisma().arcaCertificateAccessLog.findMany({ where: { tenantId } });
      expect(log.map((l: any) => l.reason)).toEqual(
        expect.arrayContaining(['certificate:uploaded', 'certificate:environment:production', 'certificate:environment:homologation']),
      );
      expect(log.every((l: any) => String(l.actor).startsWith('user:'))).toBe(true);
    });

    it('CP-1932: un Gerente no ve ni sube el certificado', async () => {
      const { token, tenantId } = await tenantWithAdmin();
      const gerente = await tokenFor(tenantId, UserRole.Gerente);
      await upload(token, makeCertificate()).expect(201);
      await http().get('/api/invoices/certificate').set(auth(gerente)).expect(403);
      await upload(gerente, makeCertificate()).expect(403);
    });

    it('CP-1927: al subir el certificado se elige el ambiente y producción exige confirmarlo', async () => {
      const { token } = await tenantWithAdmin();
      await createIssuer(token, RI_CUIT, FiscalCondition.ResponsableInscripto);
      const pems = makeCertificate({ cuit: RI_CUIT.replace(/-/g, '') });
      const sinConfirmar = await upload(token, { ...pems, isProduction: true });
      expect(sinConfirmar.status).toBe(400);
      expect(sinConfirmar.body.error).toBe('PRODUCTION_CONFIRMATION_REQUIRED');
      const ok = await upload(token, { ...pems, isProduction: true, confirmProduction: true }).expect(201);
      expect(ok.body.isProduction).toBe(true);
      expect(ok.body).not.toHaveProperty('keyPem');
    });

    it('CP-1952: un certificado de producción lleva el CUIT de un emisor activo; reemplazar conserva el ambiente', async () => {
      const { token } = await tenantWithAdmin();
      await createIssuer(token, RI_CUIT, FiscalCondition.ResponsableInscripto);
      // Sin CUIT en el sujeto o con el de otro titular no se acepta para producción.
      const sinCuit = await upload(token, { ...makeCertificate(), isProduction: true, confirmProduction: true });
      expect(sinCuit.body.error).toBe('CERTIFICATE_CUIT_REQUIRED');
      const ajeno = await upload(token, { ...makeCertificate({ cuit: MONO_CUIT.replace(/-/g, '') }), isProduction: true, confirmProduction: true });
      expect(ajeno.body.error).toBe('CERTIFICATE_CUIT_MISMATCH');

      await upload(token, { ...makeCertificate({ cuit: RI_CUIT.replace(/-/g, '') }), isProduction: true, confirmProduction: true }).expect(201);
      // Reemplazarlo sin decir el ambiente lo deja en producción; pedir homologación es explícito.
      const same = await upload(token, makeCertificate({ cuit: RI_CUIT.replace(/-/g, '') })).expect(201);
      expect(same.body.isProduction).toBe(true);
      const back = await upload(token, { ...makeCertificate({ cuit: RI_CUIT.replace(/-/g, '') }), isProduction: false }).expect(201);
      expect(back.body.isProduction).toBe(false);
    });

    it('CP-1929, CP-1930 y CP-1931: reemplaza el certificado validando la clave, la vigencia y el CUIT, y deja el registro', async () => {
      const { token, tenantId } = await tenantWithAdmin();
      await prisma.baseClient.tenant.update({ where: { id: tenantId }, data: { cuit: RI_CUIT } });
      await createIssuer(token, RI_CUIT, FiscalCondition.ResponsableInscripto);
      const own = await rawPrisma().arcaIssuer.findFirst({ where: { tenantId } });
      expect(own?.isSelf).toBe(true);

      const first = makeCertificate({ cuit: RI_CUIT.replace(/-/g, '') });
      const uploaded = await upload(token, first).expect(201);

      // La clave de otro certificado no sirve.
      const other = makeCertificate({ cuit: RI_CUIT.replace(/-/g, '') });
      const mismatch = await upload(token, { certPem: other.certPem, keyPem: first.keyPem });
      expect(mismatch.status).toBe(400);
      expect(mismatch.body.error).toBe('KEY_CERTIFICATE_MISMATCH');
      // Un certificado vencido tampoco.
      const expired = makeCertificate({ cuit: RI_CUIT.replace(/-/g, ''), expired: true });
      expect((await upload(token, expired)).body.error).toBe('CERTIFICATE_EXPIRED');
      // Ni el de otro CUIT.
      const foreign = makeCertificate({ cuit: MONO_CUIT.replace(/-/g, '') });
      expect((await upload(token, foreign)).body.error).toBe('CERTIFICATE_CUIT_MISMATCH');
      // Ni una clave que no es PEM.
      expect((await upload(token, { certPem: first.certPem, keyPem: 'no es una clave' })).body.error).toBe('INVALID_PRIVATE_KEY');

      // El reemplazo válido usa la misma fila, informa el vencimiento nuevo y deja el registro.
      const replaced = await upload(token, other).expect(201);
      expect(replaced.body.id).toBe(uploaded.body.id);
      expect(new Date(replaced.body.notAfter).getTime()).toBeGreaterThan(Date.now());
      expect(await rawPrisma().arcaCertificate.count({ where: { tenantId } })).toBe(1);
      const log = await rawPrisma().arcaCertificateAccessLog.findMany({ where: { tenantId } });
      expect(log.map((l: any) => l.reason).sort()).toEqual(['certificate:replaced', 'certificate:uploaded']);

      // La bitácora no guarda el PEM ni la clave privada, ni siquiera en el cuerpo del pedido.
      const audits = await rawPrisma().auditLog.findMany({ where: { tenantId } });
      const text = JSON.stringify(audits);
      expect(text).not.toContain('PRIVATE KEY');
      expect(text).not.toContain('BEGIN CERTIFICATE');
      expect(audits.filter((a: any) => a.entity === 'ArcaCertificate')).toHaveLength(2);
    });
  });

  // ─── 5 bis. PDF ───────────────────────────────────────

  describe('PDF del comprobante', () => {
    it('CP-1942: se descarga con nombre fijo, solo lo lee quien puede ver comprobantes y es de otra inmobiliaria un 404', async () => {
      const { token, tenantId } = await tenantWithAdmin();
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      const emitted = await http().post('/api/invoices/emit').set(auth(token)).send(bodyOf(wizard(0), issuerId)).expect(201);

      const pdf = await http().get(`/api/invoices/${emitted.body.id}/pdf`).set(auth(token)).expect(200);
      expect(pdf.headers['content-type']).toContain('application/pdf');
      expect(pdf.headers['content-disposition']).toBe('attachment; filename="factura-C-0001-00000001.pdf"');

      const ventas = await tokenFor(tenantId, UserRole.Ventas);
      await http().get(`/api/invoices/${emitted.body.id}/pdf`).set(auth(ventas)).expect(200);
      const marketing = await tokenFor(tenantId, UserRole.Marketing);
      await http().get(`/api/invoices/${emitted.body.id}/pdf`).set(auth(marketing)).expect(403);

      const other = await tenantWithAdmin();
      await http().get(`/api/invoices/${emitted.body.id}/pdf`).set(auth(other.token)).expect(404);
    });
  });

  // ─── 6. Libro IVA ─────────────────────────────────────

  describe('Libro IVA', () => {
    async function emitSome(token: string) {
      const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
      const a = await http().post('/api/invoices/emit').set(auth(token)).send(bodyOf(wizard(0), issuerId)).expect(201);
      const b = await http()
        .post('/api/invoices/emit')
        .set(auth(token))
        .send(bodyOf(wizard(0), issuerId, { impTotal: '1000.00', impNeto: '1000.00' }))
        .expect(201);
      await http().post(`/api/invoices/${b.body.id}/void`).set(auth(token)).send({}).expect(201);
      return { a: a.body, b: b.body, issuerId };
    }
    const generate = (token: string, body: Record<string, unknown> = { period: PERIOD }) =>
      http().post('/api/invoices/libro-iva/generate').set(auth(token)).send(body);
    const binary = (res: any, cb: (e: Error | null, b: Buffer) => void) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    };

    it('CP-1934 y CP-1935: genera el libro de un período, lo lista y lo descarga por la API con auditoría', async () => {
      const { token, tenantId } = await tenantWithAdmin();
      await emitSome(token);

      // El servidor es simulado: el libro es el simulado y lleva la leyenda de prueba.
      const generated = await generate(token).expect(201);
      expect(generated.body).toHaveLength(1);
      expect(generated.body[0]).toMatchObject({ period: PERIOD, rowCount: 3, version: 1, environment: 'simulado', presentedAt: null });

      const list = await http().get('/api/invoices/libro-iva').set(auth(token)).expect(200);
      expect(list.body).toHaveLength(1);
      // Nunca se entrega el enlace al almacenamiento.
      expect(Object.keys(list.body[0]).sort()).toEqual([
        'environment', 'fileId', 'fileName', 'generatedAt', 'id', 'issuerCuit', 'issuerId', 'issuerName', 'legacy', 'period', 'presentedAt', 'rowCount', 'version',
      ]);

      const download = await http()
        .get(`/api/invoices/libro-iva/${list.body[0].id}/download`)
        .set(auth(token))
        .buffer(true)
        .parse(binary)
        .expect(200);
      expect(download.headers['content-disposition']).toMatch(
        new RegExp(`^attachment; filename="libro-iva-ventas-${PERIOD}-${MONO_CUIT.replace(/-/g, '')}-v1-prueba\\.xlsx"`),
      );
      expect(download.headers['content-type']).toContain('spreadsheetml.sheet');
      expect(download.headers['cache-control']).toBe('no-store');

      // Las notas de crédito restan: la factura de 350000.50 más la de 1000 menos su nota de 1000.
      const workbook = new ExcelJS.Workbook();
      await (workbook.xlsx.load as any)(download.body);
      const sheet = workbook.worksheets[0];
      const header: string[] = [];
      sheet.getRow(1).eachCell((cell) => header.push(String(cell.value)));
      const totalCol = header.indexOf('Imp. Total ($)') + 1;
      const amounts = [2, 3, 4].map((r) => Number(sheet.getRow(r).getCell(totalCol).value));
      expect(amounts.sort((x, y) => x - y)).toEqual([-1000, 1000, 350000.5]);
      // Lista al receptor (no al emisor) y lleva la leyenda de prueba.
      expect(sheet.getRow(2).getCell(header.indexOf('Razón Social') + 1).value).toBe('Consumidor Final');
      expect(String(sheet.getRow(sheet.rowCount).getCell(1).value)).toContain('DOCUMENTO DE PRUEBA');

      // Quedó registrado quién lo bajó.
      const audits = await rawPrisma().auditLog.findMany({ where: { tenantId, entity: 'LibroIvaExport' } });
      const downloads = audits.filter((a: any) => (a.changes as any)?.operation === 'libro-iva-download');
      expect(downloads).toHaveLength(1);
      expect(downloads[0].userId).toBeTruthy();
      expect((downloads[0].changes as any).period).toBe(PERIOD);
    });

    it('CP-1968: cada generación es una versión nueva y el archivo anterior se conserva', async () => {
      const { token } = await tenantWithAdmin();
      const { issuerId } = await emitSome(token);
      const first = (await generate(token).expect(201)).body[0];
      await http().post('/api/invoices/emit').set(auth(token)).send(bodyOf(wizard(0), issuerId)).expect(201);
      const second = (await generate(token).expect(201)).body[0];
      expect(second).toMatchObject({ version: 2, rowCount: 4 });

      const list = await http().get('/api/invoices/libro-iva').set(auth(token)).expect(200);
      expect(list.body.map((l: any) => [l.version, l.rowCount]).sort()).toEqual([[1, 3], [2, 4]]);
      // El primero se puede bajar y sigue teniendo sus tres filas.
      const old = await http().get(`/api/invoices/libro-iva/${first.id}/download`).set(auth(token)).buffer(true).parse(binary).expect(200);
      const workbook = new ExcelJS.Workbook();
      await (workbook.xlsx.load as any)(old.body);
      expect(workbook.worksheets[0].rowCount).toBeGreaterThanOrEqual(5);
    });

    it('CP-1968: un libro presentado no se regenera sin confirmar y la confirmación queda auditada', async () => {
      const { token, tenantId } = await tenantWithAdmin();
      await emitSome(token);
      const first = (await generate(token).expect(201)).body[0];
      const presented = await http().post(`/api/invoices/libro-iva/${first.id}/present`).set(auth(token)).expect(201);
      expect(presented.body.presentedAt).toBeTruthy();

      const blocked = await generate(token);
      expect(blocked.status).toBe(409);
      expect(blocked.body.error).toBe('LIBRO_IVA_PRESENTED');
      expect((await http().get('/api/invoices/libro-iva').set(auth(token))).body).toHaveLength(1);

      const confirmed = await generate(token, { period: PERIOD, confirmPresented: true }).expect(201);
      expect(confirmed.body[0].version).toBe(2);
      const audits = await rawPrisma().auditLog.findMany({ where: { tenantId, entity: 'LibroIvaExport' } });
      expect(audits.map((a: any) => (a.changes as any)?.operation)).toEqual(
        expect.arrayContaining(['libro-iva-present', 'libro-iva-regenerate-presented']),
      );
    });

    it('CP-1966: un comprobante emitido por cuenta de otro emisor va a su propio libro', async () => {
      const { token } = await tenantWithAdmin();
      const { issuerId } = await emitSome(token);
      const locador = await createIssuer(token, '30-00000005-8', FiscalCondition.Monotributista);
      await http().post('/api/invoices/emit').set(auth(token)).send(bodyOf(wizard(0), locador)).expect(201);
      const books = (await generate(token).expect(201)).body;
      expect(books.map((b: any) => [b.issuerId, b.rowCount]).sort()).toEqual(
        [[issuerId, 3], [locador, 1]].sort(),
      );
    });

    it('CP-1935: rechaza períodos inválidos, futuros o sin comprobantes, y los roles sin permiso', async () => {
      const { token, tenantId } = await tenantWithAdmin();
      const lectura = await tokenFor(tenantId, UserRole.Lectura);
      const liquidaciones = await tokenFor(tenantId, UserRole.Liquidaciones);

      expect((await generate(token, { period: '2026-13' })).status).toBe(400);
      expect((await generate(token, { period: '2099-01' })).body.error).toBe('PERIOD_IN_FUTURE');
      expect((await generate(token)).body.error).toBe('LIBRO_IVA_EMPTY');
      expect((await http().get('/api/invoices/libro-iva/no-existe/download').set(auth(token))).status).toBe(404);

      await http().get('/api/invoices/libro-iva').set(auth(lectura)).expect(403);
      await generate(lectura).expect(403);
      await http().get('/api/invoices/libro-iva/x/download').set(auth(lectura)).expect(403);
      await http().post('/api/invoices/libro-iva/x/present').set(auth(liquidaciones)).expect(403);
      await http().get('/api/invoices/libro-iva').set(auth(liquidaciones)).expect(200);
    });

    it('CP-1935: un libro no se baja desde otra inmobiliaria', async () => {
      const one = await tenantWithAdmin();
      await emitSome(one.token);
      const book = (await generate(one.token).expect(201)).body[0];
      const other = await tenantWithAdmin();
      await http().get(`/api/invoices/libro-iva/${book.id}/download`).set(auth(other.token)).expect(404);
      expect((await http().get('/api/invoices/libro-iva').set(auth(other.token))).body).toHaveLength(0);
    });

    // ─── Libro IVA en el almacén cifrado (S7) ────────────

    describe('almacén cifrado (ADR-0024)', () => {
      const filesOf = (tenantId: string) => rawPrisma().storedFile.findMany({ where: { tenantId, purpose: 'LibroIva' } });
      const open = (token: string, fileId: string) => http().get(`/api/files/${fileId}`).set(auth(token)).buffer(true).parse(binary);

      it('CP-3965 — el libro se guarda cifrado: el listado trae fileId sin ninguna dirección, y la fila no guarda clave ni enlace del almacenamiento', async () => {
        const { token, tenantId } = await tenantWithAdmin();
        await emitSome(token);
        const generated = (await generate(token).expect(201)).body[0];
        expect(generated.fileId).toEqual(expect.any(String));

        const row = await rawPrisma().libroIvaExport.findUniqueOrThrow({ where: { id: generated.id } });
        expect(row).toMatchObject({ s3Key: null, fileUrl: null, fileId: generated.fileId });
        expect(stored.size).toBe(0);

        const [file] = await filesOf(tenantId);
        expect(file).toMatchObject({
          id: generated.fileId,
          ownerType: 'Tenant',
          ownerId: tenantId,
          dataClass: 'Interno',
          variant: 'Original',
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          objectKey: `v1/${tenantId}/${file.id}`,
        });
        const object = files.raw('private', file.objectKey)!;
        expect(object.subarray(0, 4).toString('latin1')).toBe('RFYF');
        // En el almacenamiento no hay un ZIP legible: el contenido va cifrado.
        expect(object.includes(Buffer.from('xl/workbook.xml'))).toBe(false);

        const list = await http().get('/api/invoices/libro-iva').set(auth(token)).expect(200);
        expect(JSON.stringify(list.body)).not.toMatch(/https?:|s3Key|fileUrl|storage/i);
      });

      it('CP-3965 — el libro se baja por su ruta y por GET /files/:id, con el mismo contenido y sin guardar en caché', async () => {
        const { token } = await tenantWithAdmin();
        await emitSome(token);
        const book = (await generate(token).expect(201)).body[0];
        const viaBook = await http().get(`/api/invoices/libro-iva/${book.id}/download`).set(auth(token)).buffer(true).parse(binary).expect(200);
        const viaFiles = await open(token, book.fileId).expect(200);
        expect(viaFiles.body.equals(viaBook.body)).toBe(true);
        expect(viaFiles.headers['cache-control']).toBe('no-store');
        expect(viaFiles.headers['content-type']).toContain('spreadsheetml.sheet');
        expect(viaFiles.headers['content-disposition']).toContain(`libro-iva-ventas-${PERIOD}-`);
        expect(viaBook.headers['content-security-policy']).toContain('sandbox');
        expect(viaBook.headers['x-content-type-options']).toBe('nosniff');
        // El contenido es una planilla de verdad.
        const workbook = new ExcelJS.Workbook();
        await (workbook.xlsx.load as any)(viaFiles.body);
        expect(workbook.worksheets[0].rowCount).toBeGreaterThanOrEqual(5);
      });

      it('CP-3982 — matriz de acceso: Admin, Gerente y Liquidaciones abren el libro; Lectura, Ventas, Soporte y Marketing no, ni por su ruta ni por /files/:id', async () => {
        const { token, tenantId } = await tenantWithAdmin();
        await emitSome(token);
        const book = (await generate(token).expect(201)).body[0];
        for (const role of [UserRole.Gerente, UserRole.Liquidaciones]) {
          const t = await tokenFor(tenantId, role);
          expect([role, (await open(t, book.fileId)).status]).toEqual([role, 200]);
          expect([role, (await http().get(`/api/invoices/libro-iva/${book.id}/download`).set(auth(t)).buffer(true).parse(binary)).status]).toEqual([role, 200]);
        }
        for (const role of [UserRole.Lectura, UserRole.Ventas, UserRole.Soporte, UserRole.Marketing]) {
          const t = await tokenFor(tenantId, role);
          expect([role, (await open(t, book.fileId)).status]).toEqual([role, 403]);
          expect([role, (await http().get(`/api/invoices/libro-iva/${book.id}/download`).set(auth(t))).status]).toEqual([role, 403]);
          expect([role, (await http().get('/api/invoices/libro-iva').set(auth(t))).status]).toEqual([role, 403]);
        }
        // Cada rechazo de /files/:id quedó registrado con su motivo.
        const denied = await rawPrisma().sensitiveAccessLog.findMany({ where: { tenantId, subjectId: book.fileId, outcome: 'Denied' } });
        expect(denied.length).toBe(4);
        expect(new Set(denied.map((d) => d.reason))).toEqual(new Set(['ROLE']));
      });

      it('CP-3983 — la política de lectura de la inmobiliaria también manda: sin invoices para Liquidaciones, el libro no se abre', async () => {
        const { token, tenantId } = await tenantWithAdmin();
        await emitSome(token);
        const book = (await generate(token).expect(201)).body[0];
        const liquidaciones = await tokenFor(tenantId, UserRole.Liquidaciones);
        await http().put('/api/tenants/me/read-policy').set(auth(token)).send({ ...DEFAULT_READ_POLICY, invoices: [UserRole.Admin] }).expect(200);
        expect((await open(liquidaciones, book.fileId)).status).toBe(403);
        expect((await http().get(`/api/invoices/libro-iva/${book.id}/download`).set(auth(liquidaciones))).status).toBe(403);
        expect((await open(token, book.fileId)).status).toBe(200);
      });

      it('CP-3982 — otra inmobiliaria recibe 404 por las dos rutas y no lo ve en su listado; un id inexistente también es 404', async () => {
        const one = await tenantWithAdmin();
        await emitSome(one.token);
        const book = (await generate(one.token).expect(201)).body[0];
        const other = await tenantWithAdmin();
        expect((await open(other.token, book.fileId)).status).toBe(404);
        expect((await http().get(`/api/invoices/libro-iva/${book.id}/download`).set(auth(other.token))).status).toBe(404);
        expect((await open(one.token, '00000000-0000-4000-8000-000000000000')).status).toBe(404);
      });

      it('CP-3984 — un libro anterior al almacén (con clave y sin archivo cifrado) sigue bajándose por su ruta; por /files/:id no existe', async () => {
        const { token, tenantId } = await tenantWithAdmin();
        const issuerId = await createIssuer(token, MONO_CUIT, FiscalCondition.Monotributista);
        stored.set('fiscal/viejo/libro.xlsx', Buffer.from('planilla anterior'));
        const old = await rawPrisma().libroIvaExport.create({
          data: { tenantId, issuerId, period: PERIOD, environment: 'produccion', version: 1, rowCount: 1, s3Key: 'fiscal/viejo/libro.xlsx', fileUrl: '', generatedAt: new Date() },
        });
        const list = await http().get('/api/invoices/libro-iva').set(auth(token)).expect(200);
        expect(list.body).toEqual([expect.objectContaining({ id: old.id, fileId: null })]);
        const res = await http().get(`/api/invoices/libro-iva/${old.id}/download`).set(auth(token)).buffer(true).parse(binary).expect(200);
        expect(res.body.toString()).toBe('planilla anterior');
        expect((await http().get(`/api/invoices/libro-iva/${old.id}/download`).set(auth(await tokenFor(tenantId, UserRole.Ventas)))).status).toBe(403);
      });

      it('CP-3984 — regenerar deja la versión anterior con su archivo cifrado, que se sigue abriendo', async () => {
        const { token, tenantId } = await tenantWithAdmin();
        const { issuerId } = await emitSome(token);
        const first = (await generate(token).expect(201)).body[0];
        await http().post('/api/invoices/emit').set(auth(token)).send(bodyOf(wizard(0), issuerId)).expect(201);
        const second = (await generate(token).expect(201)).body[0];
        expect(second.fileId).not.toBe(first.fileId);
        expect(await filesOf(tenantId)).toHaveLength(2);
        expect((await open(token, first.fileId)).status).toBe(200);
        expect((await open(token, second.fileId)).status).toBe(200);
      });

      it('CP-3965 — un objeto alterado en el almacenamiento no se entrega: 500 FILE_INTEGRITY_ERROR', async () => {
        const { token, tenantId } = await tenantWithAdmin();
        await emitSome(token);
        const book = (await generate(token).expect(201)).body[0];
        const [file] = await filesOf(tenantId);
        const object = Buffer.from(files.raw('private', file.objectKey)!);
        object[object.length - 20] ^= 0xff;
        files.replace('private', file.objectKey, object);
        const res = await open(token, book.fileId);
        expect(res.status).toBe(500);
        expect(JSON.parse(res.body.toString()).error).toBe('FILE_INTEGRITY_ERROR');
      });
    });
  });
});
