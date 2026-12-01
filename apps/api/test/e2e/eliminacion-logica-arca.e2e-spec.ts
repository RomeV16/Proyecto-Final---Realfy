import { readFileSync } from 'fs';
import { join } from 'path';
import { randomBytes, randomUUID } from 'crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import * as forge from 'node-forge';
import { FiscalCondition, todayInAR } from '@realfy/shared';
import { setupTestApp, cleanDatabase, teardownTestApp, createTestUser } from '../helpers/test-utils';
import { rawPrisma } from '../helpers/raw-prisma';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { includeDeleted, PhysicalDeleteForbiddenError } from '../../src/common/prisma/soft-delete';
import { resetAfipMock } from '../../src/modules/invoices/arca/__mocks__/afip-mock';

/**
 * Eliminación lógica de la configuración de ARCA (ADR-0020, plan de eliminación lógica, PR 5, cuarta parte): emisor,
 * punto de venta y certificado. Con ARCA simulado (ARCA_MOCK=1).
 *
 * Lo que importa es la facturación: ningún comprobante emitido queda sin su emisor ni su punto de venta legibles
 * (detalle y PDF), un emisor con comprobantes no se da de baja (CP-1922), y dar de alta otra vez el mismo CUIT,
 * el mismo punto de venta o el certificado reutiliza la misma fila. El certificado eliminado no conserva su material
 * cifrado: queda la fila con nombre, vigencia, quién y cuándo.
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
const MONO_CUIT = '30-00000003-1';
const RI_CUIT = '30-00000002-3';

describe('Eliminación lógica de emisor, punto de venta y certificado ARCA (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const previousArcaMock = process.env['ARCA_MOCK'];
  const previousMasterKey = process.env['ARCA_MASTER_KEY'];

  beforeAll(async () => {
    process.env['ARCA_MOCK'] = '1';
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
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    resetAfipMock();
  });

  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function admin() {
    const { accessToken, user } = await createTestUser(app);
    return { token: accessToken as string, tenantId: user.tenantId as string, userId: user.id as string };
  }

  async function emisor(token: string, cuit = MONO_CUIT, fiscalCondition = FiscalCondition.Monotributista, pdv = 1) {
    const res = await http()
      .post('/api/invoices/issuers')
      .set(auth(token))
      .send({ cuit, businessName: `Emisor ${cuit}`, fiscalCondition })
      .expect(201);
    await http().post(`/api/invoices/issuers/${res.body.id}/pdv`).set(auth(token)).send({ number: pdv }).expect(201);
    return res.body.id as string;
  }

  /** Factura C del asistente, con el emisor y el punto de venta dados y las fechas de hoy. */
  function facturaC(issuerId: string, ptoVta = 1) {
    const body = JSON.parse(JSON.stringify(FIXTURE.cases[0].expected.body));
    body.issuerId = issuerId;
    body.clientRequestId = randomUUID();
    body.cbteFch = TODAY;
    body.fchServDesde = FIRST_OF_MONTH;
    body.fchServHasta = TODAY;
    body.fchVtoPago = TODAY;
    body.ptoVta = ptoVta;
    return body;
  }

  function certificado(cuit?: string) {
    const keys = forge.pki.rsa.generateKeyPair(1024);
    const cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey;
    cert.serialNumber = '01';
    const now = Date.now();
    cert.validity.notBefore = new Date(now - 2 * 86_400_000);
    cert.validity.notAfter = new Date(now + 365 * 86_400_000);
    const attrs: forge.pki.CertificateField[] = [{ name: 'commonName', value: 'realfy-baja' }];
    if (cuit) attrs.push({ name: 'serialNumber', value: `CUIT ${cuit}` });
    cert.setSubject(attrs);
    cert.setIssuer(attrs);
    cert.sign(keys.privateKey, forge.md.sha256.create());
    return { certPem: forge.pki.certificateToPem(cert), keyPem: forge.pki.privateKeyToPem(keys.privateKey) };
  }

  it('CP-3605 — un emisor sin comprobantes dado de baja queda con quién y cuándo; no emite, y dar de alta el mismo CUIT reactiva la fila', async () => {
    const { token, userId } = await admin();
    const issuerId = await emisor(token);

    await http().delete(`/api/invoices/issuers/${issuerId}`).set(auth(token)).expect(200);

    const fila = await rawPrisma().arcaIssuer.findUniqueOrThrow({ where: { id: issuerId } });
    expect(fila.deletedAt).toBeInstanceOf(Date);
    expect(fila.deletedById).toBe(userId);
    // Escritura doble mientras dure la transición (ADR-0020).
    expect(fila.isActive).toBe(false);

    expect((await http().get('/api/invoices/issuers').set(auth(token)).expect(200)).body).toHaveLength(0);
    // Emitir con él dice que está dado de baja (no que no existe).
    const emit = await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId));
    expect([emit.status, emit.body.error]).toEqual([400, 'ISSUER_INACTIVE']);
    await http().patch(`/api/invoices/issuers/${issuerId}`).set(auth(token)).send({ businessName: 'Otro' }).expect(404);
    await http().delete(`/api/invoices/issuers/${issuerId}`).set(auth(token)).expect(404);

    // Alta otra vez: la misma fila, viva, con sus puntos de venta.
    const again = await http()
      .post('/api/invoices/issuers')
      .set(auth(token))
      .send({ cuit: MONO_CUIT, businessName: 'Emisor reactivado', fiscalCondition: FiscalCondition.Monotributista })
      .expect(201);
    expect(again.body.id).toBe(issuerId);
    expect(again.body.puntosDeVenta.map((p: any) => p.number)).toEqual([1]);
    const viva = await rawPrisma().arcaIssuer.findUniqueOrThrow({ where: { id: issuerId } });
    expect([viva.deletedAt, viva.deletedById, viva.isActive]).toEqual([null, null, true]);
    await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId)).expect(201);

    expect(await rawPrisma().auditLog.count({ where: { action: 'DELETE', entityId: issuerId } })).toBeGreaterThanOrEqual(1);
  });

  it('CP-3606 — un emisor con comprobantes no se da de baja; el comprobante de un emisor dado de baja sigue legible (detalle y PDF)', async () => {
    const { token } = await admin();
    const issuerId = await emisor(token);
    const emitted = (await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId)).expect(201)).body;

    const res = await http().delete(`/api/invoices/issuers/${issuerId}`).set(auth(token)).expect(400);
    expect(res.body.error).toBe('ISSUER_HAS_COMPROBANTES');
    expect((await rawPrisma().arcaIssuer.findUniqueOrThrow({ where: { id: issuerId } })).deletedAt).toBeNull();

    // Uno dado de baja por otra vía (una versión anterior, una reparación): su comprobante se sigue leyendo entero.
    await rawPrisma().arcaIssuer.update({ where: { id: issuerId }, data: { isActive: false, deletedAt: new Date() } });
    const detail = await http().get(`/api/invoices/${emitted.id}`).set(auth(token)).expect(200);
    expect([detail.body.issuerId, detail.body.puntoDeVenta, detail.body.cae]).toEqual([issuerId, 1, emitted.cae]);
    const list = await http().get('/api/invoices').set(auth(token)).expect(200);
    expect((list.body.items ?? list.body.data ?? list.body).map((c: any) => c.id)).toContain(emitted.id);
    const pdf = await http().get(`/api/invoices/${emitted.id}/pdf`).set(auth(token)).expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(pdf.headers['content-disposition']).toBe('attachment; filename="factura-C-0001-00000001.pdf"');
  });

  it('CP-3607 — un punto de venta eliminado queda marcado, sale de los listados y no se usa; lo emitido con él sigue legible y el mismo número lo reactiva', async () => {
    const { token, userId } = await admin();
    const issuerId = await emisor(token, MONO_CUIT, FiscalCondition.Monotributista, 1);
    await http().post(`/api/invoices/issuers/${issuerId}/pdv`).set(auth(token)).send({ number: 2 }).expect(201);
    const emitted = (await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId, 1)).expect(201)).body;
    const pdvs = (await http().get(`/api/invoices/issuers/${issuerId}/pdv`).set(auth(token)).expect(200)).body;
    const uno = pdvs.find((p: any) => p.number === 1);

    await http().delete(`/api/invoices/pdv/${uno.id}`).set(auth(token)).expect(200);

    const fila = await rawPrisma().arcaPuntoDeVenta.findUniqueOrThrow({ where: { id: uno.id } });
    expect([fila.deletedAt instanceof Date, fila.deletedById]).toEqual([true, userId]);
    expect((await http().get(`/api/invoices/issuers/${issuerId}/pdv`).set(auth(token)).expect(200)).body.map((p: any) => p.number)).toEqual([2]);
    const issuers = (await http().get('/api/invoices/issuers').set(auth(token)).expect(200)).body;
    expect(issuers[0].puntosDeVenta.map((p: any) => p.number)).toEqual([2]);
    await http().delete(`/api/invoices/pdv/${uno.id}`).set(auth(token)).expect(404);

    // Emitir con el punto eliminado se rechaza diciéndolo; con el vivo, sale.
    const conEliminado = await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId, 1));
    expect([conEliminado.status, conEliminado.body.error]).toEqual([400, 'PDV_DELETED']);
    const next = (await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId, 2)).expect(201)).body;
    expect(next.puntoDeVenta).toBe(2);

    // Lo emitido con el punto eliminado sigue con su número, en el detalle y en el PDF.
    const detail = await http().get(`/api/invoices/${emitted.id}`).set(auth(token)).expect(200);
    expect(detail.body.puntoDeVenta).toBe(1);
    const pdf = await http().get(`/api/invoices/${emitted.id}/pdf`).set(auth(token)).expect(200);
    expect(pdf.headers['content-disposition']).toBe('attachment; filename="factura-C-0001-00000001.pdf"');

    // Darlo de alta otra vez reactiva la misma fila.
    const again = await http().post(`/api/invoices/issuers/${issuerId}/pdv`).set(auth(token)).send({ number: 1, nombre: 'Otra vez' }).expect(201);
    expect(again.body.id).toBe(uno.id);
    const viva = await rawPrisma().arcaPuntoDeVenta.findUniqueOrThrow({ where: { id: uno.id } });
    expect([viva.deletedAt, viva.deletedById, viva.nombre]).toEqual([null, null, 'Otra vez']);
  });

  it('CP-3608 — un certificado eliminado conserva la fila y su registro de accesos sin el material cifrado; subir otro reutiliza la fila', async () => {
    const { token, tenantId, userId } = await admin();
    const subido = (await http().post('/api/invoices/certificate').set(auth(token)).send(certificado()).expect(201)).body;
    const accesosAntes = await rawPrisma().arcaCertificateAccessLog.count({ where: { certificateId: subido.id } });
    expect(accesosAntes).toBeGreaterThan(0);

    await http().delete('/api/invoices/certificate').query({ force: 'true' }).set(auth(token)).expect(204);

    const fila = await rawPrisma().arcaCertificate.findUniqueOrThrow({ where: { id: subido.id } });
    expect(fila.deletedAt).toBeInstanceOf(Date);
    expect(fila.deletedById).toBe(userId);
    expect(fila.commonName).toBe('realfy-baja');
    // El material cifrado no se conserva.
    expect([fila.certEncrypted.length, fila.keyEncrypted.length, fila.dekWrapped.length, fila.keyDekWrapped?.length ?? 0]).toEqual([0, 0, 0, 0]);
    // El registro de accesos sigue.
    expect(await rawPrisma().arcaCertificateAccessLog.count({ where: { certificateId: subido.id } })).toBeGreaterThanOrEqual(accesosAntes);

    // Como sin certificado: la consulta no devuelve ninguno.
    expect((await http().get('/api/invoices/certificate').set(auth(token)).expect(200)).body?.id).toBeUndefined();
    const env = await http().get('/api/invoices/environment').set(auth(token)).expect(200);
    expect(env.body.hasCertificate).toBe(false);
    await http().delete('/api/invoices/certificate').query({ force: 'true' }).set(auth(token)).expect(404);

    // Subir otro reutiliza la misma fila (una por inmobiliaria), vivo y legible, en homologación.
    const otro = (await http().post('/api/invoices/certificate').set(auth(token)).send(certificado()).expect(201)).body;
    expect(otro.id).toBe(subido.id);
    expect(otro.isProduction).toBe(false);
    const viva = await rawPrisma().arcaCertificate.findUniqueOrThrow({ where: { id: subido.id } });
    expect([viva.deletedAt, viva.deletedById]).toEqual([null, null]);
    expect((await http().get('/api/invoices/environment').set(auth(token)).expect(200)).body).toMatchObject({ hasCertificate: true, keyReadable: true });
    expect(await rawPrisma().arcaCertificate.count({ where: { tenantId } })).toBe(1);
  });

  it('CP-3609 — contra el motor real, el código de producción no borra en duro emisor, punto de venta ni certificado, e includeDeleted() los encuentra', async () => {
    const { token, tenantId } = await admin();
    const issuerId = await emisor(token, RI_CUIT, FiscalCondition.ResponsableInscripto);
    const pdv = await rawPrisma().arcaPuntoDeVenta.findFirstOrThrow({ where: { issuerId } });
    const cert = (await http().post('/api/invoices/certificate').set(auth(token)).send(certificado()).expect(201)).body;
    const base = prisma.baseClient as any;
    await expect(base.arcaPuntoDeVenta.delete({ where: { id: pdv.id } })).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);
    await expect(base.arcaIssuer.deleteMany({ where: { id: issuerId } })).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);
    await expect(base.arcaCertificate.delete({ where: { id: cert.id } })).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);

    await http().delete(`/api/invoices/pdv/${pdv.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/invoices/issuers/${issuerId}`).set(auth(token)).expect(200);
    await http().delete('/api/invoices/certificate').query({ force: 'true' }).set(auth(token)).expect(204);
    expect(await base.arcaIssuer.findFirst({ where: { id: issuerId } })).toBeNull();
    expect(await base.arcaPuntoDeVenta.findFirst({ where: { id: pdv.id } })).toBeNull();
    expect(await base.arcaCertificate.findFirst({ where: { tenantId } })).toBeNull();
    expect((await base.arcaIssuer.findFirst({ where: { id: issuerId, ...includeDeleted() } }))?.id).toBe(issuerId);
    expect((await base.arcaPuntoDeVenta.findFirst({ where: { id: pdv.id, ...includeDeleted() } }))?.id).toBe(pdv.id);
    expect((await base.arcaCertificate.findFirst({ where: { tenantId, ...includeDeleted() } }))?.id).toBe(cert.id);
  });

  it('CP-3623 — lo emitido en un punto de venta eliminado se sigue acreditando: «Anular» y la nota de crédito parcial salen en ese punto', async () => {
    const { token } = await admin();
    const issuerId = await emisor(token, MONO_CUIT, FiscalCondition.Monotributista, 1);
    await http().post(`/api/invoices/issuers/${issuerId}/pdv`).set(auth(token)).send({ number: 2 }).expect(201);
    const a = (await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId, 1)).expect(201)).body;
    const b = (await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId, 1)).expect(201)).body;
    const uno = (await http().get(`/api/invoices/issuers/${issuerId}/pdv`).set(auth(token)).expect(200)).body.find((p: any) => p.number === 1);
    await http().delete(`/api/invoices/pdv/${uno.id}`).set(auth(token)).expect(200);

    // «Anular»: nota de crédito por lo pendiente, en el punto del original.
    const anulada = await http().post(`/api/invoices/${a.id}/void`).set(auth(token)).send({ clientRequestId: randomUUID() });
    expect([anulada.status, anulada.body.error]).toEqual([201, undefined]);
    expect([anulada.body.cbteTipo, anulada.body.puntoDeVenta]).toEqual([13, 1]);

    // Nota de crédito parcial (la de la web): también en el punto del original.
    const parcial = {
      ...facturaC(issuerId, 1),
      cbteTipo: 13,
      impTotal: '1000.00',
      impNeto: '1000.00',
      description: 'Devolución parcial',
      renglones: [{ descripcion: 'Devolución parcial', cantidad: '1', precioUnitario: '1000.00', alicuotaId: 5 }],
      cbtesAsoc: [{ tipo: 11, ptoVta: 1, nro: b.numero }],
    };
    const nc = await http().post('/api/invoices/emit-nc').set(auth(token)).send(parcial);
    expect([nc.status, nc.body.error]).toEqual([201, undefined]);
    expect(nc.body.puntoDeVenta).toBe(1);

    // Una factura nueva en ese punto sigue rechazándose.
    const nueva = await http().post('/api/invoices/emit').set(auth(token)).send(facturaC(issuerId, 1));
    expect([nueva.status, nueva.body.error]).toEqual([400, 'PDV_DELETED']);
  });

  it('CP-3624 — el reintento de algo ya autorizado devuelve lo guardado aunque después se haya eliminado su punto de venta', async () => {
    const { token } = await admin();
    const issuerId = await emisor(token, MONO_CUIT, FiscalCondition.Monotributista, 1);
    const pedido = facturaC(issuerId, 1);
    const primera = (await http().post('/api/invoices/emit').set(auth(token)).send(pedido).expect(201)).body;
    const pdv = (await http().get(`/api/invoices/issuers/${issuerId}/pdv`).set(auth(token)).expect(200)).body[0];
    await http().delete(`/api/invoices/pdv/${pdv.id}`).set(auth(token)).expect(200);

    const otra = await http().post('/api/invoices/emit').set(auth(token)).send(pedido);
    expect([otra.status, otra.body.id, otra.headers['x-idempotent-replay']]).toEqual([201, primera.id, 'true']);
    // Lo mismo con «Anular»: autorizada con el punto vivo, reintentada después de eliminarlo.
    await http().post(`/api/invoices/issuers/${issuerId}/pdv`).set(auth(token)).send({ number: 1 }).expect(201);
    const clave = randomUUID();
    const nc = (await http().post(`/api/invoices/${primera.id}/void`).set(auth(token)).send({ clientRequestId: clave }).expect(201)).body;
    await http().delete(`/api/invoices/pdv/${pdv.id}`).set(auth(token)).expect(200);
    const otraNc = await http().post(`/api/invoices/${primera.id}/void`).set(auth(token)).send({ clientRequestId: clave });
    expect([otraNc.status, otraNc.body.id, otraNc.headers['x-idempotent-replay']]).toEqual([201, nc.id, 'true']);
  });
});
