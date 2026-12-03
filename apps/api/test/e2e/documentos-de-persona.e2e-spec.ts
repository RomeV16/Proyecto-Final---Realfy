import { createHash } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import sharp from 'sharp';
import request from 'supertest';
import { DEFAULT_READ_POLICY, UserRole } from '@realfy/shared';
import { AppModule } from '../../src/app.module';
import { S3Service } from '../../src/common/media/s3.service';
import { OBJECT_STORAGE } from '../../src/common/storage/object-storage';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { FileService } from '../../src/common/files/file.service';
import { plainPdf } from '../../src/common/files/pdf-samples.testing';
import { FakeObjectStorage } from '../helpers/fake-object-storage';
import { rawPrisma } from '../helpers/raw-prisma';
import { cleanDatabase, createUserDirect, loginUser, registerUser } from '../helpers/test-utils';

const PASSWORD = 'Password123!';
const PDF = plainPdf();
const HTML = Buffer.from('<html><script>alert(1)</script></html>');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(Buffer.from(c)));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

/**
 * Documentos de persona sobre el almacén de archivos cifrados (ADR-0024, S3): subida con tipo, compartido, descarga
 * autenticada por rol y política, eliminación lógica de la persona, fusión que vuelve a envolver la clave y filas
 * anteriores al almacén (modo de transición). El almacenamiento es uno en memoria.
 */
describe('Documentos de persona cifrados (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const storage = new FakeObjectStorage();
  const tokens = {} as Record<string, string>;
  let tenantA = '';
  let tokenB = '';
  let jpeg: Buffer;

  const api = () => request(app.getHttpServer());
  const auth = (role: string) => ({ Authorization: `Bearer ${tokens[role]}` });

  const newPerson = async (name = 'Titular') =>
    (await rawPrisma().person.create({ data: { tenantId: tenantA, firstName: name, lastName: 'Del Documento' } })).id;

  const upload = (role: string, personId: string, fields: Record<string, string> = { kind: 'DniFrente' }, content: Buffer = jpeg, name = 'DNI de Titular.jpg') => {
    const req = api().post(`/api/persons/${personId}/documents`).set(auth(role));
    for (const [key, value] of Object.entries(fields)) req.field(key, value);
    return req.attach('file', content, { filename: name, contentType: 'image/jpeg' });
  };
  const download = (role: string, fileId: string) =>
    api().get(`/api/files/${fileId}`).set(auth(role)).buffer(true).parse(binary);
  const detail = async (role: string, personId: string) =>
    (await api().get(`/api/persons/${personId}`).set(auth(role)).expect(200)).body;
  const logs = (fileId: string) =>
    rawPrisma().sensitiveAccessLog.findMany({ where: { subjectId: fileId }, orderBy: { createdAt: 'asc' } });
  const setPolicy = (roles: UserRole[]) =>
    api()
      .put('/api/tenants/me/read-policy')
      .set(auth(UserRole.Admin))
      .send({ ...DEFAULT_READ_POLICY, 'persons.files': roles })
      .expect(200);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OBJECT_STORAGE)
      .useValue(storage)
      .compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api');
    await app.init();
    prisma = moduleRef.get(PrismaService);
    await cleanDatabase(prisma);

    const admin = await registerUser(app, { email: 'admin@docs-persona.test', password: PASSWORD, firstName: 'Ada', lastName: 'Docs' });
    tenantA = admin.user.tenantId;
    tokens[UserRole.Admin] = admin.accessToken;
    for (const role of Object.values(UserRole).filter((r) => r !== UserRole.Admin)) {
      const email = `${role.toLowerCase()}@docs-persona.test`;
      await createUserDirect(prisma, tenantA, { email, password: PASSWORD, role });
      tokens[role] = (await loginUser(app, email, PASSWORD)).accessToken;
    }
    // Varios roles (ADR-0025): vale la unión de lo que cada uno puede.
    for (const [key, roles] of [
      ['ventas+gerente', [UserRole.Ventas, UserRole.Gerente]],
      ['ventas+lectura', [UserRole.Ventas, UserRole.Lectura]],
    ] as const) {
      const email = `${key.replace('+', '-')}@docs-persona.test`;
      await createUserDirect(prisma, tenantA, { email, password: PASSWORD, roles: [...roles] });
      tokens[key] = (await loginUser(app, email, PASSWORD)).accessToken;
    }
    const other = await registerUser(app, { email: 'admin@otra-docs-persona.test', password: PASSWORD, firstName: 'Otra', lastName: 'Inmobiliaria' });
    tokenB = other.accessToken;
    jpeg = await sharp({ create: { width: 900, height: 600, channels: 3, background: { r: 30, g: 120, b: 200 } } }).jpeg().toBuffer();
  }, 120000);

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    delete process.env.FILES_PDF_UPLOADS;
    await setPolicy(DEFAULT_READ_POLICY['persons.files']);
  });

  describe('subida', () => {
    it('CP-4330 — una imagen se guarda cifrada y sin miniatura, con tipo, sin dirección ni nombre en la respuesta, y el objeto del almacén no es la imagen', async () => {
      const personId = await newPerson();
      const res = await upload(UserRole.Admin, personId, { kind: 'DniFrente' }).expect(201);
      expect(res.body).toMatchObject({ personId, kind: 'DniFrente', mimeType: 'image/jpeg', fileName: null, url: null, sharedWith: [], canOpen: true });
      expect(res.body.fileId).toMatch(UUID);
      const rows = await rawPrisma().storedFile.findMany({ where: { ownerId: personId } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ purpose: 'PersonDocument', dataClass: 'Sensible', variant: 'Original', ownerType: 'Person', parentId: null });
      expect(rows[0].objectKey).toBe(`v1/${tenantA}/${rows[0].id}`);
      const object = await storage.get('private', rows[0].objectKey);
      expect(object.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))).toBe(false);
      expect(object.includes(Buffer.from('JFIF'))).toBe(false);
      expect(JSON.stringify(res.body)).not.toMatch(/objectKey|dekWrapped|nameEnc|storage|DNI de Titular/);
      const doc = await rawPrisma().personDocument.findUniqueOrThrow({ where: { id: res.body.id } });
      expect(doc).toMatchObject({ fileId: rows[0].id, url: null, fileName: '', kind: 'DniFrente' });
    });

    it('CP-4331 — el tipo es obligatorio y debe ser uno de la lista: 400 y no se guarda nada', async () => {
      const personId = await newPerson();
      const before = await rawPrisma().storedFile.count({ where: { ownerId: personId } });
      for (const fields of [{}, { kind: 'Dni' }, { kind: '' }, { kind: 'DniFrente', sharedWith: 'Vecino' }] as Array<Record<string, string>>) {
        const res = await upload(UserRole.Admin, personId, fields).expect(400);
        expect(res.body.error).toBe('VALIDATION_ERROR');
      }
      expect(await rawPrisma().storedFile.count({ where: { ownerId: personId } })).toBe(before);
      expect(await rawPrisma().personDocument.count({ where: { personId } })).toBe(0);
    });

    it('CP-4332 — manda el contenido: HTML o SVG declarados como imagen dan 400 y no se guarda nada; el nombre malicioso no entra en ninguna clave', async () => {
      const personId = await newPerson();
      for (const content of [HTML, SVG]) {
        const res = await upload(UserRole.Admin, personId, { kind: 'Otro' }, content, 'dni.jpg').expect(400);
        expect(res.body.error).toBe('FILE_TYPE_NOT_ALLOWED');
      }
      await upload(UserRole.Admin, personId, { kind: 'Otro' }, jpeg, 'a./properties/x/../../y.pdf').expect(201);
      const keys = (await rawPrisma().storedFile.findMany({ where: { ownerId: personId } })).map((f) => f.objectKey);
      expect(keys).toHaveLength(1);
      for (const key of keys) expect(key).toMatch(new RegExp(`^v1/${tenantA}/[0-9a-f-]{36}$`));
      expect(await rawPrisma().personDocument.count({ where: { personId } })).toBe(1);
    });

    it('CP-4333 — un PDF se guarda cifrado por defecto y se sirve solo como adjunto (nosniff, sandbox); con FILES_PDF_UPLOADS=off se rechaza', async () => {
      const personId = await newPerson();
      process.env.FILES_PDF_UPLOADS = 'off';
      const refused = await upload(UserRole.Admin, personId, { kind: 'ContratoFirmado' }, PDF, 'contrato.pdf').expect(400);
      expect(refused.body.error).toBe('PDF_UPLOADS_DISABLED');
      expect(await rawPrisma().storedFile.count({ where: { ownerId: personId } })).toBe(0);
      delete process.env.FILES_PDF_UPLOADS;
      const ok = await upload(UserRole.Admin, personId, { kind: 'ContratoFirmado' }, PDF, 'contrato.pdf').expect(201);
      expect(ok.body).toMatchObject({ kind: 'ContratoFirmado', mimeType: 'application/pdf' });
      const downloaded = await download(UserRole.Admin, ok.body.fileId).expect(200);
      expect(downloaded.body.equals(PDF)).toBe(true);
      expect(downloaded.headers['content-disposition']).toContain('attachment');
      expect(downloaded.headers['content-disposition']).toContain('contrato.pdf');
      expect(downloaded.headers['x-content-type-options']).toBe('nosniff');
      expect(downloaded.headers['content-security-policy']).toContain('sandbox');
      const inline = await api().get(`/api/files/${ok.body.fileId}?disposition=inline`).set(auth(UserRole.Admin)).expect(200);
      expect(inline.headers['content-disposition']).toContain('attachment');
    });

    it('CP-4334 — subir deja una fila Upload en el registro de accesos y el documento aparece en la ficha con su tipo, tamaño y fecha', async () => {
      const personId = await newPerson();
      const { body } = await upload(UserRole.Gerente, personId, { kind: 'ComprobanteIngresos' }).expect(201);
      const rows = await logs(body.fileId);
      expect(rows.map((l) => [l.action, l.outcome, l.actorRole])).toEqual([['Upload', 'Granted', 'Gerente']]);
      const ficha = await detail(UserRole.Admin, personId);
      expect(ficha.documents).toHaveLength(1);
      expect(ficha.documents[0]).toMatchObject({ id: body.id, kind: 'ComprobanteIngresos', mimeType: 'image/jpeg', fileName: null, url: null, canOpen: true });
      expect(typeof ficha.documents[0].sizeBytes).toBe('number');
      expect(typeof ficha.documents[0].uploadedAt).toBe('string');
    });

    it('CP-4335 — Lectura y Liquidaciones no suben (403); una persona de otra inmobiliaria da 404 y no se guarda nada', async () => {
      const personId = await newPerson();
      await upload(UserRole.Lectura, personId).expect(403);
      await upload(UserRole.Liquidaciones, personId).expect(403);
      await request(app.getHttpServer())
        .post(`/api/persons/${personId}/documents`)
        .set({ Authorization: `Bearer ${tokenB}` })
        .field('kind', 'Otro')
        .attach('file', jpeg, { filename: 'x.jpg', contentType: 'image/jpeg' })
        .expect(404);
      expect(await rawPrisma().storedFile.count({ where: { ownerId: personId } })).toBe(0);
    });
  });

  describe('compartido y tipo: PATCH /persons/:id/documents/:docId', () => {
    it('CP-4336 — se sube compartido con el inquilino y el PATCH cambia el tipo y con quién se comparte, con una fila Share o Unshare por cambio', async () => {
      const personId = await newPerson();
      const created = (await upload(UserRole.Admin, personId, { kind: 'Otro', sharedWith: 'Inquilino' }).expect(201)).body;
      expect(created.sharedWith).toEqual(['Inquilino']);
      expect((await rawPrisma().storedFile.findUniqueOrThrow({ where: { id: created.fileId } })).sharedWith).toEqual(['Inquilino']);

      const res = await api()
        .patch(`/api/persons/${personId}/documents/${created.id}`)
        .set(auth(UserRole.Admin))
        .send({ kind: 'DniDorso', sharedWith: ['Propietario'] })
        .expect(200);
      expect(res.body).toMatchObject({ id: created.id, kind: 'DniDorso', sharedWith: ['Propietario'], fileName: null, url: null });
      // Subir compartido deja Upload y Share; el PATCH deja otra Share (agrega Propietario) y una Unshare (quita Inquilino).
      const actions = (await logs(created.fileId)).map((l) => l.action).sort((a, b) => a.localeCompare(b));
      expect(actions).toEqual(['Share', 'Share', 'Unshare', 'Upload']);

      await api().patch(`/api/persons/${personId}/documents/${created.id}`).set(auth(UserRole.Admin)).send({ sharedWith: [] }).expect(200);
      expect((await rawPrisma().storedFile.findUniqueOrThrow({ where: { id: created.fileId } })).sharedWith).toEqual([]);
      const ficha = await detail(UserRole.Admin, personId);
      expect(ficha.documents[0]).toMatchObject({ kind: 'DniDorso', sharedWith: [] });
    });

    it('CP-4337 — el PATCH rechaza un cuerpo vacío, un campo desconocido, un tipo inválido y una audiencia inválida con 400; el contenido no se reemplaza', async () => {
      const personId = await newPerson();
      const doc = (await upload(UserRole.Admin, personId).expect(201)).body;
      for (const body of [{}, { fileName: 'otro.pdf' }, { fileId: 'x' }, { kind: 'Dni' }, { sharedWith: ['Vecino'] }]) {
        const res = await api().patch(`/api/persons/${personId}/documents/${doc.id}`).set(auth(UserRole.Admin)).send(body).expect(400);
        expect(res.body.error).toBe('VALIDATION_ERROR');
      }
    });

    it('CP-4338 — Ventas puede cambiar el tipo, pero no compartir ni subir ya compartido: 403 READ_FORBIDDEN sobre persons.files; Lectura no modifica', async () => {
      const personId = await newPerson();
      const doc = (await upload(UserRole.Ventas, personId).expect(201)).body;
      expect(doc.canOpen).toBe(false);
      await api().patch(`/api/persons/${personId}/documents/${doc.id}`).set(auth(UserRole.Ventas)).send({ kind: 'Garantia' }).expect(200);
      const denied = await api().patch(`/api/persons/${personId}/documents/${doc.id}`).set(auth(UserRole.Ventas)).send({ sharedWith: ['Inquilino'] }).expect(403);
      expect(denied.body).toMatchObject({ error: 'READ_FORBIDDEN', params: { resource: 'persons.files' } });
      const sharedUpload = await upload(UserRole.Ventas, personId, { kind: 'Otro', sharedWith: 'Inquilino' }).expect(403);
      expect(sharedUpload.body.error).toBe('READ_FORBIDDEN');
      expect(await rawPrisma().personDocument.count({ where: { personId } })).toBe(1);
      await api().patch(`/api/persons/${personId}/documents/${doc.id}`).set(auth(UserRole.Lectura)).send({ kind: 'Otro' }).expect(403);
      expect((await rawPrisma().personDocument.findUniqueOrThrow({ where: { id: doc.id } })).kind).toBe('Garantia');
    });

    it('CP-4339 — el documento de otra persona o de otra inmobiliaria da 404 DOCUMENT_NOT_FOUND o PERSON_NOT_FOUND y no cambia nada', async () => {
      const a = await newPerson('Ana');
      const b = await newPerson('Beto');
      const doc = (await upload(UserRole.Admin, a).expect(201)).body;
      const cross = await api().patch(`/api/persons/${b}/documents/${doc.id}`).set(auth(UserRole.Admin)).send({ kind: 'Pasaporte' }).expect(404);
      expect(cross.body.error).toBe('DOCUMENT_NOT_FOUND');
      await api().patch(`/api/persons/${a}/documents/${doc.id}`).set({ Authorization: `Bearer ${tokenB}` }).send({ kind: 'Pasaporte' }).expect(404);
      await api().delete(`/api/persons/${a}/documents/${doc.id}`).set({ Authorization: `Bearer ${tokenB}` }).expect(404);
      expect((await rawPrisma().personDocument.findUniqueOrThrow({ where: { id: doc.id } })).kind).toBe('DniFrente');
    });
  });

  describe('descarga autenticada', () => {
    it('CP-4340 — por defecto abren Admin y Gerente; Ventas, Liquidaciones y Lectura reciben 403; sin sesión, 401; otra inmobiliaria, 404', async () => {
      const personId = await newPerson();
      const doc = (await upload(UserRole.Admin, personId, { kind: 'DniFrente' }, jpeg, 'DNI Titular.jpg').expect(201)).body;
      for (const role of [UserRole.Admin, UserRole.Gerente]) {
        const res = await download(role, doc.fileId).expect(200);
        expect(res.headers['content-type']).toBe('image/jpeg');
        expect(res.headers['cache-control']).toMatch(/no-store/);
        expect(res.body.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))).toBe(true);
        expect(res.headers['content-disposition']).toContain('DNI Titular');
      }
      for (const role of [UserRole.Ventas, UserRole.Liquidaciones, UserRole.Lectura]) {
        const res = await download(role, doc.fileId).expect(403);
        expect(JSON.parse(res.body.toString()).error).toBe('READ_FORBIDDEN');
      }
      await api().get(`/api/files/${doc.fileId}`).expect(401);
      await api().get(`/api/files/${doc.fileId}`).set({ Authorization: `Bearer ${tokenB}` }).expect(404);
      const rows = (await logs(doc.fileId)).map((l) => [l.action, l.outcome, l.reason]);
      expect(rows).toContainEqual(['Download', 'Granted', null]);
      expect(rows).toContainEqual(['Download', 'Denied', 'POLICY']);
    });

    it('CP-4341 — con la política que suma a Ventas, Ventas abre; los que no están siguen sin abrir', async () => {
      const personId = await newPerson();
      const doc = (await upload(UserRole.Admin, personId).expect(201)).body;
      await download(UserRole.Ventas, doc.fileId).expect(403);
      await setPolicy([UserRole.Admin, UserRole.Gerente, UserRole.Ventas]);
      await download(UserRole.Ventas, doc.fileId).expect(200);
      await download(UserRole.Lectura, doc.fileId).expect(403);
      const ficha = await detail(UserRole.Ventas, personId);
      expect(ficha.documents[0].canOpen).toBe(true);
    });

    it('CP-4342 — con varios roles vale la unión: Ventas+Gerente abre; Ventas+Lectura no', async () => {
      const personId = await newPerson();
      const doc = (await upload(UserRole.Admin, personId).expect(201)).body;
      await download('ventas+gerente', doc.fileId).expect(200);
      expect((await detail('ventas+gerente', personId)).documents[0].canOpen).toBe(true);
      const denied = await download('ventas+lectura', doc.fileId).expect(403);
      expect(JSON.parse(denied.body.toString()).error).toBe('READ_FORBIDDEN');
      expect((await detail('ventas+lectura', personId)).documents[0].canOpen).toBe(false);
      await api().post(`/api/persons/${personId}/documents`).set(auth('ventas+lectura')).field('kind', 'Otro').attach('file', jpeg, { filename: 'a.jpg', contentType: 'image/jpeg' }).expect(201);
    });

    it('CP-4343 — la ficha no da acceso: quien no puede abrir ve tipo, fecha y tamaño, sin nombre ni dirección ni la clave; la ficha trae fileId pero el archivo sigue cerrado', async () => {
      const personId = await newPerson();
      await upload(UserRole.Admin, personId, { kind: 'Garantia' }, jpeg, 'Recibo de Titular.jpg').expect(201);
      const ficha = await detail(UserRole.Ventas, personId);
      const [doc] = ficha.documents;
      expect(doc).toMatchObject({ kind: 'Garantia', canOpen: false, fileName: null, url: null });
      expect(JSON.stringify(ficha)).not.toMatch(/objectKey|dekWrapped|nameEnc|Recibo de Titular|storage/);
      await download(UserRole.Ventas, doc.fileId).expect(403);
      const meta = await api().get(`/api/files/${doc.fileId}/meta`).set(auth(UserRole.Ventas)).expect(200);
      expect(meta.body).toMatchObject({ canOpen: false, originalName: null });
    });

    it('CP-4344 — un archivo guardado sin su fila de documento (o con la fila quitada) no se abre: 404 y fila NOT_OWNER', async () => {
      const personId = await newPerson();
      const doc = (await upload(UserRole.Admin, personId).expect(201)).body;
      await rawPrisma().personDocument.delete({ where: { id: doc.id } });
      const res = await download(UserRole.Admin, doc.fileId).expect(404);
      expect(JSON.parse(res.body.toString()).error).toBe('FILE_NOT_FOUND');
      expect((await logs(doc.fileId)).at(-1)).toMatchObject({ action: 'Download', outcome: 'Denied', reason: 'NOT_OWNER' });
    });

    it('CP-4345 — el documento de una persona no se abre desde otra: con la fila repuntada a otra persona, el archivo da 404', async () => {
      const a = await newPerson('Ana');
      const b = await newPerson('Beto');
      const doc = (await upload(UserRole.Admin, a).expect(201)).body;
      await rawPrisma().personDocument.update({ where: { id: doc.id }, data: { personId: b } });
      await download(UserRole.Admin, doc.fileId).expect(404);
    });
  });

  describe('eliminar', () => {
    it('CP-4346 — eliminar marca la fila y el archivo como eliminados, deja una fila Delete y la descarga da 404; el objeto queda hasta la purga', async () => {
      const personId = await newPerson();
      const doc = (await upload(UserRole.Admin, personId).expect(201)).body;
      await api().delete(`/api/persons/${personId}/documents/${doc.id}`).set(auth(UserRole.Gerente)).expect(200);
      const fila = await rawPrisma().personDocument.findUniqueOrThrow({ where: { id: doc.id } });
      expect(fila.deletedAt).toBeInstanceOf(Date);
      expect(fila.deletedById).toEqual(expect.any(String));
      const file = await rawPrisma().storedFile.findUniqueOrThrow({ where: { id: doc.fileId } });
      expect(file.deletedAt).not.toBeNull();
      expect((await logs(doc.fileId)).map((l) => l.action)).toEqual(['Upload', 'Delete']);
      await download(UserRole.Admin, doc.fileId).expect(404);
      expect(await storage.get('private', file.objectKey)).toBeDefined();
      expect((await detail(UserRole.Admin, personId)).documents).toEqual([]);
      await api().delete(`/api/persons/${personId}/documents/${doc.id}`).set(auth(UserRole.Admin)).expect(404);
    });

    it('CP-4346 — si marcar el archivo falla, la fila del documento vuelve y no queda nada a medias: la eliminación es una sola transacción', async () => {
      const personId = await newPerson();
      const doc = (await upload(UserRole.Admin, personId).expect(201)).body;
      const files = app.get(FileService);
      const remove = jest.spyOn(files, 'remove').mockRejectedValueOnce(new Error('base caída'));
      await api().delete(`/api/persons/${personId}/documents/${doc.id}`).set(auth(UserRole.Admin)).expect(500);
      remove.mockRestore();
      expect((await rawPrisma().personDocument.findUniqueOrThrow({ where: { id: doc.id } })).deletedAt).toBeNull();
      expect((await rawPrisma().storedFile.findUniqueOrThrow({ where: { id: doc.fileId } })).deletedAt).toBeNull();
      await api().delete(`/api/persons/${personId}/documents/${doc.id}`).set(auth(UserRole.Admin)).expect(200);
      expect((await logs(doc.fileId)).map((l) => l.action)).toContain('Delete');
    });
  });

  describe('eliminación lógica de documentos', () => {
    it('CP-4734 — un documento eliminado no se lista, no se comparte, no se edita ni se abre; la fila y el objeto quedan y la baja se audita', async () => {
      const personId = await newPerson();
      const doc = (await upload(UserRole.Admin, personId).expect(201)).body;
      const keep = (await upload(UserRole.Admin, personId, { kind: 'Otro' }).expect(201)).body;
      await api().delete(`/api/persons/${personId}/documents/${doc.id}`).set(auth(UserRole.Admin)).expect(200);
      expect((await detail(UserRole.Admin, personId)).documents.map((d: any) => d.id)).toEqual([keep.id]);
      await api().patch(`/api/persons/${personId}/documents/${doc.id}`).set(auth(UserRole.Admin)).send({ kind: 'Otro' }).expect(404);
      await download(UserRole.Admin, doc.fileId).expect(404);
      const fila = await rawPrisma().personDocument.findUniqueOrThrow({ where: { id: doc.id } });
      expect(fila).toMatchObject({ fileId: doc.fileId, personId });
      const file = await rawPrisma().storedFile.findUniqueOrThrow({ where: { id: doc.fileId } });
      expect(await storage.get('private', file.objectKey)).toBeDefined();
      expect(await rawPrisma().auditLog.count({ where: { action: 'DELETE', entity: 'PersonDocument', entityId: doc.id } })).toBe(1);
      await download(UserRole.Admin, keep.fileId).expect(200);
    });
  });

  describe('persona eliminada', () => {
    it('CP-4347 — con la persona eliminada la ficha sigue listando sus documentos pero sin abrirlos (canOpen falso) y la descarga da 404; al restaurar se abren de nuevo; no se sube ni se cambia nada', async () => {
      const personId = await newPerson();
      const doc = (await upload(UserRole.Admin, personId).expect(201)).body;
      await api().delete(`/api/persons/${personId}`).set(auth(UserRole.Admin)).expect(200);
      const ficha = await detail(UserRole.Admin, personId);
      expect(ficha.deletedAt).not.toBeNull();
      expect(ficha.documents).toHaveLength(1);
      expect(ficha.documents[0]).toMatchObject({ id: doc.id, canOpen: false, url: null });
      const gone = await download(UserRole.Admin, doc.fileId).expect(404);
      expect(JSON.parse(gone.body.toString()).error).toBe('FILE_NOT_FOUND');
      expect((await logs(doc.fileId)).at(-1)).toMatchObject({ outcome: 'Denied', reason: 'NOT_OWNER' });
      await upload(UserRole.Admin, personId).expect((res) => expect([404, 409]).toContain(res.status));
      await api().patch(`/api/persons/${personId}/documents/${doc.id}`).set(auth(UserRole.Admin)).send({ kind: 'Otro' }).expect((res) => expect([404, 409]).toContain(res.status));
      await api().delete(`/api/persons/${personId}/documents/${doc.id}`).set(auth(UserRole.Admin)).expect(409);
      expect(await rawPrisma().personDocument.count({ where: { personId } })).toBe(1);

      await api().post(`/api/persons/${personId}/restore`).set(auth(UserRole.Admin)).expect(200);
      await download(UserRole.Admin, doc.fileId).expect(200);
      expect((await detail(UserRole.Admin, personId)).documents[0].canOpen).toBe(true);
    });
  });

  describe('fusión de personas', () => {
    it('CP-4348 — al unir, los documentos pasan a la conservada con su clave vuelta a envolver: se abren con el mismo contenido, el sobre cambia, el dueño de la fila y del sobre coinciden y queda una fila Rewrap', async () => {
      const keep = await newPerson('Conservada');
      const dup = await newPerson('Repetida');
      const own = (await upload(UserRole.Admin, keep, { kind: 'DniFrente' }).expect(201)).body;
      const moved = (await upload(UserRole.Admin, dup, { kind: 'DniDorso', sharedWith: 'Inquilino' }, jpeg, 'dorso.jpg').expect(201)).body;
      const before = await rawPrisma().storedFile.findUniqueOrThrow({ where: { id: moved.fileId } });
      const original = (await download(UserRole.Admin, moved.fileId).expect(200)).body as Buffer;

      await api().post('/api/data-quality/persons/merge').set(auth(UserRole.Admin)).send({ keepId: keep, mergeIds: [dup] }).expect(201);

      const after = await rawPrisma().storedFile.findUniqueOrThrow({ where: { id: moved.fileId } });
      expect(after.ownerId).toBe(keep);
      expect(Buffer.from(after.dekWrapped).equals(Buffer.from(before.dekWrapped))).toBe(false);
      expect(after.sharedWith).toEqual(['Inquilino']);
      expect(after.storedSha256).toBe(before.storedSha256);
      expect((await rawPrisma().storedFile.findUniqueOrThrow({ where: { id: own.fileId } })).ownerId).toBe(keep);
      const ficha = await detail(UserRole.Admin, keep);
      expect(ficha.documents.map((d: { kind: string }) => d.kind).sort()).toEqual(['DniDorso', 'DniFrente']);
      const reopened = (await download(UserRole.Admin, moved.fileId).expect(200)).body as Buffer;
      expect(createHash('sha256').update(reopened).digest('hex')).toBe(createHash('sha256').update(original).digest('hex'));
      expect((await logs(moved.fileId)).map((l) => l.action)).toContain('Rewrap');
      // La persona unida quedó eliminada y ya no tiene documentos.
      expect(await rawPrisma().personDocument.count({ where: { personId: dup } })).toBe(0);
    });

    it('CP-4349 — el sobre queda atado al dueño: si alguien cambia a mano el dueño del archivo, la descarga falla cerrada con 500 FILE_INTEGRITY_ERROR y deja DECRYPT_FAILED', async () => {
      const a = await newPerson('Ana');
      const b = await newPerson('Beto');
      const doc = (await upload(UserRole.Admin, a).expect(201)).body;
      await rawPrisma().storedFile.update({ where: { id: doc.fileId }, data: { ownerId: b } });
      await rawPrisma().personDocument.update({ where: { id: doc.id }, data: { personId: b } });
      const res = await download(UserRole.Admin, doc.fileId).expect(500);
      expect(JSON.parse(res.body.toString()).error).toBe('FILE_INTEGRITY_ERROR');
      expect((await logs(doc.fileId)).at(-1)).toMatchObject({ outcome: 'Denied', reason: 'DECRYPT_FAILED' });
    });
  });

  describe('modo de transición: filas anteriores al almacén', () => {
    let s3Delete: jest.SpyInstance;
    beforeAll(() => {
      s3Delete = jest.spyOn(app.get(S3Service), 'delete').mockResolvedValue(undefined as never);
    });
    afterAll(() => s3Delete.mockRestore());

    const legacy = async (personId: string) =>
      rawPrisma().personDocument.create({
        data: {
          tenantId: tenantA,
          personId,
          fileName: 'dni-viejo.pdf',
          url: `http://storage.invalid/realfy-media/${tenantA}/persons/${personId}/viejo.pdf`,
          mimeType: 'application/pdf',
          sizeBytes: 2048,
        },
      });

    it('CP-4350 — una fila anterior sigue en la ficha con su nombre, en Otro y sin archivo; su url la ve quien puede abrir y no Ventas; no se comparte', async () => {
      const personId = await newPerson();
      const old = await legacy(personId);
      const admin = (await detail(UserRole.Admin, personId)).documents[0];
      expect(admin).toMatchObject({ id: old.id, kind: 'Otro', fileId: null, fileName: 'dni-viejo.pdf', canOpen: false, sharedWith: [] });
      expect(admin.url).toBe(old.url);
      const ventas = (await detail(UserRole.Ventas, personId)).documents[0];
      expect(ventas).toMatchObject({ id: old.id, fileName: null, url: null });
      const shared = await api().patch(`/api/persons/${personId}/documents/${old.id}`).set(auth(UserRole.Admin)).send({ sharedWith: ['Inquilino'] }).expect(409);
      expect(shared.body.error).toBe('DOCUMENT_NOT_SHAREABLE');
      await api().patch(`/api/persons/${personId}/documents/${old.id}`).set(auth(UserRole.Admin)).send({ kind: 'Garantia' }).expect(200);
      expect((await rawPrisma().personDocument.findUniqueOrThrow({ where: { id: old.id } })).kind).toBe('Garantia');
    });

    it('CP-4351 — eliminar una fila anterior la marca eliminada sin tocar su objeto en claro y convive con los nuevos', async () => {
      const personId = await newPerson();
      const old = await legacy(personId);
      const fresh = (await upload(UserRole.Admin, personId).expect(201)).body;
      expect((await detail(UserRole.Admin, personId)).documents).toHaveLength(2);
      s3Delete.mockClear();
      await api().delete(`/api/persons/${personId}/documents/${old.id}`).set(auth(UserRole.Admin)).expect(200);
      expect(s3Delete).not.toHaveBeenCalled();
      expect((await rawPrisma().personDocument.findUniqueOrThrow({ where: { id: old.id } })).deletedAt).toBeInstanceOf(Date);
      expect((await detail(UserRole.Admin, personId)).documents.map((d: any) => d.id)).toEqual([fresh.id]);
      await download(UserRole.Admin, fresh.fileId).expect(200);
    });
  });

  it('CP-4352 — la respuesta de la ficha y de la subida nunca trae la dirección del almacenamiento ni la clave, con ningún rol', async () => {
    const personId = await newPerson();
    const doc = (await upload(UserRole.Admin, personId).expect(201)).body;
    for (const role of Object.keys(tokens)) {
      const body = JSON.stringify(await detail(role, personId));
      expect([role, /objectKey|dekWrapped|nameEnc|storedSha256|legacyObjectKey|realfy-files|realfy-media|X-Amz/.test(body)]).toEqual([role, false]);
    }
    expect(JSON.stringify(doc)).not.toMatch(/objectKey|dekWrapped|nameEnc|X-Amz/);
  });
});
