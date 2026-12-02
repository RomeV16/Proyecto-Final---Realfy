import { createHash, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ClsService } from 'nestjs-cls';
import sharp from 'sharp';
import request from 'supertest';
import { DEFAULT_READ_POLICY, UserRole } from '@realfy/shared';
import { AppModule } from '../../src/app.module';
import { AccessLogService } from '../../src/common/files/access-log.service';
import { FileAccessService } from '../../src/common/files/file-access.service';
import { FileService, type StoreFileInput } from '../../src/common/files/file.service';
import { ReadPolicyService } from '../../src/common/read-policy/read-policy.service';
import { KEY_CHECK_STORE, type KeyCheckStore } from '../../src/common/file-crypto/key-check.store';
import { KEY_VERSIONS_IN_USE, KeyringService, type KeyVersionsInUse } from '../../src/common/file-crypto/keyring.service';
import { OBJECT_STORAGE } from '../../src/common/storage/object-storage';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { TenantContextService } from '../../src/common/tenant/tenant-context.service';
import {
  ACTIVE_CASES,
  OBJECT_STREAM_MODES,
  PDF_VARIANTS,
  classicPdf,
  objectStreamDocument,
  objectStreamPdf,
  plainPdf,
} from '../../src/common/files/pdf-samples.testing';
import { FakeObjectStorage } from '../helpers/fake-object-storage';
import { rawPrisma } from '../helpers/raw-prisma';
import { cleanDatabase, createUserDirect, loginUser, registerUser } from '../helpers/test-utils';

const PASSWORD = 'Password123!';
/** Un PDF de una página, sin nada activo: lo abre pdf.js (la revisión estructural lo exige). */
const PDF = plainPdf();
const MISSING_ID = '00000000-0000-4000-8000-000000000000';

const testKey = (label: string) => createHash('sha256').update(`realfy/test-key/${label}`).digest().toString('base64');

/** Respuesta binaria tal cual llegó. */
const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(Buffer.from(c)));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

/** El cuerpo de un error sin lo que cambia en cada pedido. */
const stable = (body: Record<string, unknown>) => {
  const { correlationId: _c, timestamp: _t, ...rest } = body;
  return rest;
};

/**
 * Almacén de archivos cifrados y descarga autenticada (ADR-0024), de punta a punta con la base real y un
 * almacenamiento en memoria en lugar del bucket. Los archivos se guardan con el servicio (en S2 ningún flujo del
 * usuario sube todavía al almacén) y se leen por HTTP como lo hará la web.
 */
describe('Almacén de archivos y GET /files/:id (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const storage = new FakeObjectStorage();
  const tokens = {} as Record<UserRole, string>;
  const userIds = {} as Record<UserRole, string>;
  let tenantA = '';
  let tenantB = '';
  let tokenB = '';
  let personA = '';
  let personB = '';
  let jpeg: Buffer;

  const asTenant = <T>(tenantId: string, userId: string | null, fn: () => Promise<T>) =>
    app.get(ClsService).run(async () => {
      app.get(TenantContextService).setTenantId(tenantId);
      if (userId) {
        app.get(TenantContextService).setUserId(userId);
        app.get(TenantContextService).setUserRoles([UserRole.Admin]);
      }
      return fn();
    });
  const store = async (input: StoreFileInput, tenantId = tenantA) => {
    const ids = await asTenant(tenantId, userIds[UserRole.Admin] ?? null, () => app.get(FileService).store(input));
    // Un documento de persona se abre solo con su fila de negocio (la que crea `POST /persons/:id/documents`).
    if (input.purpose === 'PersonDocument') {
      await rawPrisma().personDocument.create({
        data: { tenantId, personId: input.ownerId, fileId: ids.id, fileName: '', mimeType: 'application/octet-stream' },
      });
    }
    return ids;
  };

  const download = (token: string | undefined, id: string, query = '') => {
    const req = request(app.getHttpServer()).get(`/api/files/${id}${query}`).buffer(true).parse(binary);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };
  const meta = (token: string, id: string) =>
    request(app.getHttpServer()).get(`/api/files/${id}/meta`).set('Authorization', `Bearer ${token}`);
  const json = (res: request.Response) => JSON.parse(res.body.toString('utf8')) as Record<string, unknown>;
  const logsOf = (tenantId: string, subjectId: string | null) =>
    rawPrisma().sensitiveAccessLog.findMany({ where: { tenantId, subjectId }, orderBy: { createdAt: 'asc' } });
  const setPolicy = (filesRoles: UserRole[]) =>
    request(app.getHttpServer())
      .put('/api/tenants/me/read-policy')
      .set('Authorization', `Bearer ${tokens[UserRole.Admin]}`)
      .send({ ...DEFAULT_READ_POLICY, 'persons.files': filesRoles })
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

    const admin = await registerUser(app, { email: 'admin@archivos.test', password: PASSWORD, firstName: 'Ada', lastName: 'Archivos' });
    tenantA = admin.user.tenantId;
    tokens[UserRole.Admin] = admin.accessToken;
    userIds[UserRole.Admin] = admin.user.id;
    for (const role of Object.values(UserRole).filter((r) => r !== UserRole.Admin)) {
      const email = `${role.toLowerCase()}@archivos.test`;
      const user = await createUserDirect(prisma, tenantA, { email, password: PASSWORD, role });
      userIds[role] = user.id;
      tokens[role] = (await loginUser(app, email, PASSWORD)).accessToken;
    }
    const other = await registerUser(app, { email: 'admin@otra-archivos.test', password: PASSWORD, firstName: 'Otra', lastName: 'Inmobiliaria' });
    tenantB = other.user.tenantId;
    tokenB = other.accessToken;

    personA = (await rawPrisma().person.create({ data: { tenantId: tenantA, firstName: 'Titular', lastName: 'Del Documento' } })).id;
    personB = (await rawPrisma().person.create({ data: { tenantId: tenantB, firstName: 'Otra', lastName: 'Persona' } })).id;
    jpeg = await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 200, g: 120, b: 40 } } })
      .jpeg()
      .toBuffer();
  }, 120000);

  afterAll(async () => {
    // El registro de accesos es de solo inserción: sus filas quedan (no tienen relación con la inmobiliaria).
    await cleanDatabase(prisma);
    await app.close();
  });

  describe('guardar', () => {
    it('CP-3363 — un documento de persona se guarda cifrado: clave opaca, tipo detectado, hash del objeto cifrado, clase por propósito, nombre cifrado y sin miniatura', async () => {
      const { id, thumbnailId } = await store({ purpose: 'PersonDocument', ownerId: personA, content: PDF, originalName: 'DNI de Titular.pdf' });
      expect(thumbnailId).toBeNull();
      const row = await rawPrisma().storedFile.findUniqueOrThrow({ where: { id } });
      expect(row).toMatchObject({
        tenantId: tenantA,
        ownerType: 'Person',
        ownerId: personA,
        purpose: 'PersonDocument',
        dataClass: 'Sensible',
        variant: 'Original',
        status: 'Listo',
        objectKey: `v1/${tenantA}/${id}`,
        mimeType: 'application/pdf',
        sizeBytes: PDF.length,
        uploadedById: userIds[UserRole.Admin],
        parentId: null,
      });
      const object = storage.raw('private', row.objectKey)!;
      expect(object.subarray(0, 4).toString('latin1')).toBe('RFYF');
      expect(object.includes(PDF.subarray(0, 12))).toBe(false);
      expect(row.storedBytes).toBe(object.length);
      expect(row.storedSha256).toBe(createHash('sha256').update(object).digest('hex'));
      expect(Buffer.from(row.nameEnc!).toString('latin1')).not.toContain('Titular');
      expect(Buffer.from(row.dekWrapped).length).toBe(67);
      // Ninguna miniatura de un documento de clase A.
      expect(await rawPrisma().storedFile.count({ where: { parentId: id } })).toBe(0);
      const [upload] = await logsOf(tenantA, id);
      expect(upload).toMatchObject({ resource: 'file', action: 'Upload', outcome: 'Granted', actorType: 'Staff', actorId: userIds[UserRole.Admin] });
    });

    it('CP-3363 — una foto de reclamo (clase B) se recodifica a JPEG y guarda su miniatura como fila propia', async () => {
      const property = await rawPrisma().property.create({ data: { tenantId: tenantA, title: 'Depto del reclamo', type: 'Departamento' } as never });
      const ticket = await rawPrisma().ticket.create({ data: { tenantId: tenantA, propertyId: property.id, title: 'Pérdida' } as never });
      const png = await sharp({ create: { width: 900, height: 600, channels: 3, background: { r: 1, g: 2, b: 3 } } }).png().toBuffer();
      const { id, thumbnailId } = await store({ purpose: 'TicketPhoto', ownerId: ticket.id, content: png, originalName: 'foto.png' });
      const [original, thumb] = await Promise.all([
        rawPrisma().storedFile.findUniqueOrThrow({ where: { id } }),
        rawPrisma().storedFile.findUniqueOrThrow({ where: { id: thumbnailId! } }),
      ]);
      expect(original).toMatchObject({ dataClass: 'Interno', mimeType: 'image/jpeg', width: 900, height: 600, variant: 'Original' });
      expect(thumb).toMatchObject({ dataClass: 'Interno', mimeType: 'image/jpeg', variant: 'Miniatura', parentId: id, width: 400, nameEnc: null });
      expect(thumb.objectKey).toBe(`v1/${tenantA}/${thumbnailId}`);
    });

    it('CP-3364 — se rechaza por contenido: HTML, SVG, PDF con JavaScript, vacío, propósito que no admite el tipo y archivo demasiado grande; nada queda guardado', async () => {
      const before = { rows: await rawPrisma().storedFile.count(), objects: storage.objects.size };
      const attempt = async (input: Partial<StoreFileInput>) => {
        try {
          await store({ purpose: 'PersonDocument', ownerId: personA, content: PDF, ...input } as StoreFileInput);
          return 'guardado';
        } catch (err) {
          return ((err as { getResponse?: () => { error?: string } }).getResponse?.()?.error ?? (err as Error).name) as string;
        }
      };
      expect(await attempt({ content: Buffer.from('<html><script>alert(1)</script></html>'), originalName: 'dni.pdf' })).toBe('FILE_TYPE_NOT_ALLOWED');
      expect(await attempt({ content: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') })).toBe('FILE_TYPE_NOT_ALLOWED');
      expect(await attempt({ content: Buffer.from('%PDF-1.4\n1 0 obj << /OpenAction << /S /JavaScript /JS (x) >> >> endobj', 'latin1') })).toBe(
        'PDF_ACTIVE_CONTENT',
      );
      expect(await attempt({ content: Buffer.alloc(0) })).toBe('EMPTY_FILE');
      expect(await attempt({ purpose: 'BillPdf', content: jpeg })).toBe('FILE_TYPE_NOT_ALLOWED');
      // El Libro IVA solo admite su planilla: un PDF no entra.
      expect(await attempt({ purpose: 'LibroIva', content: PDF })).toBe('FILE_TYPE_NOT_ALLOWED');
      const big = Buffer.concat([PDF, Buffer.alloc(15 * 1024 * 1024)]);
      expect(await attempt({ content: big })).toBe('FILE_TOO_LARGE');
      expect(await attempt({ ownerId: personB })).toBe('FILE_OWNER_NOT_FOUND');
      expect({ rows: await rawPrisma().storedFile.count(), objects: storage.objects.size }).toEqual(before);
    });

    it('CP-3386 — el almacén pasa cada PDF por las dos capas: las evasiones del revisor, una cadena de filtros que solo ve pdf.js y un PDF que pdf.js no abre se rechazan sin guardar nada', async () => {
      const before = { rows: await rawPrisma().storedFile.count(), objects: storage.objects.size };
      const attempt = async (content: Buffer) => {
        try {
          await store({ purpose: 'PersonDocument', ownerId: personA, content });
          return 'guardado';
        } catch (err) {
          const body = (err as { getResponse?: () => { error?: string; cause?: string } }).getResponse?.();
          return `${body?.error}/${body?.cause}`;
        }
      };
      for (const variant of PDF_VARIANTS) expect([variant, await attempt(objectStreamPdf(variant))]).toEqual([variant, 'PDF_ACTIVE_CONTENT/actions']);
      expect(await attempt(objectStreamPdf('hexflate'))).toBe('PDF_ACTIVE_CONTENT/actions');
      expect(await attempt(Buffer.from('%PDF-1.4\nesto no es un documento\n', 'latin1'))).toBe('PDF_UNVERIFIABLE/unverifiable');
      expect(await attempt(objectStreamPdf('hexflate', { active: false }))).toBe('guardado');
      expect({ rows: await rawPrisma().storedFile.count(), objects: storage.objects.size }).toEqual({
        rows: before.rows + 1,
        objects: before.objects + 1,
      });
    });

    it('CP-3417 — segunda pasada del revisor por el almacén real: cada acción con cada forma de guardar el flujo de objetos, el adjunto válido y el tope de 10 MB de un documento de persona; nada queda guardado', async () => {
      const before = { rows: await rawPrisma().storedFile.count(), objects: storage.objects.size };
      const attempt = async (content: Buffer) => {
        try {
          await store({ purpose: 'PersonDocument', ownerId: personA, content });
          return 'guardado';
        } catch (err) {
          const body = (err as { getResponse?: () => { error?: string; cause?: string } }).getResponse?.();
          return body?.cause ?? body?.error ?? (err as Error).name;
        }
      };
      // La causa exacta la fija pdf-structure.spec.ts; acá, que el almacén rechace con una causa de PDF (la barrera
      // barata puede decir «acciones» antes que la estructura cuando el nombre está en claro).
      const wrong: string[] = [];
      for (const [name, { objs, expected }] of Object.entries(ACTIVE_CASES)) {
        for (const mode of OBJECT_STREAM_MODES) {
          const got = await attempt(objectStreamDocument(objs, mode));
          if (got !== expected && !(mode === 'plain' && got === 'actions')) wrong.push(`${name}/${mode}: ${got}`);
        }
      }
      expect(wrong).toEqual([]);
      const embedded = classicPdf([
        '<< /Type /Catalog /Pages 2 0 R /Names << /EmbeddedFiles << /Names [(a.exe) 4 0 R] >> >> >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>',
        '<< /Type /Filespec /F (a.exe) /EF << /F 5 0 R >> >>',
        '<< /Length 11 >>\nstream\nMZ-fake-exe\nendstream',
      ]);
      expect(await attempt(embedded)).toBe('attachments');
      const elevenMb = Buffer.concat([PDF, Buffer.alloc(11 * 1024 * 1024, 0x20)]);
      expect(await attempt(elevenMb)).toBe('FILE_TOO_LARGE');
      expect({ rows: await rawPrisma().storedFile.count(), objects: storage.objects.size }).toEqual(before);
    }, 120000);
  });

  describe('GET /files/:id', () => {
    let docId = '';
    beforeAll(async () => {
      docId = (await store({ purpose: 'PersonDocument', ownerId: personA, content: jpeg, originalName: 'DNI frente.pdf' })).id;
    });

    it('CP-3365 — Admin y Gerente abren el documento: el contenido, el tipo detectado y las cabeceras de seguridad; una fila Granted por apertura', async () => {
      for (const role of [UserRole.Admin, UserRole.Gerente]) {
        const res = await download(tokens[role], docId).expect(200);
        expect((await sharp(res.body as Buffer).metadata()).format).toBe('jpeg');
        expect(res.headers).toMatchObject({
          'content-type': 'image/jpeg',
          'x-content-type-options': 'nosniff',
          'cache-control': 'no-store',
          'cross-origin-resource-policy': 'same-site',
          'referrer-policy': 'no-referrer',
          'accept-ranges': 'none',
        });
        expect(res.headers['content-security-policy']).toBe("default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
        // El nombre declarado decía .pdf; el contenido es una imagen: la extensión es la del tipo detectado.
        expect(res.headers['content-disposition']).toBe(`attachment; filename="DNI frente.jpg"; filename*=UTF-8''DNI%20frente.jpg`);
      }
      const inline = await download(tokens[UserRole.Admin], docId, '?disposition=inline').expect(200);
      expect(inline.headers['content-disposition']).toMatch(/^inline; /);
      const granted = (await logsOf(tenantA, docId)).filter((l) => l.outcome === 'Granted' && l.action !== 'Upload');
      expect(granted.map((l) => [l.actorRole, l.action])).toEqual([
        ['Admin', 'Download'],
        ['Gerente', 'Download'],
        ['Admin', 'View'],
      ]);
      // El registro no guarda nombres ni contenidos: solo identificadores, resultado y motivo.
      expect(JSON.stringify(granted)).not.toContain('DNI');
    });

    it('CP-3366 — Ventas, Lectura, Marketing, Soporte y Liquidaciones reciben 403 por la política y queda Denied/POLICY', async () => {
      const denied = [UserRole.Ventas, UserRole.Lectura, UserRole.Marketing, UserRole.Soporte, UserRole.Liquidaciones];
      for (const role of denied) {
        const res = await download(tokens[role], docId).expect(403);
        expect(json(res)).toMatchObject({ error: 'READ_FORBIDDEN', resource: 'persons.files' });
        expect(res.headers['content-disposition']).toBeUndefined();
      }
      const rows = (await logsOf(tenantA, docId)).filter((l) => l.outcome === 'Denied');
      expect(rows.map((l) => [l.actorRole, l.reason])).toEqual(denied.map((r) => [r, 'POLICY']));
    });

    it('CP-3367 — con la política cambiada para sumar Ventas, Ventas lo abre; al volver, ya no', async () => {
      await setPolicy([UserRole.Admin, UserRole.Gerente, UserRole.Ventas]);
      await download(tokens[UserRole.Ventas], docId).expect(200);
      await setPolicy([UserRole.Admin, UserRole.Gerente]);
      await download(tokens[UserRole.Ventas], docId).expect(403);
    });

    it('CP-3368 — otra inmobiliaria recibe el mismo 404 que un archivo que no existe, antes de cualquier otra respuesta', async () => {
      const foreign = await download(tokenB, docId).expect(404);
      const missing = await download(tokenB, MISSING_ID).expect(404);
      const malformed = await download(tokenB, 'no-es-un-id').expect(404);
      expect(stable(json(foreign))).toEqual(stable(json(missing)));
      expect(stable(json(malformed))).toEqual(stable(json(missing)));
      expect(stable(json(foreign))).toEqual({ statusCode: 404, error: 'FILE_NOT_FOUND', errorCode: 'FILE_NOT_FOUND', message: 'El archivo no existe.' });
      // Los metadatos tampoco distinguen.
      expect(stable((await meta(tokenB, docId).expect(404)).body)).toEqual(stable((await meta(tokenB, MISSING_ID).expect(404)).body));
      // El rechazo queda en el registro de la inmobiliaria que pidió, nunca en la dueña del archivo.
      const own = await logsOf(tenantB, docId);
      expect(own.map((l) => [l.action, l.outcome, l.reason])).toEqual([
        ['Download', 'Denied', 'NOT_FOUND'],
        ['Meta', 'Denied', 'NOT_FOUND'],
      ]);
      expect((await logsOf(tenantA, docId)).some((l) => l.actorId === null || l.tenantId !== tenantA)).toBe(false);
      // Sin sesión, 401 como el resto de la API.
      await download(undefined, docId).expect(401);
    });

    it('CP-3369 — un archivo eliminado y uno cuyo dueño fue eliminado responden 404', async () => {
      const deleted = (await store({ purpose: 'PersonDocument', ownerId: personA, content: PDF })).id;
      await asTenant(tenantA, userIds[UserRole.Admin], () => app.get(FileService).remove(deleted));
      expect(json(await download(tokens[UserRole.Admin], deleted).expect(404)).error).toBe('FILE_NOT_FOUND');
      expect((await logsOf(tenantA, deleted)).map((l) => [l.action, l.outcome, l.reason])).toEqual([
        ['Upload', 'Granted', null],
        ['Delete', 'Granted', null],
        ['Download', 'Denied', 'DELETED'],
      ]);

      const gone = (await rawPrisma().person.create({ data: { tenantId: tenantA, firstName: 'Baja', lastName: 'Lógica' } })).id;
      const orphan = (await store({ purpose: 'PersonDocument', ownerId: gone, content: PDF })).id;
      await rawPrisma().person.update({ where: { id: gone }, data: { deletedAt: new Date() } });
      expect(json(await download(tokens[UserRole.Admin], orphan).expect(404)).error).toBe('FILE_NOT_FOUND');
      expect((await logsOf(tenantA, orphan)).at(-1)).toMatchObject({ outcome: 'Denied', reason: 'NOT_OWNER' });
    });

    it('CP-3370 — un rol fuera del propósito (Ventas con una boleta) recibe 403 FORBIDDEN y queda Denied/ROLE; Liquidaciones la abre', async () => {
      const bill = await rawPrisma().billDocument.create({ data: { tenantId: tenantA, channel: 'Archivo', sha256: 'archivos-e2e' } as never });
      const id = (await store({ purpose: 'BillPdf', ownerId: bill.id, content: PDF, originalName: 'boleta.pdf' })).id;
      // La fila de negocio apunta al archivo (el circuito de boletas lo hace al guardarlo): sin eso el archivo no se abre.
      await rawPrisma().billDocument.update({ where: { id: bill.id }, data: { fileId: id } });
      expect(json(await download(tokens[UserRole.Ventas], id).expect(403)).error).toBe('FORBIDDEN');
      const ok = await download(tokens[UserRole.Liquidaciones], id).expect(200);
      expect(Buffer.compare(ok.body as Buffer, PDF)).toBe(0);
      expect(ok.headers['content-type']).toBe('application/pdf');
      expect((await logsOf(tenantA, id)).map((l) => [l.actorRole, l.outcome, l.reason])).toEqual([
        ['Admin', 'Granted', null],
        ['Ventas', 'Denied', 'ROLE'],
        ['Liquidaciones', 'Granted', null],
      ]);
    });

    it('CP-3371 — miniatura de clase B: se sirve con caché privada y sin fila; el original deja fila; un documento A no tiene miniatura', async () => {
      const property = await rawPrisma().property.create({ data: { tenantId: tenantA, title: 'Casa', type: 'Casa' } as never });
      const { id, thumbnailId } = await store({ purpose: 'PropertyPhoto', ownerId: property.id, content: jpeg });
      // La foto se abre solo mientras una fila de la galería apunta a ella.
      await rawPrisma().propertyMedia.create({
        data: { tenantId: tenantA, propertyId: property.id, fileId: id, thumbFileId: thumbnailId, mimeType: 'image/jpeg', sizeBytes: 1, sortOrder: 0, isPrimary: true } as never,
      });
      const thumb = await download(tokens[UserRole.Marketing], id, '?variant=thumb').expect(200);
      expect((await sharp(thumb.body as Buffer).metadata()).width).toBe(400);
      expect(thumb.headers['cache-control']).toBe('private, max-age=3600, immutable');
      expect(await logsOf(tenantA, thumbnailId)).toEqual([]);
      expect((await logsOf(tenantA, id)).filter((l) => l.action !== 'Upload')).toEqual([]);
      await download(tokens[UserRole.Marketing], id).expect(200);
      expect((await logsOf(tenantA, id)).filter((l) => l.action !== 'Upload').map((l) => [l.actorRole, l.outcome])).toEqual([
        ['Marketing', 'Granted'],
      ]);
      // La miniatura no se pide por su propio id, y un documento A no tiene.
      await download(tokens[UserRole.Admin], thumbnailId!).expect(404);
      await download(tokens[UserRole.Admin], docId, '?variant=thumb').expect(404);
    });

    it('CP-3372 — integridad: el objeto cambiado o el de otro archivo en su lugar falla con 500 FILE_INTEGRITY_ERROR y queda DECRYPT_FAILED; un objeto que falta, 500 FILE_STORAGE_ERROR', async () => {
      const a = (await store({ purpose: 'PersonDocument', ownerId: personA, content: PDF })).id;
      const b = (await store({ purpose: 'PersonDocument', ownerId: personA, content: jpeg })).id;
      const keyA = `v1/${tenantA}/${a}`;
      const keyB = `v1/${tenantA}/${b}`;
      const [objA, objB] = [storage.raw('private', keyA)!, storage.raw('private', keyB)!];
      // Intercambiados (y con el hash de la fila acomodado, como haría quien escribe en la base y en el bucket).
      storage.replace('private', keyA, objB);
      storage.replace('private', keyB, objA);
      await rawPrisma().storedFile.update({ where: { id: a }, data: { storedSha256: createHash('sha256').update(objB).digest('hex') } });
      await rawPrisma().storedFile.update({ where: { id: b }, data: { storedSha256: createHash('sha256').update(objA).digest('hex') } });
      for (const id of [a, b]) {
        const res = await download(tokens[UserRole.Admin], id).expect(500);
        expect(json(res)).toMatchObject({ error: 'FILE_INTEGRITY_ERROR' });
        expect((await logsOf(tenantA, id)).at(-1)).toMatchObject({ outcome: 'Denied', reason: 'DECRYPT_FAILED' });
      }
      // Un byte cambiado sin tocar la fila: el hash del objeto ya no coincide.
      const flipped = Buffer.from(objA);
      flipped[30] ^= 0x01;
      storage.replace('private', keyA, flipped);
      expect(json(await download(tokens[UserRole.Admin], a).expect(500)).error).toBe('FILE_INTEGRITY_ERROR');
      storage.objects.delete(`private:${keyB}`);
      expect(json(await download(tokens[UserRole.Admin], b).expect(500)).error).toBe('FILE_STORAGE_ERROR');
      expect((await logsOf(tenantA, b)).at(-1)).toMatchObject({ outcome: 'Denied', reason: 'STORAGE' });
    });

    it('CP-3373 — volumen de clase A por usuario: pasar el umbral por hora avisa a los Admin; pasar el tope diario responde 429', async () => {
      const previous = { hourly: process.env.FILES_A_HOURLY_ALERT, daily: process.env.FILES_A_DAILY_LIMIT };
      process.env.FILES_A_HOURLY_ALERT = '2';
      process.env.FILES_A_DAILY_LIMIT = '3';
      try {
        const files: string[] = [];
        for (let i = 0; i < 4; i++) files.push((await store({ purpose: 'PersonDocument', ownerId: personA, content: PDF })).id);
        const gerente = tokens[UserRole.Gerente];
        const before = await rawPrisma().notification.count({ where: { tenantId: tenantA, type: 'SystemAlert' } });
        // El Gerente ya abrió docId (CP-3365): con dos distintos más llega a tres, uno más que el umbral por hora.
        await download(gerente, files[0]).expect(200);
        await download(gerente, files[1]).expect(200);
        const alerts = await rawPrisma().notification.findMany({ where: { tenantId: tenantA, type: 'SystemAlert' } });
        expect(alerts.length).toBeGreaterThan(before);
        expect(alerts.at(-1)).toMatchObject({ entityType: 'User', entityId: userIds[UserRole.Gerente] });
        // El cuarto distinto supera el tope diario (3): 429 y la fila VOLUME.
        const res = await download(gerente, files[2]).expect(429);
        expect(json(res).error).toBe('FILE_VOLUME_LIMIT');
        expect((await logsOf(tenantA, files[2])).at(-1)).toMatchObject({ outcome: 'Denied', reason: 'VOLUME' });
        // Volver a abrir uno que ya abrió no suma: sigue pudiendo.
        await download(gerente, files[0]).expect(200);
        // El tope es por usuario: otro Gerente no lo comparte.
        await createUserDirect(prisma, tenantA, { email: 'gerente-otro@archivos.test', password: PASSWORD, role: UserRole.Gerente });
        const other = (await loginUser(app, 'gerente-otro@archivos.test', PASSWORD)).accessToken;
        await download(other, files[2]).expect(200);
      } finally {
        if (previous.hourly === undefined) delete process.env.FILES_A_HOURLY_ALERT;
        else process.env.FILES_A_HOURLY_ALERT = previous.hourly;
        if (previous.daily === undefined) delete process.env.FILES_A_DAILY_LIMIT;
        else process.env.FILES_A_DAILY_LIMIT = previous.daily;
      }
    });
  });

  describe('GET /files/:id/meta', () => {
    it('CP-3374 — quien no puede abrir ve tipo, fecha y tamaño, sin el nombre original; quien puede, con el nombre; nunca la clave ni el sobre', async () => {
      const id = (await store({ purpose: 'PersonDocument', ownerId: personA, content: PDF, originalName: 'Recibo de sueldo de Titular.pdf' })).id;
      const ventas = (await meta(tokens[UserRole.Ventas], id).expect(200)).body;
      expect(ventas).toMatchObject({ id, purpose: 'PersonDocument', dataClass: 'Sensible', mimeType: 'application/pdf', sizeBytes: PDF.length, canOpen: false, originalName: null, hasThumbnail: false });
      expect(JSON.stringify(ventas)).not.toContain('Titular');
      const admin = (await meta(tokens[UserRole.Admin], id).expect(200)).body;
      expect(admin).toMatchObject({ canOpen: true, originalName: 'Recibo de sueldo de Titular.pdf' });
      for (const body of [ventas, admin]) {
        expect(Object.keys(body)).not.toEqual(expect.arrayContaining(['objectKey']));
        for (const secret of ['objectKey', 'dekWrapped', 'nameEnc', 'storedSha256', 'tenantId', 'legacyObjectKey']) {
          expect([secret, secret in body]).toEqual([secret, false]);
        }
      }
    });

    it('CP-3395 — los metadatos registran los rechazos y la entrega del nombre de un documento; sin el nombre no dejan fila', async () => {
      const id = (await store({ purpose: 'PersonDocument', ownerId: personA, content: PDF, originalName: 'garantia.pdf' })).id;
      const metaRows = async (tenantId: string, subject: string) =>
        (await logsOf(tenantId, subject)).filter((l) => l.action === 'Meta').map((l) => [l.actorRole, l.outcome, l.reason]);
      await meta(tokens[UserRole.Admin], id).expect(200);
      await meta(tokens[UserRole.Ventas], id).expect(200);
      await meta(tokenB, id).expect(404);
      expect(await metaRows(tenantA, id)).toEqual([['Admin', 'Granted', null]]);
      expect(await metaRows(tenantB, id)).toEqual([['Admin', 'Denied', 'NOT_FOUND']]);
      const bill = await rawPrisma().billDocument.create({ data: { tenantId: tenantA, channel: 'Archivo', sha256: 'archivos-meta' } as never });
      const billFile = (await store({ purpose: 'BillPdf', ownerId: bill.id, content: PDF })).id;
      expect((await meta(tokens[UserRole.Ventas], billFile).expect(403)).body.error).toBe('FORBIDDEN');
      expect(await metaRows(tenantA, billFile)).toEqual([['Ventas', 'Denied', 'ROLE']]);
    });
  });

  describe('orden, atomicidad y origen de la apertura (revisión del PR #284)', () => {
    it('CP-3390 — con ?variant=thumb, la política se decide antes de buscar la miniatura: Ventas recibe 403 POLICY sobre un documento', async () => {
      const id = (await store({ purpose: 'PersonDocument', ownerId: personA, content: PDF })).id;
      const res = await download(tokens[UserRole.Ventas], id, '?variant=thumb').expect(403);
      expect(json(res).error).toBe('READ_FORBIDDEN');
      expect((await logsOf(tenantA, id)).at(-1)).toMatchObject({ outcome: 'Denied', reason: 'POLICY' });
    });

    it('CP-3391 — el tope de volumen es atómico: pedidos simultáneos no lo pasan', async () => {
      const previous = process.env.FILES_A_DAILY_LIMIT;
      process.env.FILES_A_DAILY_LIMIT = '3';
      try {
        const email = 'gerente-carrera@archivos.test';
        await createUserDirect(prisma, tenantA, { email, password: PASSWORD, role: UserRole.Gerente });
        const token = (await loginUser(app, email, PASSWORD)).accessToken;
        const files: string[] = [];
        for (let i = 0; i < 8; i++) files.push((await store({ purpose: 'PersonDocument', ownerId: personA, content: PDF })).id);
        const statuses = (await Promise.all(files.map((id) => download(token, id)))).map((r) => r.status).sort((a, b) => a - b);
        expect(statuses).toEqual([200, 200, 200, 429, 429, 429, 429, 429]);
      } finally {
        if (previous === undefined) delete process.env.FILES_A_DAILY_LIMIT;
        else process.env.FILES_A_DAILY_LIMIT = previous;
      }
    });

    it('CP-3392 — si la fila Granted no se puede escribir, no se entrega nada: 503 ACCESS_LOG_UNAVAILABLE sin tocar el almacenamiento', async () => {
      const id = (await store({ purpose: 'PersonDocument', ownerId: personA, content: PDF })).id;
      const grant = jest.spyOn(app.get(AccessLogService), 'grant').mockRejectedValueOnce(new Error('base caída'));
      const get = jest.spyOn(storage, 'get');
      try {
        const res = await download(tokens[UserRole.Admin], id).expect(503);
        expect(json(res)).toMatchObject({ error: 'ACCESS_LOG_UNAVAILABLE' });
        expect(res.headers['content-type']).toMatch(/json/);
        expect(get).not.toHaveBeenCalled();
      } finally {
        grant.mockRestore();
        get.mockRestore();
      }
      await download(tokens[UserRole.Admin], id).expect(200);
    });

    it('CP-3393 — con la política sin poder cargarse, el servicio falla cerrado para el Gerente y deja abrir al Admin', async () => {
      const id = (await store({ purpose: 'PersonDocument', ownerId: personA, content: PDF })).id;
      const policy = jest.spyOn(app.get(ReadPolicyService), 'getPolicy').mockRejectedValue(new Error('base caída'));
      try {
        expect(json(await download(tokens[UserRole.Gerente], id).expect(403)).error).toBe('READ_FORBIDDEN');
        await download(tokens[UserRole.Admin], id).expect(200);
      } finally {
        policy.mockRestore();
      }
    });

    it('CP-3396 — un PDF nunca se sirve en línea, y un pedido de otro sitio o desde un micrositio se rechaza', async () => {
      const id = (await store({ purpose: 'PersonDocument', ownerId: personA, content: PDF })).id;
      const inline = await download(tokens[UserRole.Admin], id, '?disposition=inline').expect(200);
      expect(inline.headers['content-disposition']).toMatch(/^attachment; /);
      const crossSite = await download(tokens[UserRole.Admin], id).set('Sec-Fetch-Site', 'cross-site').expect(403);
      expect(json(crossSite).error).toBe('FILE_ORIGIN_FORBIDDEN');
      const microsite = await download(tokens[UserRole.Admin], id).set('Referer', 'https://inmobiliaria.sitios.realfy.app/propiedad/1').expect(403);
      expect(json(microsite).error).toBe('FILE_ORIGIN_FORBIDDEN');
      expect((await logsOf(tenantA, id)).at(-1)).toMatchObject({ outcome: 'Denied', reason: 'ORIGIN' });
      await download(tokens[UserRole.Admin], id).set('Sec-Fetch-Site', 'same-site').set('Referer', 'http://localhost:3000/es/persons/1').expect(200);
      // La pertenencia va primero: de otra inmobiliaria, el mismo 404 aunque venga de otro sitio.
      expect(json(await download(tokenB, id).set('Sec-Fetch-Site', 'cross-site').expect(404)).error).toBe('FILE_NOT_FOUND');
    });

    it('CP-3388 — después de descargas, rechazos, errores de integridad y el volumen, no queda memoria tomada', async () => {
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(app.get(FileAccessService).inFlightBytes).toBe(0);
    });

    it('CP-3397 — los 404 de ids inexistentes no llenan el registro: a lo sumo 20 filas por usuario y hora', async () => {
      const email = 'curioso@archivos.test';
      await createUserDirect(prisma, tenantA, { email, password: PASSWORD, role: UserRole.Lectura });
      const login = await loginUser(app, email, PASSWORD);
      for (let i = 0; i < 25; i++) await download(login.accessToken, randomUUID()).expect(404);
      const rows = await rawPrisma().sensitiveAccessLog.count({ where: { tenantId: tenantA, actorId: login.user.id, reason: 'NOT_FOUND' } });
      expect(rows).toBe(20);
    });
  });

  describe('restricciones de la base (B3 de la revisión del PR #284)', () => {
    /** Inserta una fila directamente en la base, como haría quien tiene escritura en ella. */
    const insert = (overrides: Record<string, unknown>) => {
      const id = randomUUID();
      return rawPrisma().storedFile.create({
        data: {
          id,
          tenantId: tenantA,
          ownerType: 'Person',
          ownerId: personA,
          purpose: 'PersonDocument',
          dataClass: 'Sensible',
          objectKey: `v1/${tenantA}/${id}`,
          mimeType: 'application/pdf',
          sizeBytes: 1,
          storedBytes: 34,
          storedSha256: 'a'.repeat(64),
          dekWrapped: new Uint8Array(67),
          ...overrides,
        } as never,
      });
    };

    it('CP-3402 — la clase y el tipo de dueño los fija el propósito, la miniatura tiene padre y cada original a lo sumo una', async () => {
      await expect(insert({ dataClass: 'Interno' })).rejects.toThrow(/stored_files_purpose_class_check/);
      await expect(insert({ purpose: 'PropertyPhoto', ownerType: 'Property', dataClass: 'Sensible' })).rejects.toThrow(/stored_files_purpose_class_check/);
      await expect(insert({ ownerType: 'Ticket' })).rejects.toThrow(/stored_files_purpose_owner_check/);
      await expect(insert({ variant: 'Miniatura' })).rejects.toThrow(/stored_files_variant_parent_check/);
      const property = await rawPrisma().property.create({ data: { tenantId: tenantA, title: 'Casa de la prueba', type: 'Casa' } as never });
      const photo = { purpose: 'PropertyPhoto', ownerType: 'Property', ownerId: property.id, dataClass: 'Interno', mimeType: 'image/jpeg' };
      const original = await insert(photo);
      await expect(insert({ ...photo, parentId: original.id })).rejects.toThrow(/stored_files_variant_parent_check/);
      await insert({ ...photo, variant: 'Miniatura', parentId: original.id });
      await expect(insert({ ...photo, variant: 'Miniatura', parentId: original.id })).rejects.toThrow(/Unique constraint|parentId/);
      await rawPrisma().storedFile.deleteMany({ where: { parentId: original.id } });
      await rawPrisma().storedFile.deleteMany({ where: { id: original.id } });
    });
  });

  describe('registro de solo inserción', () => {
    it('CP-3375 — UPDATE, DELETE y TRUNCATE sobre sensitive_access_logs fallan en la base', async () => {
      const [row] = await logsOf(tenantA, (await rawPrisma().storedFile.findFirstOrThrow({ where: { tenantId: tenantA } })).id);
      await expect(rawPrisma().$executeRawUnsafe(`UPDATE sensitive_access_logs SET outcome = 'Denied' WHERE id = '${row.id}'`)).rejects.toThrow(
        /solo inserción/,
      );
      await expect(rawPrisma().$executeRawUnsafe(`DELETE FROM sensitive_access_logs WHERE id = '${row.id}'`)).rejects.toThrow(/solo inserción/);
      await expect(rawPrisma().$executeRawUnsafe('TRUNCATE sensitive_access_logs')).rejects.toThrow(/solo inserción/);
      await expect(rawPrisma().sensitiveAccessLog.deleteMany({ where: { id: row.id } })).rejects.toThrow(/solo inserción/);
      expect(await rawPrisma().sensitiveAccessLog.findUnique({ where: { id: row.id } })).toMatchObject({ outcome: row.outcome });
    });
  });

  describe('clave maestra', () => {
    /** Otra instancia de la API contra la misma base, con otra configuración de clave. */
    async function otherInstance(env: NodeJS.ProcessEnv): Promise<INestApplication> {
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(OBJECT_STORAGE)
        .useValue(storage)
        .overrideProvider(KeyringService)
        .useFactory({
          factory: (s: KeyCheckStore, inUse?: KeyVersionsInUse) => new KeyringService(s, env, inUse),
          inject: [KEY_CHECK_STORE, { token: KEY_VERSIONS_IN_USE, optional: true }],
        })
        .compile();
      const other = moduleRef.createNestApplication();
      other.setGlobalPrefix('api');
      await other.init();
      return other;
    }

    it('CP-3376 — con otra clave la API arranca, la salud da 503, el archivo responde 503 FILES_KEY_UNAVAILABLE sin corromper nada, y otra inmobiliaria sigue recibiendo 404', async () => {
      const id = (await store({ purpose: 'PersonDocument', ownerId: personA, content: PDF })).id;
      const rowBefore = await rawPrisma().storedFile.findUniqueOrThrow({ where: { id } });
      const objectBefore = Buffer.from(storage.raw('private', rowBefore.objectKey)!);
      const other = await otherInstance({ NODE_ENV: 'production', DATA_MASTER_KEY_V1: testKey('otra-clave-archivos'), DATA_MASTER_KEY_ACTIVE: '1' });
      try {
        await request(other.getHttpServer()).get('/api/health').expect(503);
        const res = await request(other.getHttpServer()).get(`/api/files/${id}`).set('Authorization', `Bearer ${tokens[UserRole.Admin]}`).expect(503);
        expect(res.body.error).toBe('FILES_KEY_UNAVAILABLE');
        await request(other.getHttpServer()).get(`/api/files/${id}`).set('Authorization', `Bearer ${tokenB}`).expect(404);
        // El resto de la API atiende.
        await request(other.getHttpServer()).get('/api/tenants/me').set('Authorization', `Bearer ${tokens[UserRole.Admin]}`).expect(200);
      } finally {
        await other.close();
      }
      const rowAfter = await rawPrisma().storedFile.findUniqueOrThrow({ where: { id } });
      expect(Buffer.from(rowAfter.dekWrapped)).toEqual(Buffer.from(rowBefore.dekWrapped));
      expect(storage.raw('private', rowBefore.objectKey)).toEqual(objectBefore);
      expect((await logsOf(tenantA, id)).at(-1)).toMatchObject({ outcome: 'Denied', reason: 'KEY_UNAVAILABLE' });
      // La instancia buena sigue abriéndolo.
      await download(tokens[UserRole.Admin], id).expect(200);
    });

    it('CP-3377 — una versión de clave maestra que todavía envuelve archivos guardados no se puede retirar: sin ella, la clave queda no disponible', async () => {
      const other = await otherInstance({ NODE_ENV: 'production', DATA_MASTER_KEY_V2: testKey('solo-la-v2'), DATA_MASTER_KEY_ACTIVE: '2' });
      try {
        expect(other.get(KeyringService).state).toBe('key-missing');
        await request(other.getHttpServer()).get('/api/health').expect(503);
      } finally {
        await other.close();
      }
    });
  });
});
