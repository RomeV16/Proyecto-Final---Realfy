import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import sharp from 'sharp';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { openFile } from '../../src/common/file-crypto/envelope';
import { MemoryKeyCheckStore, keyEnv, testMasterKey } from '../../src/common/file-crypto/file-crypto.testing';
import { Keyring } from '../../src/common/file-crypto/keyring';
import { KEY_VERSIONS_IN_USE, KeyringService } from '../../src/common/file-crypto/keyring.service';
import { OBJECT_STORAGE } from '../../src/common/storage/object-storage';
import { runRewrapCommand } from '../../src/operations/files-ops.cli';
import { rawPrisma } from '../helpers/raw-prisma';
import { cleanDatabase, registerUser, testObjectStorage } from '../helpers/test-utils';

const K1 = testMasterKey('s8-v1');
const K2 = testMasterKey('s8-v2');

/**
 * Nueva envoltura de las claves de datos (S8): archivos guardados con la versión 1 pasan a la 2 sin tocar ningún objeto
 * del almacenamiento y, con solo la versión 2 en el anillo, se abren. Dos instancias de la API contra la misma base:
 * la de antes (V1 activa) y la de después (V1 y V2, V2 activa).
 */
describe('ops:rewrap — nueva envoltura de las claves de datos (e2e)', () => {
  const store = new MemoryKeyCheckStore();
  const apps: INestApplication[] = [];
  let before: INestApplication;
  let after: INestApplication;
  let tenantId = '';
  let admin: { Authorization: string };
  const fileIds: string[] = [];

  async function instance(versions: Record<number, Buffer>, active: number): Promise<INestApplication> {
    const env = keyEnv(versions, active);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OBJECT_STORAGE)
      .useValue(testObjectStorage)
      .overrideProvider(KeyringService)
      .useFactory({
        factory: (inUse: any) => new KeyringService(store, env, inUse),
        inject: [KEY_VERSIONS_IN_USE],
      })
      .compile();
    const app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    apps.push(app);
    return app;
  }

  async function rewrap(app: INestApplication, ...args: string[]) {
    let out = '';
    const code = await runRewrapCommand(app, args, (t) => (out += t));
    return { code, out };
  }

  const stored = () => rawPrisma().storedFile.findMany({ orderBy: { id: 'asc' } });
  const versionOf = (envelope: Uint8Array) => Buffer.from(envelope).readUInt16BE(5);

  beforeAll(async () => {
    before = await instance({ 1: K1 }, 1);
    await cleanDatabase();
    testObjectStorage.objects.clear();
    const a = await registerUser(before, { email: 'admin@envoltura.test', password: 'Password123!', firstName: 'Ada', lastName: 'Clave' });
    tenantId = a.user.tenantId;
    admin = { Authorization: `Bearer ${a.accessToken}` };
    const person = (await request(before.getHttpServer()).post('/api/persons').set(admin).send({ firstName: 'Ana', lastName: 'Gómez', email: 'ana@envoltura.test' }).expect(201)).body.id;
    const jpeg = await sharp({ create: { width: 200, height: 100, channels: 3, background: '#445566' } }).jpeg().toBuffer();
    for (let i = 0; i < 3; i++) {
      const res = await request(before.getHttpServer())
        .post(`/api/persons/${person}/documents`)
        .set(admin)
        .field('kind', 'Otro')
        .attach('file', jpeg, { filename: `d${i}.jpg`, contentType: 'image/jpeg' })
        .expect(201);
      fileIds.push(res.body.fileId);
    }
    await before.close();
    apps.pop();
  }, 180000);

  afterAll(async () => {
    for (const app of apps) await app.close();
    await cleanDatabase();
    testObjectStorage.objects.clear();
  });

  it('CP-4696 — antes de rotar, las claves están envueltas con la versión 1; con la 2 activa, rewrap las pasa a la 2 y verifica', async () => {
    expect((await stored()).map((f) => versionOf(f.dekWrapped))).toEqual([1, 1, 1]);
    const objects = new Map([...testObjectStorage.objects].map(([k, v]) => [k, Buffer.from(v.body)]));

    after = await instance({ 1: K1, 2: K2 }, 2);
    const dry = await rewrap(after, '--from-version', '1', '--to-version', '2', '--dry-run', '--json');
    expect(dry.code).toBe(0);
    expect(JSON.parse(dry.out)).toMatchObject({ dryRun: true, encontrados: 3, reenvueltos: 0, restantes: 3 });
    expect((await stored()).map((f) => versionOf(f.dekWrapped))).toEqual([1, 1, 1]);

    const res = await rewrap(after, '--from-version', '1', '--to-version', '2', '--operator', 'operadora', '--batch', '2', '--json');
    expect(res.code).toBe(0);
    expect(JSON.parse(res.out)).toMatchObject({ encontrados: 3, reenvueltos: 3, conflictos: 0, errores: 0, restantes: 0 });
    expect((await stored()).map((f) => versionOf(f.dekWrapped))).toEqual([2, 2, 2]);
    // Ningún objeto del almacenamiento cambió.
    for (const [key, body] of objects) expect(testObjectStorage.raw(key.startsWith('private:') ? 'private' : 'public', key.replace(/^(private|public):/, ''))!.equals(body)).toBe(true);
    // Una fila `Rewrap` de operador por archivo.
    const log = await rawPrisma().sensitiveAccessLog.findMany({ where: { tenantId, action: 'Rewrap' } });
    expect(log).toHaveLength(3);
    expect(log.every((r) => r.actorType === 'Operator' && r.actorId === 'operadora')).toBe(true);
    // La aplicación sigue abriendo los archivos.
    await request(after.getHttpServer()).get(`/api/files/${fileIds[0]}`).set(admin).expect(200);
  }, 120000);

  it('CP-4697 — con solo la versión 2 en el anillo todo se abre; con solo la 1, ya no', async () => {
    const onlyV2 = new Keyring(new Map([[2, Buffer.from(K2)]]), 2);
    const onlyV1 = new Keyring(new Map([[1, Buffer.from(K1)]]), 1);
    const source = (ring: Keyring, active: number) => ({ activeVersion: () => active, fileKey: (v: number) => ring.subkey(v, 'files')! });
    for (const file of await stored()) {
      const object = testObjectStorage.raw('private', file.objectKey)!;
      const ctx = { tenantId: file.tenantId, fileId: file.id, purpose: file.purpose, variant: file.variant, ownerType: file.ownerType, ownerId: file.ownerId };
      expect(openFile(object, file.dekWrapped, ctx, source(onlyV2, 2)).length).toBe(file.sizeBytes);
      expect(() => openFile(object, file.dekWrapped, ctx, source(onlyV1, 1))).toThrow();
    }
    onlyV2.destroy();
    onlyV1.destroy();
  });

  it('CP-4698 — una segunda corrida no cambia nada; el destino tiene que ser la versión activa y la de origen estar configurada', async () => {
    const again = await rewrap(after, '--from-version', '1', '--to-version', '2', '--operator', 'operadora', '--json');
    expect(again.code).toBe(0);
    expect(JSON.parse(again.out)).toMatchObject({ encontrados: 0, reenvueltos: 0, restantes: 0 });
    expect(await rawPrisma().sensitiveAccessLog.count({ where: { tenantId, action: 'Rewrap' } })).toBe(3);
    // Destino que no es el activo, mismo origen y destino, origen sin clave, sin operador: no hacen nada.
    expect((await rewrap(after, '--from-version', '2', '--to-version', '1', '--operator', 'x')).out).toContain('TARGET_NOT_ACTIVE');
    expect((await rewrap(after, '--from-version', '2', '--to-version', '2', '--operator', 'x')).out).toContain('SAME_VERSION');
    expect((await rewrap(after, '--from-version', '7', '--to-version', '2', '--operator', 'x')).out).toContain('SOURCE_KEY_MISSING');
    expect((await rewrap(after, '--from-version', '1', '--to-version', '2')).code).toBe(2);
    expect((await rewrap(after, '--from-version', '1')).code).toBe(2);
    expect((await stored()).map((f) => versionOf(f.dekWrapped))).toEqual([2, 2, 2]);
  });

  it('CP-4699 — un archivo cuyo objeto se alteró no se da por verificado y queda informado, sin frenar al resto', async () => {
    const [first] = await stored();
    // Se lleva uno de vuelta a la versión 1 con la clave del anillo anterior para que haya algo que rotar.
    const ring = new Keyring(new Map([[1, Buffer.from(K1)], [2, Buffer.from(K2)]]), 1);
    const { rewrapEnvelope } = await import('../../src/common/file-crypto/envelope');
    const ctx = { tenantId: first.tenantId, fileId: first.id, purpose: first.purpose, variant: first.variant, ownerType: first.ownerType, ownerId: first.ownerId };
    const back = rewrapEnvelope(first.dekWrapped, ctx, { activeVersion: () => 1, fileKey: (v: number) => ring.subkey(v, 'files')! });
    ring.destroy();
    await rawPrisma().storedFile.update({ where: { id: first.id }, data: { dekWrapped: new Uint8Array(back.envelope) } });
    const object = Buffer.from(testObjectStorage.raw('private', first.objectKey)!);
    object[object.length - 1] ^= 0xff;
    testObjectStorage.replace('private', first.objectKey, object);

    const res = await rewrap(after, '--from-version', '1', '--to-version', '2', '--operator', 'operadora', '--json');
    expect(res.code).toBe(1);
    expect(JSON.parse(res.out)).toMatchObject({ encontrados: 1, errores: 1 });
    expect(JSON.parse(res.out).detalle[0].id).toBe(first.id);
  });
});
