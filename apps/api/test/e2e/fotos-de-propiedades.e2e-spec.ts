import { INestApplication } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import sharp from 'sharp';
import request from 'supertest';
import { PropertyOperationType, PropertyState, PropertyType, UserRole } from '@realfy/shared';
import { PublicMediaService } from '../../src/common/files/public-media.service';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { TenantContextService } from '../../src/common/tenant/tenant-context.service';
import { PublicMediaScheduler } from '../../src/modules/listings/public-media.scheduler';
import { rawPrisma } from '../helpers/raw-prisma';
import {
  cleanDatabase,
  createUserDirect,
  loginUser,
  registerUser,
  setupTestApp,
  teardownTestApp,
  testObjectStorage,
} from '../helpers/test-utils';

const PASSWORD = 'Password123!';
const MEDIA_BASE = 'https://media.realfy.test';

const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(Buffer.from(c)));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

/**
 * Fotos de propiedades (ADR-0024, S6): privadas y cifradas, con copia pública solo mientras la propiedad está
 * publicada. De punta a punta con la base real y el almacenamiento en memoria de las pruebas.
 */
describe('Fotos de propiedades privadas y copia pública (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jpeg: Buffer;
  let png: Buffer;

  let tenantA = '';
  let tenantB = '';
  let slugA = '';
  let admin: { Authorization: string };
  let adminB: { Authorization: string };
  const asRole: Record<string, { Authorization: string }> = {};

  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    process.env.PUBLIC_MEDIA_BASE_URL = MEDIA_BASE;
    ({ app, prisma } = await setupTestApp());
    jpeg = await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 200, g: 120, b: 40 } } }).jpeg().toBuffer();
    png = await sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 10, g: 20, b: 30 } } }).png().toBuffer();
  }, 120000);

  afterAll(async () => {
    await cleanDatabase(prisma);
    delete process.env.PUBLIC_MEDIA_BASE_URL;
    await teardownTestApp();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    testObjectStorage.objects.clear();
    const a = await registerUser(app, { email: 'admin@fotos.test', password: PASSWORD, firstName: 'Ada', lastName: 'Fotos' });
    tenantA = a.user.tenantId;
    admin = { Authorization: `Bearer ${a.accessToken}` };
    slugA = 'inmobiliaria-fotos';
    await http().patch(`/api/tenants/${tenantA}`).set(admin).send({ slug: slugA }).expect(200);
    for (const role of [UserRole.Ventas, UserRole.Soporte, UserRole.Liquidaciones]) {
      const email = `${role.toLowerCase()}@fotos.test`;
      await createUserDirect(prisma, tenantA, { email, password: PASSWORD, role });
      asRole[role] = { Authorization: `Bearer ${(await loginUser(app, email, PASSWORD)).accessToken}` };
    }
    const b = await registerUser(app, { email: 'admin@otra-fotos.test', password: PASSWORD, firstName: 'Otra', lastName: 'Inmo' });
    tenantB = b.user.tenantId;
    adminB = { Authorization: `Bearer ${b.accessToken}` };
  });

  async function createProperty(state: PropertyState | null = PropertyState.Disponible, auth = admin) {
    const property = await http()
      .post('/api/properties')
      .set(auth)
      .send({ title: 'Depto con fotos', type: PropertyType.Departamento, city: 'Córdoba', province: 'Córdoba', price: 1000, currency: 'ARS' })
      .expect(201);
    const operation = await http()
      .post(`/api/properties/${property.body.id}/operations`)
      .set(auth)
      .send({ operationType: PropertyOperationType.Alquiler, price: 1000, currency: 'ARS' })
      .expect(201);
    if (state) {
      await http()
        .patch(`/api/properties/${property.body.id}/operations/${operation.body.id}/state`)
        .set(auth)
        .send({ toState: state })
        .expect(200);
    }
    return { id: property.body.id as string, operationId: operation.body.id as string };
  }

  const upload = (propertyId: string, auth = admin, content: Buffer = jpeg, name = 'foto.jpg') =>
    http().post(`/api/properties/${propertyId}/media`).set(auth).attach('file', content, { filename: name, contentType: 'image/jpeg' });

  const publish = (propertyId: string, portal = 'micrositio', status = 'Publicado', extra: Record<string, unknown> = {}) =>
    http()
      .put(`/api/properties/${propertyId}/listings`)
      .set(admin)
      .send({ listings: [{ operationType: 'Alquiler', portal, status, ...extra }] })
      .expect(200);

  const publicKeys = () => [...testObjectStorage.objects.keys()].filter((k) => k.startsWith('public:')).sort();
  const privateKeys = () => [...testObjectStorage.objects.keys()].filter((k) => k.startsWith('private:'));
  const files = (ownerId: string) => rawPrisma().storedFile.findMany({ where: { ownerId }, orderBy: { variant: 'asc' } });
  const publicDetail = (propertyId: string, slug = slugA) => http().get(`/api/public/${slug}/properties/${propertyId}`);

  describe('subida privada', () => {
    it('CP-4386 — la foto se guarda cifrada en el bucket privado, la fila apunta al archivo y no hay dirección directa ni copia pública', async () => {
      const p = await createProperty();
      const res = await upload(p.id).expect(201);
      expect(res.body).toMatchObject({ propertyId: p.id, isPrimary: true, sortOrder: 0, url: null, thumbnailUrl: null, mimeType: 'image/jpeg' });
      expect(res.body.fileId).toEqual(expect.any(String));
      expect(res.body.thumbFileId).toEqual(expect.any(String));
      expect(JSON.stringify(res.body)).not.toContain('objectKey');

      const rows = await files(p.id);
      expect(rows).toHaveLength(2);
      expect(rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: res.body.fileId, purpose: 'PropertyPhoto', ownerType: 'Property', dataClass: 'Interno', variant: 'Original', publicKey: null, publishedAt: null }),
          expect.objectContaining({ id: res.body.thumbFileId, variant: 'Miniatura', parentId: res.body.fileId }),
        ]),
      );
      expect(privateKeys()).toHaveLength(2);
      for (const key of privateKeys()) expect(testObjectStorage.objects.get(key)!.body.subarray(0, 4).toString('latin1')).toBe('RFYF');
      expect(publicKeys()).toEqual([]);
    });

    it('CP-4387 — el personal ve la foto y la miniatura por GET /files; sin sesión o de otra inmobiliaria, no', async () => {
      const p = await createProperty();
      const { fileId, thumbFileId } = (await upload(p.id).expect(201)).body;
      const original = await http().get(`/api/files/${fileId}?disposition=inline`).set(admin).buffer(true).parse(binary).expect(200);
      expect(original.headers['content-type']).toBe('image/jpeg');
      expect(original.body.subarray(0, 2).equals(Buffer.from([0xff, 0xd8]))).toBe(true);
      const thumb = await http().get(`/api/files/${fileId}?variant=thumb&disposition=inline`).set(admin).buffer(true).parse(binary).expect(200);
      expect(thumb.body.length).toBeLessThan(original.body.length);
      // La miniatura no se pide por su propio id: es una variante del original.
      await http().get(`/api/files/${thumbFileId}`).set(admin).expect(404);
      await http().get(`/api/files/${fileId}`).expect(401);
      await http().get(`/api/files/${fileId}`).set(adminB).expect(404);
      // Cualquier rol del personal ve las fotos de propiedades.
      await http().get(`/api/files/${fileId}?disposition=inline`).set(asRole[UserRole.Soporte]).expect(200);
    });

    it('CP-4388 — solo Ventas y la gestión suben fotos; Soporte y Liquidaciones, 403, y nada se guarda', async () => {
      const p = await createProperty();
      await upload(p.id, asRole[UserRole.Soporte]).expect(403);
      await upload(p.id, asRole[UserRole.Liquidaciones]).expect(403);
      expect(await files(p.id)).toEqual([]);
      await upload(p.id, asRole[UserRole.Ventas]).expect(201);
      expect(await files(p.id)).toHaveLength(2);
    });

    it('CP-4389 — un PNG se recodifica a JPEG; un archivo que no es imagen se rechaza y no deja nada', async () => {
      const p = await createProperty();
      const res = await upload(p.id, admin, png, 'foto.png').expect(201);
      expect(res.body.mimeType).toBe('image/jpeg');
      const bad = await upload(p.id, admin, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'x.jpg').expect(400);
      expect(bad.body.error).toBe('FILE_TYPE_NOT_ALLOWED');
      expect(await rawPrisma().propertyMedia.count({ where: { propertyId: p.id } })).toBe(1);
      expect(await files(p.id)).toHaveLength(2);
    });

    it('CP-4390 — no se sube a la propiedad de otra inmobiliaria ni a una eliminada', async () => {
      const p = await createProperty();
      await upload(p.id, adminB).expect(404);
      await http().delete(`/api/properties/${p.id}`).set(admin).expect(200);
      expect((await upload(p.id).expect(409)).body.error).toBe('PROPERTY_INACTIVE');
      expect(privateKeys()).toEqual([]);
    });
  });

  describe('copia pública', () => {
    it('CP-4391 — al publicar en el micrositio, el original y la miniatura se copian en claro al bucket público y el micrositio los muestra con esa dirección', async () => {
      const p = await createProperty();
      const { fileId } = (await upload(p.id).expect(201)).body;
      expect(publicKeys()).toEqual([]);
      expect((await publicDetail(p.id)).status).toBe(404);

      await publish(p.id);
      const keys = publicKeys();
      expect(keys).toHaveLength(2);
      for (const key of keys) {
        expect(key).toMatch(/^public:m\/[0-9a-f-]{36}(-t)?\.jpg$/);
        expect(key).not.toContain(tenantA);
        expect(key).not.toContain(p.id);
        expect(testObjectStorage.objects.get(key)!.body.subarray(0, 2).equals(Buffer.from([0xff, 0xd8]))).toBe(true);
        expect(testObjectStorage.objects.get(key)!.options.cacheControl).toBe('public, max-age=3600');
      }
      // Los originales privados siguen cifrados.
      expect(privateKeys()).toHaveLength(2);
      const rows = await files(p.id);
      expect(rows.every((r) => r.publicKey !== null && r.publishedAt !== null)).toBe(true);

      const detail = (await publicDetail(p.id).expect(200)).body;
      const original = rows.find((r) => r.id === fileId)!;
      expect(detail.media).toHaveLength(1);
      expect(detail.media[0].url).toBe(`${MEDIA_BASE}/${original.publicKey}`);
      expect(detail.media[0].thumbnailUrl).toBe(`${MEDIA_BASE}/${rows.find((r) => r.variant === 'Miniatura')!.publicKey}`);
      expect(detail.coverUrl).toBe(detail.media[0].thumbnailUrl);
      expect(detail.mediaCount).toBe(1);
      expect(JSON.stringify(detail)).not.toContain('objectKey');
      expect(JSON.stringify(detail)).not.toContain(fileId);

      const list = (await http().get(`/api/public/${slugA}/properties`).expect(200)).body;
      expect(list.items[0].coverUrl).toBe(detail.coverUrl);
    });

    it('CP-4392 — una foto subida a una propiedad ya publicada tiene su copia pública enseguida', async () => {
      const p = await createProperty();
      await publish(p.id);
      await upload(p.id).expect(201);
      expect(publicKeys()).toHaveLength(2);
      expect((await publicDetail(p.id).expect(200)).body.media).toHaveLength(1);
    });

    it('CP-4393 — al pausar el aviso se retiran las copias del bucket, la propiedad deja de listarse y al volver a publicar nacen claves nuevas', async () => {
      const p = await createProperty();
      await upload(p.id).expect(201);
      await publish(p.id);
      const firstKeys = publicKeys();
      await publish(p.id, 'micrositio', 'Pausado');
      expect(publicKeys()).toEqual([]);
      expect((await files(p.id)).every((r) => r.publicKey === null && r.publishedAt === null)).toBe(true);
      expect((await publicDetail(p.id)).status).toBe(404);
      // Los originales privados siguen y el personal los ve.
      expect(privateKeys()).toHaveLength(2);

      await publish(p.id);
      const secondKeys = publicKeys();
      expect(secondKeys).toHaveLength(2);
      expect(secondKeys.filter((k) => firstKeys.includes(k))).toEqual([]);
    });

    it('CP-4394 — un aviso en un portal externo también publica las fotos, pero el micrositio no lista la propiedad', async () => {
      const p = await createProperty();
      await upload(p.id).expect(201);
      await publish(p.id, 'zonaprop');
      expect(publicKeys()).toHaveLength(2);
      expect((await publicDetail(p.id)).status).toBe(404);
    });

    it('CP-4395 — un aviso en borrador, o de una operación que no está disponible, no publica las fotos', async () => {
      const draft = await createProperty(null);
      await upload(draft.id).expect(201);
      await publish(draft.id, 'micrositio', 'NoPublicado');
      expect(publicKeys()).toEqual([]);

      const reserved = await createProperty(PropertyState.Disponible);
      await upload(reserved.id).expect(201);
      await publish(reserved.id);
      expect(publicKeys()).toHaveLength(2);
      await http()
        .patch(`/api/properties/${reserved.id}/operations/${reserved.operationId}/state`)
        .set(admin)
        .send({ toState: PropertyState.Reservado })
        .expect(200);
      expect(publicKeys()).toEqual([]);
    });

    it('CP-4396 — al suspender la operación las fotos dejan el bucket público', async () => {
      const p = await createProperty();
      await upload(p.id).expect(201);
      await publish(p.id);
      expect(publicKeys()).toHaveLength(2);
      await http()
        .patch(`/api/properties/${p.id}/operations/${p.operationId}/state`)
        .set(admin)
        .send({ toState: PropertyState.Suspendido })
        .expect(200);
      expect(publicKeys()).toEqual([]);
      expect((await publicDetail(p.id)).status).toBe(404);
    });

    it('CP-4397 — un aviso vencido pierde las copias en la pasada periódica, y otra pasada no cambia nada', async () => {
      const p = await createProperty();
      await upload(p.id).expect(201);
      await publish(p.id, 'micrositio', 'Publicado', { expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
      expect(publicKeys()).toHaveLength(2);
      await rawPrisma().propertyListing.updateMany({ where: { propertyId: p.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      const first = await app.get(PublicMediaScheduler).syncAll();
      expect(first).toMatchObject({ removed: 2, published: 0, failed: 0, tenantsFailed: 0 });
      expect(publicKeys()).toEqual([]);
      expect(await app.get(PublicMediaScheduler).syncAll()).toMatchObject({ removed: 0, published: 0, failed: 0 });
    });

    it('CP-4397 — la pasada periódica también publica lo que quedó sin copia (un aviso vigente con fotos sin publicar)', async () => {
      const p = await createProperty();
      await upload(p.id).expect(201);
      // Un aviso cargado sin pasar por la API (importación, datos viejos): la pasada lo deja coherente.
      await rawPrisma().propertyListing.create({
        data: { tenantId: tenantA, propertyId: p.id, operationType: 'Alquiler', portal: 'micrositio', status: 'Publicado', publishedAt: new Date() },
      });
      expect(publicKeys()).toEqual([]);
      expect(await app.get(PublicMediaScheduler).syncAll()).toMatchObject({ published: 2 });
      expect(publicKeys()).toHaveLength(2);
    });

    it('CP-4398 — borrar una foto la da de baja (el archivo y su miniatura dejan de abrirse) y retira su copia pública', async () => {
      const p = await createProperty();
      const first = (await upload(p.id).expect(201)).body;
      const second = (await upload(p.id).expect(201)).body;
      await publish(p.id);
      expect(publicKeys()).toHaveLength(4);
      await http().delete(`/api/properties/${p.id}/media/${first.id}`).set(admin).expect(200);
      expect(publicKeys()).toHaveLength(2);
      await http().get(`/api/files/${first.fileId}`).set(admin).expect(404);
      await http().get(`/api/files/${second.fileId}?disposition=inline`).set(admin).expect(200);
      const gone = await rawPrisma().storedFile.findMany({ where: { id: { in: [first.fileId, first.thumbFileId] } } });
      expect(gone).toHaveLength(2);
      expect(gone.every((r) => r.deletedAt !== null && r.publicKey === null)).toBe(true);
      expect((await publicDetail(p.id).expect(200)).body.media).toHaveLength(1);
    });

    it('CP-4736 — borrar una foto la marca eliminada, la saca de la galería y de la ficha pública y deja el objeto cifrado; la portada pasa a la siguiente', async () => {
      const p = await createProperty();
      const first = (await upload(p.id).expect(201)).body;
      const second = (await upload(p.id).expect(201)).body;
      await publish(p.id);
      const antes = privateKeys().length;
      await http().delete(`/api/properties/${p.id}/media/${first.id}`).set(admin).expect(200);
      const fila = await rawPrisma().propertyMedia.findUniqueOrThrow({ where: { id: first.id } });
      expect(fila.deletedAt).toBeInstanceOf(Date);
      expect(fila.deletedById).toEqual(expect.any(String));
      expect(privateKeys()).toHaveLength(antes);
      const detalle = (await http().get(`/api/properties/${p.id}`).set(admin).expect(200)).body;
      expect(detalle.media.map((m: any) => m.id)).toEqual([second.id]);
      expect(detalle.media[0]).toMatchObject({ isPrimary: true, sortOrder: 0 });
      expect((await publicDetail(p.id).expect(200)).body.media).toHaveLength(1);
      await http().delete(`/api/properties/${p.id}/media/${first.id}`).set(admin).expect(404);
      expect(await rawPrisma().auditLog.count({ where: { action: 'DELETE', entity: 'PropertyMedia', entityId: first.id } })).toBe(1);
    });

    it('CP-4397 — una inmobiliaria dada de baja pierde sus copias públicas en la pasada periódica (DEF-778)', async () => {
      const p = await createProperty();
      await upload(p.id).expect(201);
      await publish(p.id);
      expect(publicKeys()).toHaveLength(2);
      await rawPrisma().tenant.update({ where: { id: tenantA }, data: { isActive: false } });
      expect(await app.get(PublicMediaScheduler).syncAll()).toMatchObject({ removed: 2, published: 0, failed: 0, tenantsFailed: 0 });
      expect(publicKeys()).toEqual([]);
      expect((await files(p.id)).every((r) => r.publicKey === null)).toBe(true);
    });

    it('CP-4398 — un archivo de foto sin su fila de negocio no se abre aunque siga vivo, y la baja de la foto da de baja el archivo en la misma transacción (DEF-779)', async () => {
      const p = await createProperty();
      const orphan = (await upload(p.id).expect(201)).body;
      await http().get(`/api/files/${orphan.fileId}?disposition=inline`).set(admin).expect(200);
      await rawPrisma().propertyMedia.deleteMany({ where: { id: orphan.id } });
      expect((await files(p.id)).every((r) => r.deletedAt === null)).toBe(true);
      await http().get(`/api/files/${orphan.fileId}`).set(admin).expect(404);
      await http().get(`/api/files/${orphan.fileId}?variant=thumb`).set(admin).expect(404);

      const kept = (await upload(p.id).expect(201)).body;
      await http().delete(`/api/properties/${p.id}/media/${kept.id}`).set(admin).expect(200);
      const gone = await rawPrisma().storedFile.findMany({ where: { id: { in: [kept.fileId, kept.thumbFileId] } } });
      expect(gone.every((r) => r.deletedAt !== null)).toBe(true);
      expect(await rawPrisma().sensitiveAccessLog.count({ where: { subjectId: kept.fileId, action: 'Delete' } })).toBe(1);
    });

    it('CP-4399 — eliminar la propiedad retira las copias y las fotos dejan de abrirse; restaurarla no las republica', async () => {
      const p = await createProperty();
      const { fileId } = (await upload(p.id).expect(201)).body;
      await publish(p.id);
      expect(publicKeys()).toHaveLength(2);
      await http().delete(`/api/properties/${p.id}`).set(admin).expect(200);
      expect(publicKeys()).toEqual([]);
      expect((await publicDetail(p.id)).status).toBe(404);
      await http().get(`/api/files/${fileId}`).set(admin).expect(404);

      await http().post(`/api/properties/${p.id}/restore`).set(admin).expect(200);
      expect(publicKeys()).toEqual([]);
      await http().get(`/api/files/${fileId}?disposition=inline`).set(admin).expect(200);
      await publish(p.id);
      expect(publicKeys()).toHaveLength(2);
    });

    it('CP-4400 — pausar lo no disponible de un tirón retira las copias de cada propiedad afectada', async () => {
      const p = await createProperty();
      await upload(p.id).expect(201);
      await publish(p.id);
      // Una operación que pasó a no disponible por un camino que no toca la propiedad (por ejemplo un contrato).
      await rawPrisma().propertyOperation.update({ where: { id: p.operationId }, data: { state: PropertyState.Alquilado } });
      expect(publicKeys()).toHaveLength(2);
      await http().post('/api/listings/pause-unavailable').set(admin).expect(201);
      expect(publicKeys()).toEqual([]);
    });

    it('CP-4401 — cada acción de publicar y retirar deja una fila Share o Unshare en el registro de accesos', async () => {
      const p = await createProperty();
      const { fileId } = (await upload(p.id).expect(201)).body;
      await publish(p.id);
      await publish(p.id, 'micrositio', 'Pausado');
      const log = await rawPrisma().sensitiveAccessLog.findMany({ where: { tenantId: tenantA, subjectId: fileId }, orderBy: { createdAt: 'asc' } });
      expect(log.map((r) => r.action)).toEqual(['Upload', 'Share', 'Unshare']);
      expect(log.slice(1).every((r) => r.outcome === 'Granted' && r.actorType === 'Staff')).toBe(true);
    });
  });

  describe('aislamiento y fotos anteriores', () => {
    it('CP-4402 — otra inmobiliaria no borra, reordena ni sincroniza las fotos de la primera, y su micrositio no las muestra', async () => {
      const p = await createProperty();
      const { id: mediaId } = (await upload(p.id).expect(201)).body;
      await publish(p.id);
      await http().delete(`/api/properties/${p.id}/media/${mediaId}`).set(adminB).expect(404);
      await http().patch(`/api/properties/${p.id}/media/reorder`).set(adminB).send({ mediaIds: [mediaId] }).expect(404);
      expect(publicKeys()).toHaveLength(2);
      await slugB(adminB, tenantB);
      expect((await publicDetail(p.id, 'inmobiliaria-b')).status).toBe(404);
      // Sincronizar desde el contexto de la otra no toca la primera.
      const result = await app.get(ClsService).run(async () => {
        app.get(TenantContextService).setTenantId(tenantB);
        return app.get(PublicMediaService).syncProperty(p.id);
      });
      expect(result).toEqual({ published: 0, removed: 0, failed: 0 });
      expect(publicKeys()).toHaveLength(2);
    });

    it('CP-4403 — una foto anterior al almacén (solo con su dirección) sigue viéndose en el micrositio de una propiedad publicada y convive con las nuevas', async () => {
      const p = await createProperty();
      await rawPrisma().propertyMedia.create({
        data: {
          tenantId: tenantA,
          propertyId: p.id,
          url: 'https://viejo.test/o.jpg',
          thumbnailUrl: 'https://viejo.test/t.jpg',
          mimeType: 'image/jpeg',
          sortOrder: 0,
          isPrimary: true,
        },
      });
      await upload(p.id).expect(201);
      await publish(p.id);
      const detail = (await publicDetail(p.id).expect(200)).body;
      expect(detail.media.map((m: { url: string }) => m.url)).toEqual(['https://viejo.test/o.jpg', expect.stringContaining(`${MEDIA_BASE}/m/`)]);
      // El personal ve las dos en su ficha.
      const staff = (await http().get(`/api/properties/${p.id}`).set(admin).expect(200)).body;
      expect(staff.media).toHaveLength(2);
      // Retirar el aviso saca la copia de la nueva; la anterior no tiene copia que retirar.
      await publish(p.id, 'micrositio', 'Pausado');
      expect(publicKeys()).toEqual([]);
    });

    it('CP-4404 — el aviso para copiar entrega la dirección pública solo de lo publicado; una foto privada se descarga por su archivo', async () => {
      const p = await createProperty();
      const { fileId } = (await upload(p.id).expect(201)).body;
      const privateAd = (await http().get(`/api/properties/${p.id}/ad-copy?portal=zonaprop`).set(admin).expect(200)).body;
      expect(privateAd.photos).toEqual([expect.objectContaining({ url: null, fileId, position: 1 })]);
      await publish(p.id, 'zonaprop');
      const publicAd = (await http().get(`/api/properties/${p.id}/ad-copy?portal=zonaprop`).set(admin).expect(200)).body;
      expect(publicAd.photos[0].url).toMatch(new RegExp(`^${MEDIA_BASE}/m/[0-9a-f-]{36}\\.jpg$`));
      expect(publicAd.photos[0].fileId).toBe(fileId);
    });
  });

  async function slugB(auth: { Authorization: string }, tenantId: string) {
    await http().patch(`/api/tenants/${tenantId}`).set(auth).send({ slug: 'inmobiliaria-b' }).expect(200);
  }
});
