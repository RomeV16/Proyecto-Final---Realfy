import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { MemoryObjectStorage } from '../storage/memory-object-storage.testing';
import { PublicMediaService, REQUEST_PUBLISH_CAP } from './public-media.service';

const NOW = new Date();
const PRIVATE_A = 'v1/t1/11111111-1111-4111-8111-111111111111';
const PRIVATE_T = 'v1/t1/22222222-2222-4222-8222-222222222222';

interface Row {
  id: string;
  tenantId: string;
  ownerType: string;
  ownerId: string;
  purpose: string;
  variant: string;
  status: string;
  deletedAt: Date | null;
  objectKey: string;
  storedSha256: string;
  dekWrapped: Uint8Array;
  publicKey: string | null;
  publishedAt?: Date | null;
}

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

function build(opts: { published?: boolean; deleted?: boolean; config?: Record<string, string> } = {}) {
  const storage = new MemoryObjectStorage();
  const sealedOriginal = Buffer.from('original-cifrado');
  const sealedThumb = Buffer.from('miniatura-cifrada');
  storage.objects.set(`private:${PRIVATE_A}`, { body: sealedOriginal, options: { contentType: 'application/octet-stream' } });
  storage.objects.set(`private:${PRIVATE_T}`, { body: sealedThumb, options: { contentType: 'application/octet-stream' } });
  const rows: Row[] = [
    { id: 'f1', variant: 'Original', objectKey: PRIVATE_A, storedSha256: sha(sealedOriginal) },
    { id: 'f2', variant: 'Miniatura', objectKey: PRIVATE_T, storedSha256: sha(sealedThumb) },
  ].map((r) => ({
    ...r,
    tenantId: 't1',
    ownerType: 'Property',
    ownerId: 'p1',
    purpose: 'PropertyPhoto',
    status: 'Listo',
    deletedAt: null,
    dekWrapped: new Uint8Array([1]),
    publicKey: null,
  }));
  const logs: Array<Record<string, unknown>> = [];
  const property = {
    deletedAt: opts.deleted ? NOW : null,
    operations: [{ operationType: 'Alquiler', state: 'Disponible' }],
    listings: opts.published === false ? [] : [{ operationType: 'Alquiler', status: 'Publicado', expiresAt: null }],
    media: [{ fileId: 'f1', thumbFileId: 'f2' }],
  };
  const client: any = {
    property: { findFirst: jest.fn(async () => property) },
    storedFile: {
      findMany: jest.fn(async () => rows),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const row = rows.find((r) => r.id === where.id && (where.publicKey === undefined || r.publicKey === where.publicKey));
        if (!row) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      }),
    },
    sensitiveAccessLog: { create: jest.fn(async ({ data }: any) => logs.push(data)) },
  };
  const crypto = { open: jest.fn(async (object: Buffer) => Buffer.from(`claro:${object.toString()}`)) };
  const tenantContext = { getTenantId: () => 't1', getUserId: () => 'u1' };
  const config = new ConfigService(opts.config ?? { PUBLIC_MEDIA_BASE_URL: 'https://media.realfy.test/' });
  const service = new PublicMediaService({ client } as never, tenantContext as never, crypto as never, config, storage);
  return { service, storage, rows, client, crypto, logs, property };
}

const publicObjects = (storage: MemoryObjectStorage) => [...storage.objects.keys()].filter((k) => k.startsWith('public:'));

describe('PublicMediaService', () => {
  it('CP-4381 — una propiedad publicada copia el original y la miniatura en claro al bucket público, con claves al azar y cabecera de caché', async () => {
    const { service, storage, rows, logs } = build();
    expect(await service.syncProperty('p1')).toEqual({ published: 2, removed: 0, failed: 0 });
    const keys = publicObjects(storage);
    expect(keys).toHaveLength(2);
    for (const key of keys) {
      expect(key).toMatch(/^public:m\/[0-9a-f-]{36}(-t)?\.jpg$/);
      expect(key).not.toContain('t1');
      expect(key).not.toContain('p1');
      expect(storage.objects.get(key)!.options).toEqual({ contentType: 'image/jpeg', cacheControl: 'public, max-age=3600' });
    }
    expect(rows[0].publicKey).toMatch(/^m\/[0-9a-f-]{36}\.jpg$/);
    expect(rows[1].publicKey).toMatch(/^m\/[0-9a-f-]{36}-t\.jpg$/);
    expect(storage.raw('public', rows[0].publicKey!)!.toString()).toBe('claro:original-cifrado');
    // El original privado sigue ahí, cifrado, y queda registrado quién lo publicó.
    expect(storage.raw('private', PRIVATE_A)!.toString()).toBe('original-cifrado');
    expect(logs).toEqual([expect.objectContaining({ action: 'Share', subjectId: 'f1', actorType: 'Staff', outcome: 'Granted' })]);
  });

  it('CP-4381 — es idempotente: una segunda pasada no cambia nada', async () => {
    const { service, storage, rows } = build();
    await service.syncProperty('p1');
    const keys = rows.map((r) => r.publicKey);
    expect(await service.syncProperty('p1')).toEqual({ published: 0, removed: 0, failed: 0 });
    expect(rows.map((r) => r.publicKey)).toEqual(keys);
    expect(publicObjects(storage)).toHaveLength(2);
  });

  it('CP-4381 — una propiedad no publicada no tiene copias públicas', async () => {
    const { service, storage, rows } = build({ published: false });
    expect(await service.syncProperty('p1')).toEqual({ published: 0, removed: 0, failed: 0 });
    expect(publicObjects(storage)).toEqual([]);
    expect(rows.every((r) => r.publicKey === null)).toBe(true);
  });

  it('CP-4381 — al dejar de estar publicada se borran las copias y la fila pierde la clave; al volver a publicar nace una clave nueva', async () => {
    const { service, storage, rows, property } = build();
    await service.syncProperty('p1');
    const before = rows.map((r) => r.publicKey);
    property.listings = [];
    expect(await service.syncProperty('p1')).toEqual({ published: 0, removed: 2, failed: 0 });
    expect(publicObjects(storage)).toEqual([]);
    expect(rows.every((r) => r.publicKey === null)).toBe(true);
    property.listings = [{ operationType: 'Alquiler', status: 'Publicado', expiresAt: null }];
    await service.syncProperty('p1');
    expect(rows.map((r) => r.publicKey)).not.toContainEqual(before[0]);
    expect(publicObjects(storage)).toHaveLength(2);
  });

  it('CP-4381 — una propiedad eliminada, una foto dada de baja o un archivo no listo no tienen copia pública', async () => {
    const eliminated = build({ deleted: true });
    expect(await eliminated.service.syncProperty('p1')).toEqual({ published: 0, removed: 0, failed: 0 });

    const photo = build();
    photo.rows[0].deletedAt = NOW;
    expect(await photo.service.syncProperty('p1')).toEqual({ published: 1, removed: 0, failed: 0 });
    expect(photo.rows[0].publicKey).toBeNull();

    const pending = build();
    pending.rows[1].status = 'Pendiente';
    await pending.service.syncProperty('p1');
    expect(pending.rows[1].publicKey).toBeNull();
  });

  it('CP-4381 — la copia de una foto dada de baja se retira aunque la propiedad siga publicada', async () => {
    const { service, rows, storage, property } = build();
    await service.syncProperty('p1');
    rows[0].deletedAt = NOW;
    property.media = [];
    expect(await service.syncProperty('p1')).toEqual({ published: 0, removed: 2, failed: 0 });
    expect(publicObjects(storage)).toEqual([]);
  });

  it('CP-4381 — si el borrado del bucket falla la fila conserva la clave y la próxima pasada lo reintenta', async () => {
    const { service, rows, storage, property } = build();
    await service.syncProperty('p1');
    property.listings = [];
    storage.failing = true;
    jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
    expect(await service.syncProperty('p1')).toEqual({ published: 0, removed: 0, failed: 2 });
    expect(rows.every((r) => r.publicKey !== null)).toBe(true);
    storage.failing = false;
    expect(await service.syncProperty('p1')).toEqual({ published: 0, removed: 2, failed: 0 });
    expect(rows.every((r) => r.publicKey === null)).toBe(true);
  });

  it('CP-4381 — un objeto manipulado no se publica: la integridad se verifica antes de descifrar', async () => {
    const { service, storage, rows, crypto } = build();
    storage.replace('private', PRIVATE_A, Buffer.from('otra-cosa'));
    jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
    const result = await service.syncProperty('p1');
    expect(result).toEqual({ published: 1, removed: 0, failed: 1 });
    expect(rows[0].publicKey).toBeNull();
    expect(crypto.open).toHaveBeenCalledTimes(1);
  });

  it('CP-4381 — si otro proceso ya publicó la foto mientras tanto, la copia sobrante se borra', async () => {
    const { service, storage, client, rows } = build();
    client.storedFile.updateMany.mockResolvedValueOnce({ count: 0 });
    const result = await service.syncProperty('p1');
    expect(result.published).toBe(1);
    expect(rows[0].publicKey).toBeNull();
    expect(publicObjects(storage)).toHaveLength(1);
  });

  it('CP-4381 — una pausa entre la subida y el reclamo no deja copias: tras reclamar se vuelve a leer el estado y se retiran (DEF-778)', async () => {
    const { service, storage, rows, client, property, logs } = build();
    const original = client.storedFile.updateMany.getMockImplementation()!;
    // Cuando A reclama la primera clave, otro usuario pausa el aviso: la relectura ya ve «no publicada».
    client.storedFile.updateMany.mockImplementation(async (args: any) => {
      property.listings = [];
      return original(args);
    });
    const result = await service.syncProperty('p1');
    expect(result).toEqual({ published: 0, removed: 2, failed: 0 });
    expect(rows.every((r) => r.publicKey === null)).toBe(true);
    expect(publicObjects(storage)).toEqual([]);
    expect(logs.map((l) => l.action)).toEqual(['Share', 'Unshare']);
  });

  it('CP-4381 — si el reclamo de la clave lanza después de subir, el objeto público subido se borra (DEF-778)', async () => {
    const { service, storage, rows, client } = build();
    client.storedFile.updateMany.mockRejectedValueOnce(new Error('base caída'));
    jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
    const result = await service.syncProperty('p1');
    expect(result).toMatchObject({ published: 1, failed: 1 });
    expect(rows[0].publicKey).toBeNull();
    expect(publicObjects(storage)).toHaveLength(1);
  });

  it('CP-4381 — por pedido se copian a lo sumo REQUEST_PUBLISH_CAP fotos; el resto queda para la pasada periódica (DEF-778)', async () => {
    const { service, rows } = build();
    for (let i = 3; i <= 80; i++) rows.push({ ...rows[0], id: `f${i}`, publicKey: null });
    const property = (service as any).prisma.client.property;
    property.findFirst.mockImplementation(async () => ({
      deletedAt: null,
      operations: [{ operationType: 'Alquiler', state: 'Disponible' }],
      listings: [{ operationType: 'Alquiler', status: 'Publicado', expiresAt: null }],
      media: rows.map((r) => ({ fileId: r.id, thumbFileId: null })),
    }));
    jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
    expect(REQUEST_PUBLISH_CAP).toBe(30);
    await service.syncPropertyQuietly('p1');
    expect(rows.filter((r) => r.publicKey !== null)).toHaveLength(30);
    // La pasada periódica no tiene tope.
    const sweep = await service.syncProperty('p1');
    expect(sweep.published).toBe(50);
    expect(rows.every((r) => r.publicKey !== null)).toBe(true);
  });

  it('CP-4397 — syncTenant en modo solo retiro (inmobiliaria dada de baja) retira las copias aunque haya avisos vigentes y no publica nada (DEF-778)', async () => {
    const { service, client, rows, storage } = build();
    await service.syncProperty('p1');
    expect(publicObjects(storage)).toHaveLength(2);
    client.storedFile.findMany.mockImplementation(async (args: any) =>
      args.distinct ? [{ ownerId: 'p1' }] : rows,
    );
    client.propertyListing = { findMany: jest.fn(async () => [{ propertyId: 'p9' }]) };
    expect(await service.syncTenant({ removeOnly: true })).toEqual({ published: 0, removed: 2, failed: 0 });
    expect(client.propertyListing.findMany).not.toHaveBeenCalled();
    expect(publicObjects(storage)).toEqual([]);
    expect(rows.every((r) => r.publicKey === null)).toBe(true);
  });

  it('CP-4381 — syncPropertyQuietly no propaga errores', async () => {
    const { service, client } = build();
    client.property.findFirst.mockRejectedValueOnce(new Error('base caída'));
    jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
    await expect(service.syncPropertyQuietly('p1')).resolves.toBeUndefined();
  });

  describe('publicUrl', () => {
    it('CP-4383 — usa PUBLIC_MEDIA_BASE_URL sin barra final', () => {
      const { service } = build();
      expect(service.publicUrl('m/abc.jpg')).toBe('https://media.realfy.test/m/abc.jpg');
    });
    it('CP-4383 — sin esa variable usa el bucket público del propio almacenamiento', () => {
      const { service } = build({ config: { S3_ENDPOINT: 'http://storage:9000/', S3_PUBLIC_BUCKET: 'realfy-public' } });
      expect(service.publicUrl('m/abc.jpg')).toBe('http://storage:9000/realfy-public/m/abc.jpg');
    });
    it('CP-4383 — sin clave o sin de dónde armarla no hay dirección', () => {
      expect(build().service.publicUrl(null)).toBeNull();
      expect(build({ config: {} }).service.publicUrl('m/abc.jpg')).toBeNull();
    });
  });

  it('CP-4383 — syncTenant recorre las propiedades con copias y las de avisos vigentes, sin repetir', async () => {
    const { service, client } = build();
    client.storedFile.findMany.mockResolvedValueOnce([{ ownerId: 'p2' }, { ownerId: 'p1' }]);
    client.propertyListing = { findMany: jest.fn(async () => [{ propertyId: 'p1' }, { propertyId: 'p3' }]) };
    const sync = jest.spyOn(service, 'syncProperty').mockResolvedValue({ published: 1, removed: 2, failed: 0 });
    expect(await service.syncTenant()).toEqual({ published: 3, removed: 6, failed: 0 });
    expect(sync.mock.calls.map((c) => c[0])).toEqual(['p1', 'p2', 'p3']);
  });
});
