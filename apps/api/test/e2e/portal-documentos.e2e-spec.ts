import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import sharp from 'sharp';
import { AdjustmentPeriod, AdjustmentType, ContractStatus, ContractType, PersonRole, PropertyType } from '@realfy/shared';
import { cleanDatabase, createPortalInvitation, portalLogin, portalSetPassword, registerUser, setupTestApp, teardownTestApp } from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { plainPdf } from '../../src/common/files/pdf-samples.testing';
import { rawPrisma } from '../helpers/raw-prisma';

const PASSWORD = 'PortalPass123!';
const PDF = plainPdf();
const MISSING = '00000000-0000-4000-8000-000000000000';

const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(Buffer.from(c)));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

/**
 * Documentos compartidos en el portal (ADR-0024, S4): `GET /portal/documents` y `GET /portal/files/:id` con la matriz
 * de aislamiento: lo propio compartido, lo propio sin compartir, lo de la otra parte del contrato, lo de otro
 * inquilino, otra inmobiliaria, documento o persona eliminados y acceso al portal revocado.
 */
describe('Portal: documentos compartidos (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jpeg: Buffer;

  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    ({ app, prisma } = await setupTestApp());
    jpeg = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#336699' } }).jpeg().toBuffer();
  }, 120000);
  afterAll(async () => {
    await cleanDatabase(prisma);
    await teardownTestApp();
  });
  beforeEach(async () => {
    await cleanDatabase(prisma);
  });

  async function person(token: string, firstName: string, role: PersonRole, email: string) {
    const created = await api().post('/api/persons').set('Authorization', `Bearer ${token}`).send({ firstName, lastName: 'Prueba', email }).expect(201);
    await api().post(`/api/persons/${created.body.id}/roles`).set('Authorization', `Bearer ${token}`).send({ role }).expect(201);
    return created.body as { id: string };
  }

  async function property(token: string, title: string) {
    const res = await api()
      .post('/api/properties')
      .set('Authorization', `Bearer ${token}`)
      .send({ title, type: PropertyType.Departamento, street: 'Av. Santa Fe', number: '1234', city: 'Buenos Aires', province: 'CABA', area: 65, rooms: 2, bedrooms: 1, bathrooms: 1, price: 100000, currency: 'USD' })
      .expect(201);
    return res.body as { id: string };
  }

  async function contract(token: string, propertyId: string, persons: Array<{ personId: string; role: PersonRole }>) {
    const res = await api()
      .post('/api/contracts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        propertyId,
        contractType: ContractType.Alquiler,
        status: ContractStatus.Activo,
        startDate: '2025-01-01T00:00:00.000Z',
        endDate: '2027-01-01T00:00:00.000Z',
        rentAmount: '150000.00',
        rentCurrency: 'ARS',
        depositAmount: '300000.00',
        depositCurrency: 'ARS',
        adjustmentType: AdjustmentType.IPC,
        adjustmentPeriod: AdjustmentPeriod.Trimestral,
        persons,
        guarantees: [],
      })
      .expect(201);
    return res.body as { id: string };
  }

  async function portalSession(staffToken: string, personId: string, email: string) {
    const invitation = await createPortalInvitation(app, staffToken, personId);
    await portalSetPassword(app, invitation.token, PASSWORD);
    return (await portalLogin(app, email, PASSWORD)).tokens.accessToken as string;
  }

  /** Sube un documento de una persona por la ruta del personal, compartido con las audiencias indicadas. */
  async function upload(staffToken: string, personId: string, shared: Array<'Inquilino' | 'Propietario'>, kind = 'DniFrente', pdf = true) {
    const req = api().post(`/api/persons/${personId}/documents`).set('Authorization', `Bearer ${staffToken}`).field('kind', kind);
    for (const a of shared) req.field('sharedWith', a);
    const res = await req.attach('file', pdf ? PDF : jpeg, { filename: pdf ? 'Mi DNI.pdf' : 'dni.jpg', contentType: pdf ? 'application/pdf' : 'image/jpeg' }).expect(201);
    return res.body as { id: string; fileId: string };
  }

  /**
   * A (inquilino con su co-inquilino A2 en el mismo contrato), B (otro contrato, otra propiedad), el propietario P y
   * una segunda inmobiliaria con su propio inquilino.
   */
  async function scenario(prefix: string) {
    const staff = await registerUser(app, { email: `${prefix}-staff@test.com`, password: 'Password123!', firstName: 'Admin', lastName: 'Staff' });
    const t = staff.accessToken;
    const owner = await person(t, 'Paula', PersonRole.Propietario, `${prefix}-p@test.com`);
    const a = await person(t, 'Ana', PersonRole.Inquilino, `${prefix}-a@test.com`);
    const a2 = await person(t, 'Aldo', PersonRole.Inquilino, `${prefix}-a2@test.com`);
    const b = await person(t, 'Bruno', PersonRole.Inquilino, `${prefix}-b@test.com`);
    const contractA = await contract(t, (await property(t, 'Depto A')).id, [
      { personId: owner.id, role: PersonRole.Propietario },
      { personId: a.id, role: PersonRole.Inquilino },
      { personId: a2.id, role: PersonRole.Inquilino },
    ]);
    await contract(t, (await property(t, 'Depto B')).id, [
      { personId: owner.id, role: PersonRole.Propietario },
      { personId: b.id, role: PersonRole.Inquilino },
    ]);
    const tokenA = await portalSession(t, a.id, `${prefix}-a@test.com`);
    const tokenA2 = await portalSession(t, a2.id, `${prefix}-a2@test.com`);
    const tokenB = await portalSession(t, b.id, `${prefix}-b@test.com`);
    const tokenOwner = await portalSession(t, owner.id, `${prefix}-p@test.com`);

    const foreignStaff = await registerUser(app, { email: `${prefix}-otra@test.com`, password: 'Password123!', firstName: 'Otra', lastName: 'Inmo' });
    const fo = await person(foreignStaff.accessToken, 'Olga', PersonRole.Propietario, `${prefix}-fo@test.com`);
    const fi = await person(foreignStaff.accessToken, 'Iván', PersonRole.Inquilino, `${prefix}-fi@test.com`);
    await contract(foreignStaff.accessToken, (await property(foreignStaff.accessToken, 'Depto F')).id, [
      { personId: fo.id, role: PersonRole.Propietario },
      { personId: fi.id, role: PersonRole.Inquilino },
    ]);
    const tokenF = await portalSession(foreignStaff.accessToken, fi.id, `${prefix}-fi@test.com`);
    return { t, owner, a, a2, b, fi, contractA, tokenA, tokenA2, tokenB, tokenOwner, tokenF, foreignStaffToken: foreignStaff.accessToken };
  }

  const list = (token: string | null) => {
    const req = api().get('/api/portal/documents');
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };
  const open = (token: string | null, id: string, query = '') => {
    const req = api().get(`/api/portal/files/${id}${query}`).buffer(true).parse(binary);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };
  const errorOf = (res: request.Response) => {
    const { correlationId: _c, timestamp: _t, ...rest } = JSON.parse(res.body.toString('utf8')) as Record<string, unknown>;
    return rest;
  };
  const logs = (fileId: string) => rawPrisma().sensitiveAccessLog.findMany({ where: { subjectId: fileId }, orderBy: { createdAt: 'asc' } });

  it('CP-4533 — el inquilino lista solo sus documentos compartidos con el inquilino: sin nombre, dirección ni clave', async () => {
    const s = await scenario('cp4533');
    const shared = await upload(s.t, s.a.id, ['Inquilino'], 'DniFrente');
    const sharedImage = await upload(s.t, s.a.id, ['Inquilino'], 'Garantia', false);
    await upload(s.t, s.a.id, [], 'DniDorso');
    await upload(s.t, s.a.id, ['Propietario'], 'Pasaporte');
    await upload(s.t, s.a2.id, ['Inquilino'], 'DniFrente');
    await upload(s.t, s.b.id, ['Inquilino'], 'DniFrente');
    await upload(s.foreignStaffToken, s.fi.id, ['Inquilino'], 'DniFrente');

    const res = await list(s.tokenA).expect(200);
    expect(res.body.map((d: { id: string }) => d.id).sort((x: string, y: string) => x.localeCompare(y))).toEqual([shared.fileId, sharedImage.fileId].sort((x, y) => x.localeCompare(y)));
    const pdf = res.body.find((d: { id: string }) => d.id === shared.fileId);
    expect(pdf).toMatchObject({ kind: 'DniFrente', mimeType: 'application/pdf', sizeBytes: expect.any(Number), uploadedAt: expect.any(String) });
    expect(Object.keys(pdf).sort((x, y) => x.localeCompare(y))).toEqual(['id', 'kind', 'mimeType', 'sizeBytes', 'uploadedAt']);
    expect(JSON.stringify(res.body)).not.toMatch(/objectKey|dekWrapped|nameEnc|Mi DNI|url/);
    // Cada parte ve solo lo suyo.
    expect((await list(s.tokenA2).expect(200)).body).toHaveLength(1);
    expect((await list(s.tokenB).expect(200)).body).toHaveLength(1);
    expect((await list(s.tokenF).expect(200)).body).toHaveLength(1);
  });

  it('CP-4534 — descarga de lo propio: el PDF sale como adjunto, descifrado, sin caché; el registro deja un Download del portal con la persona', async () => {
    const s = await scenario('cp4534');
    const doc = await upload(s.t, s.a.id, ['Inquilino'], 'ComprobanteIngresos');
    const res = await open(s.tokenA, doc.fileId).expect(200);
    expect(res.body.equals(PDF)).toBe(true);
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="Mi DNI\.pdf"/);
    // Pedir verlo en pantalla no abre el PDF en el navegador: sigue siendo un adjunto.
    const inline = await open(s.tokenA, doc.fileId, '?disposition=inline').expect(200);
    expect(inline.headers['content-disposition']).toMatch(/^attachment/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(inline.headers['x-content-type-options']).toBe('nosniff');
    expect(inline.headers['content-security-policy']).toContain('sandbox');
    const rows = (await logs(doc.fileId)).filter((l) => l.actorType === 'Portal');
    expect(rows.map((l) => [l.actorId, l.action, l.outcome, l.resource])).toEqual([
      [s.a.id, 'Download', 'Granted', 'file'],
      [s.a.id, 'Download', 'Granted', 'file'],
    ]);
  });

  it('CP-4535 — matriz de aislamiento: lo sin compartir, lo del co-inquilino, lo de otro inquilino, lo de otra inmobiliaria y un id inexistente dan el mismo 404, y cada rechazo queda en el registro', async () => {
    const s = await scenario('cp4535');
    const own = await upload(s.t, s.a.id, ['Inquilino']);
    const unshared = await upload(s.t, s.a.id, []);
    const ownerOnly = await upload(s.t, s.a.id, ['Propietario']);
    const coTenant = await upload(s.t, s.a2.id, ['Inquilino']);
    const other = await upload(s.t, s.b.id, ['Inquilino']);
    const foreign = await upload(s.foreignStaffToken, s.fi.id, ['Inquilino']);
    const ownerDoc = await upload(s.t, s.owner.id, ['Inquilino', 'Propietario']);

    await open(s.tokenA, own.fileId).expect(200);
    const missing = errorOf(await open(s.tokenA, MISSING).expect(404));
    for (const doc of [unshared, ownerOnly, coTenant, other, foreign, ownerDoc]) {
      expect(errorOf(await open(s.tokenA, doc.fileId).expect(404))).toEqual(missing);
    }
    // El co-inquilino ve el suyo y no el de A; la otra inmobiliaria no ve nada de A.
    await open(s.tokenA2, coTenant.fileId).expect(200);
    await open(s.tokenA2, own.fileId).expect(404);
    await open(s.tokenF, own.fileId).expect(404);
    await open(s.tokenF, foreign.fileId).expect(200);
    await open(s.tokenB, own.fileId).expect(404);

    const reason = async (fileId: string) => (await logs(fileId)).filter((l) => l.actorType === 'Portal' && l.actorId === s.a.id).map((l) => [l.outcome, l.reason]);
    expect(await reason(unshared.fileId)).toEqual([['Denied', 'NOT_SHARED']]);
    expect(await reason(ownerOnly.fileId)).toEqual([['Denied', 'NOT_SHARED']]);
    expect(await reason(coTenant.fileId)).toEqual([['Denied', 'NOT_OWNER']]);
    expect(await reason(other.fileId)).toEqual([['Denied', 'NOT_OWNER']]);
    expect(await reason(own.fileId)).toEqual([['Granted', null]]);
    // El de otra inmobiliaria ni existe para A: se registra como un id que no existe.
    expect(await reason(foreign.fileId)).toEqual([['Denied', 'NOT_FOUND']]);
  });

  it('CP-4536 — dejar de compartir, eliminar el documento o eliminar la persona lo saca de la lista y la descarga responde 404', async () => {
    const s = await scenario('cp4536');
    const toUnshare = await upload(s.t, s.a.id, ['Inquilino']);
    const toDelete = await upload(s.t, s.a.id, ['Inquilino']);
    await open(s.tokenA, toUnshare.fileId).expect(200);

    await api().patch(`/api/persons/${s.a.id}/documents/${toUnshare.id}`).set('Authorization', `Bearer ${s.t}`).send({ sharedWith: [] }).expect(200);
    await open(s.tokenA, toUnshare.fileId).expect(404);
    await api().delete(`/api/persons/${s.a.id}/documents/${toDelete.id}`).set('Authorization', `Bearer ${s.t}`).expect(200);
    await open(s.tokenA, toDelete.fileId).expect(404);
    expect((await list(s.tokenA).expect(200)).body).toEqual([]);

    // Compartir de nuevo lo vuelve a mostrar.
    await api().patch(`/api/persons/${s.a.id}/documents/${toUnshare.id}`).set('Authorization', `Bearer ${s.t}`).send({ sharedWith: ['Inquilino'] }).expect(200);
    expect((await list(s.tokenA).expect(200)).body).toHaveLength(1);

    // La persona eliminada deja de ver y de abrir, con o sin sesión viva.
    await rawPrisma().person.update({ where: { id: s.a.id }, data: { deletedAt: new Date(), isActive: false } });
    expect([200]).not.toContain((await list(s.tokenA)).status);
    expect([200]).not.toContain((await open(s.tokenA, toUnshare.fileId)).status);
    const stillThere = await rawPrisma().storedFile.findUniqueOrThrow({ where: { id: toUnshare.fileId } });
    expect(stillThere.sharedWith).toEqual(['Inquilino']);
  });

  it('CP-4537 — sin sesión, 401; con la credencial desactivada no entra; sin contrato vigente la lista da 403 PORTAL_ACCESS_DENIED y el archivo, 404', async () => {
    const s = await scenario('cp4537');
    const doc = await upload(s.t, s.a.id, ['Inquilino']);
    await list(null).expect(401);
    await open(null, doc.fileId).expect(401);

    // Se le quita el portal de inquilino: el contrato vuelve a borrador.
    const db = rawPrisma();
    await db.contract.update({ where: { id: s.contractA.id }, data: { status: 'Borrador' } });
    const denied = await list(s.tokenA).expect(403);
    expect(denied.body.error).toBe('PORTAL_ACCESS_DENIED');
    await open(s.tokenA, doc.fileId).expect(404);
    await db.contract.update({ where: { id: s.contractA.id }, data: { status: 'Activo' } });
    await open(s.tokenA, doc.fileId).expect(200);

    await db.portalCredential.update({ where: { personId: s.a.id }, data: { isActive: false } });
    expect([200]).not.toContain((await list(s.tokenA)).status);
    expect([200]).not.toContain((await open(s.tokenA, doc.fileId)).status);
  });

  it('CP-4538 — el propietario (titular) ve y abre lo suyo compartido con Propietario y no lo compartido solo con el Inquilino; un documento de un inquilino sigue sin ser suyo', async () => {
    const s = await scenario('cp4538');
    const forOwner = await upload(s.t, s.owner.id, ['Propietario'], 'ConstanciaCuil');
    const forTenantOnly = await upload(s.t, s.owner.id, ['Inquilino'], 'Otro');
    const tenantDoc = await upload(s.t, s.a.id, ['Inquilino', 'Propietario']);

    const res = await list(s.tokenOwner).expect(200);
    expect(res.body.map((d: { id: string }) => d.id)).toEqual([forOwner.fileId]);
    await open(s.tokenOwner, forOwner.fileId).expect(200);
    await open(s.tokenOwner, forTenantOnly.fileId).expect(404);
    await open(s.tokenOwner, tenantDoc.fileId).expect(404);
    // El inquilino no abre lo del propietario aunque esté compartido con el inquilino.
    await open(s.tokenA, forTenantOnly.fileId).expect(404);
    await open(s.tokenA, forOwner.fileId).expect(404);
  });
});
