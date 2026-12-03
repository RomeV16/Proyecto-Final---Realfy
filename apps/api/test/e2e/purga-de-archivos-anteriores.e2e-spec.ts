import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import sharp from 'sharp';
import request from 'supertest';
import { PropertyType } from '@realfy/shared';
import { AccessLogService } from '../../src/common/files/access-log.service';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { LegacyBucket } from '../../src/common/storage/legacy-bucket';
import { runDecryptCommand, runPurgeCommand } from '../../src/operations/files-ops.cli';
import { rawPrisma } from '../helpers/raw-prisma';
import { cleanDatabase, registerUser, setupTestApp, teardownTestApp, testObjectStorage } from '../helpers/test-utils';

const PASSWORD = 'Password123!';
/** El nombre de la base de la prueba, el mismo que `--env-check` lee de `DATABASE_URL` (en el CI y en cada máquina cambia). */
const BASE = new URL(process.env.DATABASE_URL ?? 'postgresql://localhost/realfy_e2e').pathname.slice(1);

const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(Buffer.from(c)));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

/**
 * Purga de los originales en claro del bucket anterior (S9): de punta a punta con la base real, el almacenamiento
 * privado en memoria y un bucket anterior en memoria. Los archivos son los que sube la aplicación; lo que simula a S8
 * es la clave anotada en `legacyObjectKey` y el objeto en claro que sigue en el bucket anterior.
 */
describe('Purga de los originales en claro anteriores al almacén cifrado (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let bucket: LegacyBucket;
  let jpeg: Buffer;
  let tmp: string;

  /** El bucket anterior: clave -> contenido en claro. */
  const legacy = new Map<string, Buffer>();
  const spies: jest.SpyInstance[] = [];
  let deleteSpy: jest.SpyInstance;

  let tenantId = '';
  let admin: { Authorization: string };
  let personId = '';
  let propertyId = '';
  const http = () => request(app.getHttpServer());

  /** Corre un comando y devuelve el código y lo que imprimió. */
  async function purgeCmd(...args: string[]) {
    let out = '';
    const code = await runPurgeCommand(app, args, (t) => (out += t));
    return { code, out };
  }
  const report = (out: string) => JSON.parse(out);
  /** `--base` y `--huella-base` de la base conectada, como los copia quien opera desde `--env-check`. */
  async function guard(): Promise<string[]> {
    const env = report((await purgeCmd('--env-check', '--json')).out);
    return ['--base', env.base, '--huella-base', env.huellaBase];
  }
  /** El borrado como lo corre quien opera: primero en seco para saber cuántos archivos, después con `--confirm`. */
  async function purge(...extra: string[]) {
    const dry = await purgeCmd('--min-age', '0', ...extra, '--json');
    return purgeCmd(...(await guard()), '--operator', 'operadora', '--min-age', '0', '--confirm', String(report(dry.out).verificadas), ...extra, '--json');
  }

  beforeAll(async () => {
    process.env.S3_ENDPOINT = 'http://localhost:9000';
    ({ app, prisma } = await setupTestApp());
    bucket = app.get(LegacyBucket);
    deleteSpy = jest.spyOn(bucket, 'delete').mockImplementation(async (key: string) => {
      legacy.delete(key);
    });
    spies.push(jest.spyOn(bucket, 'exists').mockImplementation(async (key: string) => legacy.has(key)), deleteSpy);
    jpeg = await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 200, g: 120, b: 40 } } }).jpeg().toBuffer();
    tmp = mkdtempSync(join(tmpdir(), 'realfy-s9-'));
    process.env.FILES_RECOVERY_DIR = tmp;
  }, 120000);

  afterAll(async () => {
    spies.forEach((s) => s.mockRestore());
    rmSync(tmp, { recursive: true, force: true });
    await cleanDatabase(prisma);
    delete process.env.S3_ENDPOINT;
    delete process.env.FILES_RECOVERY_DIR;
    await teardownTestApp();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    testObjectStorage.objects.clear();
    legacy.clear();
    const a = await registerUser(app, { email: 'admin@purga.test', password: PASSWORD, firstName: 'Ada', lastName: 'Purga' });
    tenantId = a.user.tenantId;
    admin = { Authorization: `Bearer ${a.accessToken}` };
    personId = (await http().post('/api/persons').set(admin).send({ firstName: 'Juan', lastName: 'Pérez', email: 'juan@purga.test' }).expect(201)).body.id;
    propertyId = (
      await http()
        .post('/api/properties')
        .set(admin)
        .send({ title: 'Depto', type: PropertyType.Departamento, city: 'Córdoba', province: 'Córdoba', price: 1000, currency: 'ARS' })
        .expect(201)
    ).body.id;
  });

  const files = () => rawPrisma().storedFile.findMany({ orderBy: { createdAt: 'asc' } });
  const download = (fileId: string) => http().get(`/api/files/${fileId}`).set(admin).buffer(true).parse(binary);
  const purgeLogs = () => rawPrisma().sensitiveAccessLog.findMany({ where: { tenantId, action: 'Purge' }, orderBy: { createdAt: 'asc' } });

  /** Un documento de persona que la aplicación guardó cifrado y cuyo original en claro S8 dejó anotado y sigue en el bucket anterior. */
  async function legacyDocument(folder = 'd1', key = `${tenantId}/persons/${personId}/${folder}/original.jpg`) {
    const res = await http().post(`/api/persons/${personId}/documents`).set(admin).field('kind', 'DniFrente').attach('file', jpeg, { filename: 'dni.jpg', contentType: 'image/jpeg' }).expect(201);
    await rawPrisma().storedFile.update({ where: { id: res.body.fileId }, data: { legacyObjectKey: key } });
    legacy.set(key, jpeg);
    legacy.set(key.replace('/original.jpg', '/thumb.jpg'), await sharp(jpeg).resize(100).jpeg().toBuffer());
    return res.body.fileId as string;
  }
  /** Una foto de propiedad: lo mismo, con su miniatura hermana. */
  async function legacyPhoto() {
    const res = await http().post(`/api/properties/${propertyId}/media`).set(admin).attach('file', jpeg, { filename: 'foto.jpg', contentType: 'image/jpeg' }).expect(201);
    const key = `${tenantId}/properties/${propertyId}/f1/original.jpg`;
    await rawPrisma().storedFile.update({ where: { id: res.body.fileId }, data: { legacyObjectKey: key } });
    legacy.set(key, jpeg);
    legacy.set(`${tenantId}/properties/${propertyId}/f1/thumb.jpg`, await sharp(jpeg).resize(200).jpeg().toBuffer());
    return res.body.fileId as string;
  }

  it('CP-4830 — --env-check muestra la base, los buckets y la clave y no toca nada', async () => {
    await legacyDocument();
    const res = await purgeCmd('--env-check', '--json');
    expect(res.code).toBe(0);
    const env = report(res.out);
    expect(env).toMatchObject({ base: BASE, bucketAnterior: 'realfy-media', bucketPrivado: 'realfy-files', bucketPublico: 'realfy-public', claveActiva: 1, listo: true });
    expect(env.huellaBase).toMatch(/^[0-9a-f]{12}$/);
    expect(env.huellaActiva).toMatch(/^[0-9a-f]{16}$/);
    expect(legacy.size).toBe(2);
    expect(await purgeLogs()).toHaveLength(0);
  });

  it('CP-4831 — sin --confirm es una pasada en seco: verifica cada archivo cifrado, cuenta lo que borraría y no toca nada', async () => {
    await legacyDocument();
    await legacyPhoto();
    const res = await purgeCmd('--min-age', '0', '--json');
    expect(res.code).toBe(0);
    expect(report(res.out)).toMatchObject({ dryRun: true, verificadas: 2, objetosBorrados: 4, yaBorradas: 0, recientes: 0, errores: 0 });
    expect(legacy.size).toBe(4);
    expect(await purgeLogs()).toHaveLength(0);
    expect((await files()).filter((f) => f.legacyObjectKey)).toHaveLength(2);
  });

  it('CP-4832 — con la confirmación borra el original y la miniatura hermana, anota una fila Purge por objeto y deja el archivo cifrado abriéndose', async () => {
    const docId = await legacyDocument();
    const photoId = await legacyPhoto();
    const res = await purge();
    expect(res.code).toBe(0);
    expect(report(res.out)).toMatchObject({ dryRun: false, verificadas: 2, objetosBorrados: 4, errores: 0 });
    expect(legacy.size).toBe(0);
    expect((await files()).filter((f) => f.legacyObjectKey)).toHaveLength(0);
    const logs = await purgeLogs();
    expect(logs).toHaveLength(4);
    expect(logs.every((l) => l.actorType === 'Operator' && l.actorId === 'operadora' && l.outcome === 'Granted')).toBe(true);
    expect((await download(docId)).status).toBe(200);
    expect((await download(photoId)).status).toBe(200);
  });

  it('CP-4833 — sin la base y la huella correctas, sin operador o con una cantidad que no coincide no borra nada', async () => {
    await legacyDocument();
    expect((await purgeCmd('--confirm', '1')).code).toBe(2);
    expect((await purgeCmd('--confirm', '1', ...(await guard()))).code).toBe(2);
    const withOperator = [...(await guard()), '--operator', 'operadora', '--min-age', '0'];
    expect((await purgeCmd('--confirm', '5', ...withOperator)).code).toBe(2);
    expect((await purgeCmd('--confirm', '1', '--base', 'otra', '--huella-base', 'x', '--operator', 'operadora', '--min-age', '0')).code).toBe(2);
    expect(legacy.size).toBe(2);
    expect(await purgeLogs()).toHaveLength(0);
  });

  it('CP-4834 — la edad mínima frena el borrado apurado: un archivo cifrado reciente no se toca', async () => {
    await legacyDocument();
    const dry = await purgeCmd('--json');
    expect(report(dry.out)).toMatchObject({ verificadas: 0, recientes: 1 });
    const early = await purgeCmd(...(await guard()), '--operator', 'operadora', '--confirm', '0', '--json');
    expect(early.code).toBe(0);
    expect(legacy.size).toBe(2);
    // Con la edad cumplida (se envejece el archivo) sí se borra.
    await rawPrisma().storedFile.updateMany({ data: { createdAt: new Date(Date.now() - 8 * 24 * 3600 * 1000) } });
    const aged = await purgeCmd(...(await guard()), '--operator', 'operadora', '--confirm', '1', '--json');
    expect(aged.code).toBe(0);
    expect(legacy.size).toBe(0);
  });

  it('CP-4835 — un archivo cifrado que no verifica no deja borrar su original, y los demás sí', async () => {
    const docId = await legacyDocument();
    await legacyPhoto();
    const bad = await rawPrisma().storedFile.findFirstOrThrow({ where: { id: docId } });
    const tampered = Buffer.from(testObjectStorage.raw('private', bad.objectKey)!);
    tampered[tampered.length - 1] ^= 0xff;
    testObjectStorage.replace('private', bad.objectKey, tampered);
    const res = await purge();
    expect(res.code).toBe(1);
    const out = report(res.out);
    expect(out).toMatchObject({ verificadas: 1, objetosBorrados: 2, errores: 1 });
    expect(out.detalle).toEqual([{ id: docId, codigo: 'STORED_HASH_MISMATCH' }]);
    expect(legacy.has(`${tenantId}/persons/${personId}/d1/original.jpg`)).toBe(true);
    expect(legacy.has(`${tenantId}/properties/${propertyId}/f1/original.jpg`)).toBe(false);
    expect((await rawPrisma().storedFile.findFirstOrThrow({ where: { id: docId } })).legacyObjectKey).not.toBeNull();
  });

  it('CP-4836 — una segunda corrida es inofensiva; si el objeto ya no estaba se cuenta y se quita la anotación', async () => {
    await legacyDocument();
    expect((await purge()).code).toBe(0);
    const second = await purge();
    expect(second.code).toBe(0);
    expect(report(second.out)).toMatchObject({ verificadas: 0, objetosBorrados: 0, yaBorradas: 0, errores: 0 });
    // Un objeto que alguien ya había borrado a mano: la anotación se limpia sin tocar nada más.
    const docId = await legacyDocument('d2');
    legacy.clear();
    const third = await purge();
    expect(report(third.out)).toMatchObject({ verificadas: 0, objetosBorrados: 0, yaBorradas: 1, errores: 0 });
    expect((await rawPrisma().storedFile.findFirstOrThrow({ where: { id: docId } })).legacyObjectKey).toBeNull();
    expect(await purgeLogs()).toHaveLength(2);
  });

  it('CP-4837 — una clave de otra inmobiliaria o con segmentos raros se informa y no se borra', async () => {
    const docId = await legacyDocument('d1', 'otra-inmobiliaria/persons/p/d1/original.jpg');
    const res = await purgeCmd('--min-age', '0', '--json');
    expect(report(res.out)).toMatchObject({ verificadas: 0, errores: 1 });
    expect(report(res.out).detalle).toEqual([{ id: docId, codigo: 'LEGACY_KEY_FOREIGN_TENANT' }]);
    expect(res.code).toBe(1);
    expect(legacy.size).toBe(2);
  });

  it('CP-4838 — la intención queda registrada antes de borrar: si el borrado falla queda además la rechazada, y si no se puede registrar no se borra', async () => {
    await legacyDocument();
    deleteSpy.mockRejectedValueOnce(new Error('boom'));
    const res = await purge();
    expect(res.code).toBe(1);
    expect((await purgeLogs()).map((r) => [r.outcome, r.reason])).toEqual([['Granted', null], ['Denied', 'STORAGE']]);
    expect(legacy.size).toBe(2);
    expect((await files()).filter((f) => f.legacyObjectKey)).toHaveLength(1);
    const noLog = jest.spyOn(app.get(AccessLogService), 'record').mockRejectedValue(new Error('sin registro'));
    try {
      expect((await purge()).code).toBe(1);
    } finally {
      noLog.mockRestore();
    }
    expect(legacy.size).toBe(2);
  });

  it('CP-4839 — el original en claro de un archivo dado de baja también se purga', async () => {
    const docId = await legacyDocument();
    await rawPrisma().storedFile.update({ where: { id: docId }, data: { deletedAt: new Date() } });
    const res = await purge();
    expect(res.code).toBe(0);
    expect(report(res.out)).toMatchObject({ verificadas: 1, objetosBorrados: 2, errores: 0 });
    expect(legacy.size).toBe(0);
  });

  it('CP-4840 — --tenant acota la purga a una inmobiliaria', async () => {
    await legacyDocument();
    await rawPrisma().tenant.update({ where: { id: tenantId }, data: { slug: 'inmo-purga' } });
    const other = await purgeCmd('--min-age', '0', '--tenant', 'no-existe', '--json');
    expect(other.code).toBe(2);
    expect(other.out.trim()).toBe('TENANT_NOT_FOUND');
    const mine = await purgeCmd('--min-age', '0', '--tenant', 'inmo-purga', '--json');
    expect(report(mine.out)).toMatchObject({ verificadas: 1 });
  });

  describe('ops:decrypt-file', () => {
    async function migratedFile() {
      return legacyDocument();
    }
    async function decrypt(...args: string[]) {
      let out = '';
      const code = await runDecryptCommand(app, args, (t) => (out += t));
      return { code, out };
    }

    it('CP-4693 — descifra al destino con permiso 0600, deja una fila Operator y entrega el contenido original', async () => {
      const fileId = await migratedFile();
      const out = join(tmp, 'recuperado.jpg');
      const res = await decrypt('--file', fileId, '--out', out, '--confirm', fileId, '--operator', 'operadora');
      expect(res.code).toBe(0);
      expect(readFileSync(out).equals((await download(fileId)).body)).toBe(true);
      expect(statSync(out).mode & 0o777).toBe(0o600);
      const rows = await rawPrisma().sensitiveAccessLog.findMany({ where: { subjectId: fileId, actorType: 'Operator' } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ action: 'Download', outcome: 'Granted', actorId: 'operadora', tenantId });
      expect(res.out).not.toContain('dni');
    });

    it('CP-4694 — sin confirmación explícita, sin quién lo pide o hacia un destino existente no descifra ni registra nada', async () => {
      const fileId = await migratedFile();
      const out = join(tmp, 'no.pdf');
      const base = ['--file', fileId, '--out', out];
      expect((await decrypt(...base, '--operator', 'operadora')).code).toBe(2);
      expect((await decrypt(...base, '--confirm', '00000000-0000-4000-8000-000000000000', '--operator', 'operadora')).code).toBe(2);
      expect((await decrypt(...base, '--confirm', fileId)).code).toBe(2);
      expect(existsSync(out)).toBe(false);
      const taken = join(tmp, 'existe.pdf');
      writeFileSync(taken, 'previo');
      expect((await decrypt('--file', fileId, '--out', taken, '--confirm', fileId, '--operator', 'operadora')).code).toBe(2);
      expect(readFileSync(taken, 'utf8')).toBe('previo');
      expect(await rawPrisma().sensitiveAccessLog.count({ where: { tenantId, actorType: 'Operator' } })).toBe(0);
    });

    it('CP-4695 — un objeto alterado no se entrega: queda una fila Denied y no se deja el archivo', async () => {
      const fileId = await migratedFile();
      const stored = await rawPrisma().storedFile.findFirstOrThrow({ where: { id: fileId } });
      const tampered = Buffer.from(testObjectStorage.raw('private', stored.objectKey)!);
      tampered[20] ^= 0xff;
      testObjectStorage.replace('private', stored.objectKey, tampered);
      const out = join(tmp, 'alterado.pdf');
      const res = await decrypt('--file', fileId, '--out', out, '--confirm', fileId, '--operator', 'operadora');
      expect(res.code).toBe(1);
      expect(existsSync(out)).toBe(false);
      const rows = await rawPrisma().sensitiveAccessLog.findMany({ where: { subjectId: fileId, actorType: 'Operator' } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ outcome: 'Denied', reason: 'DECRYPT_FAILED' });
    });

    it('CP-4694 — el destino solo puede ser un archivo directo del directorio de recuperación', async () => {
      const fileId = await migratedFile();
      const base = ['--file', fileId, '--confirm', fileId, '--operator', 'operadora'];
      for (const out of ['relativo.pdf', '/etc/realfy-recuperado.pdf', join(tmp, 'sub', 'x.pdf'), `${tmp}/../escape.pdf`, `${tmp}/./raro.pdf`]) {
        expect((await decrypt('--out', out, ...base)).code).toBe(2);
      }
      expect(existsSync(join(tmp, 'sub'))).toBe(false);
      expect(await rawPrisma().sensitiveAccessLog.count({ where: { tenantId, actorType: 'Operator' } })).toBe(0);
    });
  });
});
