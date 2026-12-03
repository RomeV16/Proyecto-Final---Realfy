import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import sharp from 'sharp';
import request from 'supertest';
import { PropertyOperationType, PropertyState, PropertyType } from '@realfy/shared';
import { AccessLogService } from '../../src/common/files/access-log.service';
import { PublicMediaService } from '../../src/common/files/public-media.service';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { S3Service } from '../../src/common/media/s3.service';
import { buildLibroIvaExcel } from '../../src/modules/invoices/libro-iva.builder';
import { plainPdf } from '../../src/common/files/pdf-samples.testing';
import { runDecryptCommand, runMigrateCommand } from '../../src/operations/files-ops.cli';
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
 * Migración de los archivos anteriores al almacén cifrado (S8): de punta a punta con la base real, el almacenamiento
 * privado en memoria y un bucket anterior en memoria con objetos en claro de cada clase.
 */
describe('Migración de los archivos anteriores al almacén cifrado (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let s3: S3Service;
  let jpeg: Buffer;
  let png: Buffer;
  let pdf: Buffer;
  let xlsx: Buffer;
  let tmp: string;

  /** El bucket anterior: clave -> contenido en claro. */
  const legacy = new Map<string, Buffer>();
  const spies: jest.SpyInstance[] = [];

  let tenantId = '';
  let admin: { Authorization: string };
  let personId = '';
  let propertyId = '';
  let publishedId = '';
  let ticketId = '';
  const http = () => request(app.getHttpServer());

  /** Corre un comando y devuelve el código y lo que imprimió. */
  async function migrate(...args: string[]) {
    let out = '';
    const code = await runMigrateCommand(app, args, (t) => (out += t));
    return { code, out };
  }
  const report = (out: string) => JSON.parse(out);
  /** `--base` y `--huella-base` de la base conectada, como los copia quien opera desde `--env-check`. */
  async function guard(): Promise<string[]> {
    const env = report((await migrate('--env-check', '--json')).out);
    return ['--base', env.base, '--huella-base', env.huellaBase];
  }
  /** El borrado como lo corre quien opera: primero en seco para saber cuántas filas, después con `--confirm`. */
  async function purge(...extra: string[]) {
    const dry = await migrate('--delete-legacy', '--dry-run', '--min-age', '0', ...extra, '--json');
    const n = report(dry.out).kinds.reduce((a: number, k: any) => a + k.verificadas, 0);
    return migrate('--delete-legacy', ...(await guard()), '--operator', 'operadora', '--min-age', '0', '--confirm', String(n), ...extra, '--json');
  }

  const put = (key: string, body: Buffer) => {
    legacy.set(key, body);
    return s3.getObjectUrl(key);
  };

  beforeAll(async () => {
    process.env.S3_ENDPOINT = 'http://localhost:9000';
    ({ app, prisma } = await setupTestApp());
    s3 = app.get(S3Service);
    spies.push(
      jest.spyOn(s3, 'readLegacy').mockImplementation(async (key: string) => {
        const found = legacy.get(key);
        return found ? Buffer.from(found) : null;
      }),
      jest.spyOn(s3, 'deleteStrict').mockImplementation(async (key: string) => {
        legacy.delete(key);
      }),
    );
    jpeg = await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 200, g: 120, b: 40 } } }).jpeg().toBuffer();
    png = await sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 10, g: 20, b: 30 } } }).png().toBuffer();
    pdf = plainPdf();
    xlsx = await buildLibroIvaExcel([], '2026-01', { environment: 'produccion' });
    tmp = mkdtempSync(join(tmpdir(), 'realfy-s8-'));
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
    const a = await registerUser(app, { email: 'admin@migracion.test', password: PASSWORD, firstName: 'Ada', lastName: 'Migra' });
    tenantId = a.user.tenantId;
    admin = { Authorization: `Bearer ${a.accessToken}` };
    await rawPrisma().tenant.update({ where: { id: tenantId }, data: { slug: 'inmo-migracion' } });
    personId = (await http().post('/api/persons').set(admin).send({ firstName: 'Juan', lastName: 'Pérez', email: 'juan@migracion.test' }).expect(201)).body.id;
    const property = async (publish: boolean) => {
      const p = await http()
        .post('/api/properties')
        .set(admin)
        .send({ title: 'Depto', type: PropertyType.Departamento, city: 'Córdoba', province: 'Córdoba', price: 1000, currency: 'ARS' })
        .expect(201);
      if (publish) {
        const op = await http().post(`/api/properties/${p.body.id}/operations`).set(admin).send({ operationType: PropertyOperationType.Alquiler, price: 1000, currency: 'ARS' }).expect(201);
        await http().patch(`/api/properties/${p.body.id}/operations/${op.body.id}/state`).set(admin).send({ toState: PropertyState.Disponible }).expect(200);
        await http().put(`/api/properties/${p.body.id}/listings`).set(admin).send({ listings: [{ operationType: 'Alquiler', portal: 'micrositio', status: 'Publicado' }] }).expect(200);
      }
      return p.body.id as string;
    };
    propertyId = await property(false);
    publishedId = await property(true);
    ticketId = (await http().post('/api/tickets').set(admin).send({ propertyId, title: 'Pérdida', priority: 'Alta' }).expect(201)).body.id;
  });

  /** Una fila anterior de cada clase, con su objeto en claro en el bucket anterior. */
  async function seedLegacy() {
    const db = rawPrisma();
    const rows: Record<string, string> = {};
    rows.persons = (
      await db.personDocument.create({
        data: { personId, tenantId, fileName: 'dni-frente.pdf', url: put(`${tenantId}/documents/p1/dni.pdf`, pdf), mimeType: 'application/pdf', sizeBytes: pdf.length, kind: 'DniFrente' },
      })
    ).id;
    rows.photos = (
      await db.propertyMedia.create({
        data: {
          propertyId, tenantId, mimeType: 'image/jpeg', sizeBytes: jpeg.length, sortOrder: 0, isPrimary: true,
          url: put(`${tenantId}/properties/${propertyId}/f1/original.jpg`, jpeg),
          thumbnailUrl: put(`${tenantId}/properties/${propertyId}/f1/thumb.jpg`, await sharp(jpeg).resize(200).jpeg().toBuffer()),
        },
      })
    ).id;
    rows.published = (
      await db.propertyMedia.create({
        data: {
          propertyId: publishedId, tenantId, mimeType: 'image/png', sizeBytes: png.length, sortOrder: 0, isPrimary: true,
          url: put(`${tenantId}/properties/${publishedId}/f2/original.png`, png),
          thumbnailUrl: put(`${tenantId}/properties/${publishedId}/f2/thumb.jpg`, await sharp(png).resize(100).jpeg().toBuffer()),
        },
      })
    ).id;
    const comment = await db.ticketComment.create({ data: { tenantId, ticketId, content: 'foto', internalNote: false } });
    rows.tickets = (
      await db.ticketAttachment.create({
        data: {
          tenantId, commentId: comment.id, mimeType: 'image/jpeg', sizeBytes: jpeg.length,
          url: put(`${tenantId}/tickets/${ticketId}/a1/original.jpg`, jpeg),
          thumbnailUrl: put(`${tenantId}/tickets/${ticketId}/a1/thumb.jpg`, await sharp(jpeg).resize(100).jpeg().toBuffer()),
        },
      })
    ).id;
    rows['libro-iva'] = (
      await db.libroIvaExport.create({
        data: { tenantId, period: '2026-01', environment: 'produccion', version: 1, rowCount: 0, s3Key: `${tenantId}/libro-iva/2026-01.xlsx`, fileUrl: '' },
      })
    ).id;
    legacy.set(`${tenantId}/libro-iva/2026-01.xlsx`, xlsx);
    rows.bills = (
      await db.billDocument.create({
        data: { tenantId, channel: 'Archivo', fileName: 'luz.pdf', sha256: createHash('sha256').update(pdf).digest('hex'), storageKey: `${tenantId}/bill-documents/b1/luz.pdf` } as never,
      })
    ).id;
    legacy.set(`${tenantId}/bill-documents/b1/luz.pdf`, pdf);
    return rows;
  }

  const files = () => rawPrisma().storedFile.findMany({ orderBy: { createdAt: 'asc' } });
  const fileIdOf = async (kind: string, id: string): Promise<string | null> => {
    const db = rawPrisma();
    const row: any =
      kind === 'persons' ? await db.personDocument.findUnique({ where: { id } })
      : kind === 'photos' || kind === 'published' ? await db.propertyMedia.findUnique({ where: { id } })
      : kind === 'tickets' ? await db.ticketAttachment.findUnique({ where: { id } })
      : kind === 'libro-iva' ? await db.libroIvaExport.findUnique({ where: { id } })
      : await db.billDocument.findUnique({ where: { id } });
    return row.fileId;
  };
  const download = (fileId: string) => http().get(`/api/files/${fileId}`).set(admin).buffer(true).parse(binary);

  it('CP-4680 — --env-check muestra la base, los buckets y la clave y no toca nada', async () => {
    await seedLegacy();
    const res = await migrate('--env-check', '--json');
    expect(res.code).toBe(0);
    const env = report(res.out);
    expect(env).toMatchObject({ base: BASE, bucketAnterior: 'realfy-media', bucketPrivado: 'realfy-files', bucketPublico: 'realfy-public', claveActiva: 1, listo: true });
    expect(env.huellaBase).toMatch(/^[0-9a-f]{12}$/);
    expect(env.huellaActiva).toMatch(/^[0-9a-f]{16}$/);
    expect(await files()).toHaveLength(0);
    expect(testObjectStorage.objects.size).toBe(0);
  });

  it('CP-4681 — --dry-run cuenta lo pendiente de cada clase, valida el contenido y no escribe nada', async () => {
    await seedLegacy();
    const res = await migrate('--dry-run', '--json');
    expect(res.code).toBe(0);
    const out = report(res.out);
    expect(out.dryRun).toBe(true);
    for (const k of out.kinds) expect(k).toMatchObject({ migradas: 0, yaMigradas: 0, errores: 0, sinDueno: 0 });
    expect(Object.fromEntries(out.kinds.map((k: any) => [k.kind, k.pendientes]))).toEqual({ persons: 1, photos: 2, tickets: 1, 'libro-iva': 1, bills: 1 });
    expect(await files()).toHaveLength(0);
    expect(testObjectStorage.objects.size).toBe(0);
    expect(legacy.size).toBe(9);
  });

  it('CP-4682 — el dry-run marca el contenido que no pasaría una subida y la dirección que no es del bucket anterior', async () => {
    const db = rawPrisma();
    await db.personDocument.create({
      data: { personId, tenantId, fileName: 'a.pdf', url: put(`${tenantId}/documents/p1/a.pdf`, Buffer.from('<html><script>x</script></html>')), mimeType: 'application/pdf' },
    });
    await db.personDocument.create({ data: { personId, tenantId, fileName: 'b.pdf', url: 'https://otro-sitio.test/x/y.pdf', mimeType: 'application/pdf' } });
    const res = await migrate('--dry-run', '--kind', 'persons', '--json');
    expect(res.code).toBe(1);
    const persons = report(res.out).kinds[0];
    expect(persons.errores).toBe(2);
    expect(persons.detalle.map((d: any) => d.codigo).sort()).toEqual(['FILE_TYPE_NOT_ALLOWED', 'LEGACY_URL_UNEXPECTED']);
    expect(res.out).not.toContain('otro-sitio');
  });

  it('CP-4683 — --apply sin la base correcta no hace nada', async () => {
    await seedLegacy();
    expect((await migrate('--apply')).code).toBe(2);
    const env = report((await migrate('--env-check', '--json')).out);
    const wrong = await migrate('--apply', '--base', 'otra_base', '--huella-base', env.huellaBase);
    expect(wrong.code).toBe(2);
    // Ni el nombre ni la huella esperados se imprimen: se copian de --env-check.
    expect(wrong.out).not.toContain(BASE);
    expect(wrong.out).not.toContain(env.huellaBase);
    // El nombre solo no alcanza: en Railway todas las bases se llaman igual.
    expect((await migrate('--apply', '--base', env.base, '--huella-base', '000000000000')).code).toBe(2);
    expect((await migrate('--apply', '--base', env.base)).code).toBe(2);
    expect(await files()).toHaveLength(0);
  });

  it('CP-4684 — --apply cifra cada clase, enlaza la fila, conserva la dirección anterior y la descarga da los mismos bytes', async () => {
    const rows = await seedLegacy();
    const res = await migrate('--apply', ...(await guard()), '--json');
    expect(res.code).toBe(0);
    const out = report(res.out);
    expect(Object.fromEntries(out.kinds.map((k: any) => [k.kind, k.migradas]))).toEqual({ persons: 1, photos: 2, tickets: 1, 'libro-iva': 1, bills: 1 });

    // Todo lo guardado en el bucket privado está cifrado: ningún objeto contiene el contenido en claro.
    const privateObjects = [...testObjectStorage.objects.entries()].filter(([k]) => k.startsWith('private:'));
    expect(privateObjects.length).toBe(9); // 6 originales (uno por fila) y 3 miniaturas
    for (const [, v] of privateObjects) {
      for (const plain of [pdf, xlsx, jpeg, png]) expect(v.body.includes(plain)).toBe(false);
    }

    // Los PDF y la planilla bajan idénticos; las imágenes se recodifican y bajan con sus medidas.
    expect((await download((await fileIdOf('persons', rows.persons))!).expect(200)).body.equals(pdf)).toBe(true);
    expect((await download((await fileIdOf('bills', rows.bills))!).expect(200)).body.equals(pdf)).toBe(true);
    expect((await download((await fileIdOf('libro-iva', rows['libro-iva']))!).expect(200)).body.equals(xlsx)).toBe(true);
    const photo = await download((await fileIdOf('photos', rows.photos))!).expect(200);
    expect(photo.headers['content-type']).toContain('image/jpeg');
    expect(await sharp(photo.body).metadata()).toMatchObject({ width: 1200, height: 800 });
    const ticket = await download((await fileIdOf('tickets', rows.tickets))!).expect(200);
    expect((await sharp(ticket.body).metadata()).width).toBe(1200);

    // La fila conserva la dirección anterior (hasta S9) y el objeto anterior sigue en su bucket.
    const media = await rawPrisma().propertyMedia.findUniqueOrThrow({ where: { id: rows.photos } });
    expect(media.url).toContain('realfy-media');
    expect(media.thumbFileId).not.toBeNull();
    expect(legacy.size).toBe(9);
    const stored = await rawPrisma().storedFile.findFirstOrThrow({ where: { id: media.fileId! } });
    expect(stored.legacyObjectKey).toBe(`${tenantId}/properties/${propertyId}/f1/original.jpg`);
    // El registro de accesos dejó la subida de cada archivo.
    expect(await rawPrisma().sensitiveAccessLog.count({ where: { tenantId, action: 'Upload', actorType: 'System' } })).toBe(6);
  });

  it('CP-4685 — una segunda corrida no cambia nada y las ya migradas se cuentan como tales', async () => {
    await seedLegacy();
    await migrate('--apply', ...(await guard()));
    const before = await files();
    const objects = testObjectStorage.objects.size;
    const second = await migrate('--apply', ...(await guard()), '--json');
    expect(second.code).toBe(0);
    for (const k of report(second.out).kinds) expect(k).toMatchObject({ pendientes: 0, migradas: 0, errores: 0 });
    expect(report(second.out).kinds.map((k: any) => k.yaMigradas)).toEqual([1, 2, 1, 1, 1]);
    expect((await files()).map((f) => f.id)).toEqual(before.map((f) => f.id));
    expect(testObjectStorage.objects.size).toBe(objects);
  });

  it('CP-4686 — una fila que falla no frena a las demás, no deja objetos sueltos y se reintenta en la próxima corrida', async () => {
    const rows = await seedLegacy();
    // Una foto con el objeto perdido y un documento con contenido que no es un tipo admitido.
    const lost = await rawPrisma().propertyMedia.create({
      data: { propertyId, tenantId, mimeType: 'image/jpeg', sortOrder: 1, url: s3.getObjectUrl(`${tenantId}/properties/${propertyId}/f9/original.jpg`) },
    });
    const html = await rawPrisma().personDocument.create({
      data: { personId, tenantId, fileName: 'x.pdf', url: put(`${tenantId}/documents/p9/x.pdf`, Buffer.from('<html>no</html>')), mimeType: 'application/pdf' },
    });
    const res = await migrate('--apply', ...(await guard()), '--json');
    expect(res.code).toBe(1);
    const out = report(res.out);
    const byKind = Object.fromEntries(out.kinds.map((k: any) => [k.kind, k]));
    expect(byKind.persons).toMatchObject({ migradas: 1, errores: 1 });
    expect(byKind.persons.detalle).toEqual([{ id: html.id, codigo: 'FILE_TYPE_NOT_ALLOWED' }]);
    expect(byKind.photos).toMatchObject({ migradas: 2, errores: 1 });
    expect(byKind.photos.detalle).toEqual([{ id: lost.id, codigo: 'LEGACY_OBJECT_MISSING' }]);
    expect(await fileIdOf('persons', rows.persons)).not.toBeNull();
    expect(await fileIdOf('persons', html.id)).toBeNull();
    // Nada quedó a medias: toda fila de archivos está lista y todo objeto privado tiene su fila.
    const all = await files();
    expect(all.every((f) => f.status === 'Listo')).toBe(true);
    expect([...testObjectStorage.objects.keys()].filter((k) => k.startsWith('private:'))).toHaveLength(all.length);
    // Se restituye el objeto perdido y la próxima corrida lo migra sin tocar lo ya hecho.
    put(`${tenantId}/properties/${propertyId}/f9/original.jpg`, jpeg);
    await rawPrisma().propertyMedia.update({ where: { id: lost.id }, data: { thumbnailUrl: null } });
    const again = await migrate('--apply', ...(await guard()), '--kind', 'photos', '--json');
    expect(report(again.out).kinds[0]).toMatchObject({ migradas: 1, errores: 0, yaMigradas: 2 });
  });

  it('CP-4687 — --tenant y --kind acotan lo que se migra', async () => {
    await seedLegacy();
    const other = await registerUser(app, { email: 'admin@otra-migracion.test', password: PASSWORD, firstName: 'Otra', lastName: 'Inmo' });
    await rawPrisma().tenant.update({ where: { id: other.user.tenantId }, data: { slug: 'otra-migracion' } });
    const res = await migrate('--apply', ...(await guard()), '--tenant', 'otra-migracion', '--json');
    expect(res.code).toBe(0);
    for (const k of report(res.out).kinds) expect(k).toMatchObject({ pendientes: 0, migradas: 0 });
    expect(await files()).toHaveLength(0);
    const only = await migrate('--apply', ...(await guard()), '--tenant', 'inmo-migracion', '--kind', 'bills,libro-iva', '--json');
    expect(report(only.out).kinds.map((k: any) => [k.kind, k.migradas])).toEqual([['bills', 1], ['libro-iva', 1]]);
    expect(await rawPrisma().personDocument.count({ where: { fileId: { not: null } } })).toBe(0);
    expect((await migrate('--apply', ...(await guard()), '--tenant', 'no-existe')).code).toBe(2);
  });

  it('CP-4688 — la foto de una propiedad publicada tiene su copia pública después de migrar', async () => {
    const rows = await seedLegacy();
    const res = await migrate('--apply', ...(await guard()), '--json');
    expect(report(res.out).propiedadesSincronizadas).toBe(2);
    const fileId = (await fileIdOf('published', rows.published))!;
    const stored = await rawPrisma().storedFile.findFirstOrThrow({ where: { id: fileId } });
    expect(stored.publicKey).toMatch(/^m\/[0-9a-f-]{36}\.jpg$/);
    expect(testObjectStorage.raw('public', stored.publicKey!)).toBeDefined();
    // La propiedad sin publicar no tiene copia.
    const unpublished = await rawPrisma().storedFile.findFirstOrThrow({ where: { id: (await fileIdOf('photos', rows.photos))! } });
    expect(unpublished.publicKey).toBeNull();
  });

  it('CP-4682 — la clave anterior se valida por contenido y por inmobiliaria, no por la forma de las subidas nuevas', async () => {
    const db = rawPrisma();
    const doc = (name: string, url: string) => db.personDocument.create({ data: { personId, tenantId, fileName: name, url, mimeType: 'application/pdf' } });
    // Mayúsculas, sin extensión y extensión larga: todo eso existió y se migra.
    const ok = [
      await doc('a', put(`${tenantId}/persons/${personId}/d1.PDF`, pdf)),
      await doc('b', put(`${tenantId}/persons/${personId}/d2`, pdf)),
      await doc('c', put(`${tenantId}/persons/${personId}/d3.escaneado`, pdf)),
    ];
    // De otra inmobiliaria o con segmentos peligrosos: se informan y no se copian.
    const foreign = await doc('d', put('otra-inmobiliaria/persons/p/d4.pdf', pdf));
    const dots = await doc('e', put(`${tenantId}/persons/../x/d5.pdf`, pdf));
    const res = await migrate('--dry-run', '--kind', 'persons', '--json');
    expect(res.code).toBe(1);
    expect(report(res.out).kinds[0].detalle.sort((a: any, b: any) => a.id.localeCompare(b.id))).toEqual(
      [{ id: foreign.id, codigo: 'LEGACY_KEY_FOREIGN_TENANT' }, { id: dots.id, codigo: 'LEGACY_KEY_UNEXPECTED' }].sort((a, b) => a.id.localeCompare(b.id)),
    );
    const applied = await migrate('--apply', ...(await guard()), '--kind', 'persons', '--json');
    expect(report(applied.out).kinds[0].migradas).toBe(ok.length);
    expect(legacy.has('otra-inmobiliaria/persons/p/d4.pdf')).toBe(true);
  });

  it('CP-4682 — el dry-run revisa lo mismo que --apply: una imagen que no se puede recodificar falla en seco', async () => {
    await rawPrisma().propertyMedia.create({
      data: { propertyId, tenantId, mimeType: 'image/jpeg', sortOrder: 0, url: put(`${tenantId}/properties/${propertyId}/f7/original.jpg`, jpeg.subarray(0, jpeg.length - 4000)) },
    });
    const res = await migrate('--dry-run', '--kind', 'photos', '--json');
    expect(res.code).toBe(1);
    expect(report(res.out).kinds[0].errores).toBe(1);
  });

  it('CP-4686 — las filas de un dueño eliminado también se migran y se listan por id; la segunda corrida da pendientes 0', async () => {
    const rows = await seedLegacy();
    await rawPrisma().person.update({ where: { id: personId }, data: { deletedAt: new Date() } });
    await rawPrisma().property.update({ where: { id: publishedId }, data: { deletedAt: new Date() } });
    const res = await migrate('--apply', ...(await guard()), '--json');
    expect(res.code).toBe(0);
    const byKind = Object.fromEntries(report(res.out).kinds.map((k: any) => [k.kind, k]));
    expect(byKind.persons).toMatchObject({ migradas: 1, sinDueno: 0, conDuenoEliminado: [rows.persons] });
    expect(byKind.photos).toMatchObject({ migradas: 2, conDuenoEliminado: [rows.published] });
    const again = await migrate('--dry-run', '--json');
    expect(again.code).toBe(0);
    for (const k of report(again.out).kinds) expect(k.pendientes).toBe(0);
    // Si se restaura la persona, su documento sigue ahí.
    await rawPrisma().person.update({ where: { id: personId }, data: { deletedAt: null } });
    expect((await download((await fileIdOf('persons', rows.persons))!).expect(200)).body.equals(pdf)).toBe(true);
  });

  it('CP-4688 — una copia pública que falla se informa con el id de la propiedad y la corrida sale con 1', async () => {
    const rows = await seedLegacy();
    const media = app.get(PublicMediaService);
    const spy = jest.spyOn(media, 'syncProperty').mockResolvedValue({ published: 0, removed: 0, failed: 1 });
    try {
      const res = await migrate('--apply', ...(await guard()), '--kind', 'photos', '--json');
      expect(res.code).toBe(1);
      const photos = report(res.out).kinds[0];
      expect(photos.detalle).toEqual(expect.arrayContaining([{ id: publishedId, codigo: 'PUBLIC_COPY_SYNC_FAILED' }]));
      expect(report(res.out).propiedadesSincronizadas).toBe(0);
      expect(await fileIdOf('published', rows.published)).not.toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it('CP-4688 — la copia pública se sincroniza al terminar cada lote, no al final', async () => {
    await seedLegacy();
    const media = app.get(PublicMediaService);
    const order: string[] = [];
    const real = media.syncProperty.bind(media);
    const spy = jest.spyOn(media, 'syncProperty').mockImplementation(async (id, opts) => {
      order.push(`sync:${id}:${await rawPrisma().propertyMedia.count({ where: { fileId: { not: null } } })}`);
      return real(id, opts);
    });
    try {
      await migrate('--apply', ...(await guard()), '--kind', 'photos', '--batch', '1', '--json');
    } finally {
      spy.mockRestore();
    }
    // Con lotes de una fila, la primera propiedad se sincroniza cuando solo hay una foto enlazada.
    expect(order[0].endsWith(':1')).toBe(true);
    expect(order).toHaveLength(2);
  });

  describe('--delete-legacy', () => {
    it('CP-4689 — solo toca lo migrado y verificado: lo pendiente conserva su objeto, y en seco no se borra nada', async () => {
      const rows = await seedLegacy();
      await migrate('--apply', ...(await guard()), '--kind', 'persons,photos');
      const pending = rows.bills;
      const dry = await migrate('--delete-legacy', '--dry-run', '--min-age', '0', '--json');
      expect(dry.code).toBe(0);
      expect(Object.fromEntries(report(dry.out).kinds.map((k: any) => [k.kind, k.verificadas]))).toEqual({ persons: 1, photos: 2, tickets: 0, 'libro-iva': 0, bills: 0 });
      expect(legacy.size).toBe(9);
      // Sin --base ni --operator no borra.
      expect((await migrate('--delete-legacy')).code).toBe(2);
      expect((await migrate('--delete-legacy', ...(await guard()))).code).toBe(2);
      // Con base y operador pero sin la cantidad confirmada, o con una que no coincide, tampoco.
      const withOperator = ['--delete-legacy', ...(await guard()), '--operator', 'operadora', '--min-age', '0'];
      expect((await migrate(...withOperator)).code).toBe(2);
      expect((await migrate(...withOperator, '--confirm', '2')).code).toBe(2);
      expect(legacy.size).toBe(9);
      // El seco no escribe nada: ni filas del registro ni copias públicas.
      expect(await rawPrisma().sensitiveAccessLog.count({ where: { tenantId, action: 'Purge' } })).toBe(0);

      const res = await purge();
      expect(res.code).toBe(0);
      const out = report(res.out);
      expect(out.kinds.find((k: any) => k.kind === 'photos')).toMatchObject({ verificadas: 2, objetosBorrados: 4 });
      expect(out.kinds.find((k: any) => k.kind === 'persons')).toMatchObject({ verificadas: 1, objetosBorrados: 1 });
      // Quedan los de lo que no se migró: tickets, libro IVA y boletas.
      expect([...legacy.keys()].sort()).toEqual(
        [`${tenantId}/tickets/${ticketId}/a1/original.jpg`, `${tenantId}/tickets/${ticketId}/a1/thumb.jpg`, `${tenantId}/libro-iva/2026-01.xlsx`, `${tenantId}/bill-documents/b1/luz.pdf`].sort(),
      );
      expect(await fileIdOf('bills', pending)).toBeNull();
      // Cada objeto borrado deja su fila `Purge` de quien lo hizo.
      const purges = await rawPrisma().sensitiveAccessLog.findMany({ where: { tenantId, action: 'Purge' } });
      expect(purges).toHaveLength(3);
      expect(purges.every((p) => p.actorType === 'Operator' && p.actorId === 'operadora' && p.outcome === 'Granted')).toBe(true);
      // Lo migrado sigue abriéndose.
      expect((await download((await fileIdOf('persons', rows.persons))!).expect(200)).body.equals(pdf)).toBe(true);
    });

    it('CP-4690 — un archivo cifrado que no verifica no deja borrar su original, y los demás sí', async () => {
      const rows = await seedLegacy();
      await migrate('--apply', ...(await guard()), '--kind', 'persons,bills');
      const bad = await rawPrisma().storedFile.findFirstOrThrow({ where: { id: (await fileIdOf('bills', rows.bills))! } });
      const stolen = testObjectStorage.raw('private', bad.objectKey)!;
      const tampered = Buffer.from(stolen);
      tampered[tampered.length - 1] ^= 0xff;
      testObjectStorage.replace('private', bad.objectKey, tampered);
      const res = await purge();
      expect(res.code).toBe(1);
      const byKind = Object.fromEntries(report(res.out).kinds.map((k: any) => [k.kind, k]));
      expect(byKind.bills).toMatchObject({ verificadas: 0, objetosBorrados: 0, errores: 1 });
      expect(byKind.bills.detalle[0].codigo).toBe('STORED_HASH_MISMATCH');
      expect(byKind.persons).toMatchObject({ verificadas: 1, objetosBorrados: 1 });
      expect(legacy.has(`${tenantId}/bill-documents/b1/luz.pdf`)).toBe(true);
      expect(legacy.has(`${tenantId}/documents/p1/dni.pdf`)).toBe(false);
    });

    it('CP-4691 — el contenido cifrado de un PDF tiene que ser idéntico al anterior: si difiere no se borra', async () => {
      const rows = await seedLegacy();
      await migrate('--apply', ...(await guard()), '--kind', 'persons');
      // El objeto anterior cambió después de migrar (alguien lo reemplazó): el cifrado ya no lo representa.
      legacy.set(`${tenantId}/documents/p1/dni.pdf`, Buffer.concat([pdf, Buffer.from('\n% cambio')]));
      const res = await purge('--kind', 'persons');
      expect(res.code).toBe(1);
      expect(report(res.out).kinds[0].detalle).toEqual([{ id: rows.persons, codigo: 'CONTENT_DIFFERS' }]);
      expect(legacy.has(`${tenantId}/documents/p1/dni.pdf`)).toBe(true);
    });

    it('CP-4692 — una segunda corrida del borrado es inofensiva y cuenta lo ya borrado; la copia pública de una publicada ya existe', async () => {
      const rows = await seedLegacy();
      await migrate('--apply', ...(await guard()));
      const first = await purge();
      expect(first.code).toBe(0);
      expect(legacy.size).toBe(0);
      const second = await purge();
      expect(second.code).toBe(0);
      for (const k of report(second.out).kinds) expect(k).toMatchObject({ verificadas: 0, objetosBorrados: 0, errores: 0 });
      expect(report(second.out).kinds.map((k: any) => k.yaBorradas)).toEqual([1, 2, 1, 1, 1]);
      expect(await rawPrisma().sensitiveAccessLog.count({ where: { tenantId, action: 'Purge' } })).toBe(6);
      const published = await rawPrisma().storedFile.findFirstOrThrow({ where: { id: (await fileIdOf('published', rows.published))! } });
      expect(published.publicKey).not.toBeNull();
    });

    it('CP-4689 — la miniatura de un documento de persona que era imagen se borra con el original', async () => {
      const db = rawPrisma();
      const base = `${tenantId}/persons/${personId}/d1`;
      const row = await db.personDocument.create({
        data: { personId, tenantId, fileName: 'dni.jpg', url: put(`${base}/original.jpg`, jpeg), mimeType: 'image/jpeg' },
      });
      put(`${base}/thumb.jpg`, await sharp(jpeg).resize(100).jpeg().toBuffer());
      await migrate('--apply', ...(await guard()), '--kind', 'persons');
      const dry = await migrate('--delete-legacy', '--dry-run', '--min-age', '0', '--kind', 'persons', '--json');
      expect(report(dry.out).kinds[0]).toMatchObject({ verificadas: 1, objetosBorrados: 2 });
      expect(legacy.size).toBe(2);
      const res = await purge('--kind', 'persons');
      expect(res.code).toBe(0);
      expect(report(res.out).kinds[0]).toMatchObject({ verificadas: 1, objetosBorrados: 2 });
      expect(legacy.size).toBe(0);
      expect(await fileIdOf('persons', row.id)).not.toBeNull();
    });

    it('CP-4690 — un objeto que otra fila sin migrar sigue usando no se borra', async () => {
      const rows = await seedLegacy();
      await migrate('--apply', ...(await guard()), '--kind', 'persons');
      // Otra fila (por ejemplo de una importación) con la misma dirección y todavía sin archivo cifrado.
      const twin = await rawPrisma().personDocument.create({
        data: { personId, tenantId, fileName: 'copia.pdf', url: s3.getObjectUrl(`${tenantId}/documents/p1/dni.pdf`), mimeType: 'application/pdf' },
      });
      const res = await purge('--kind', 'persons');
      expect(res.code).toBe(1);
      expect(report(res.out).kinds[0].detalle).toEqual([{ id: rows.persons, codigo: 'LEGACY_OBJECT_SHARED' }]);
      expect(legacy.has(`${tenantId}/documents/p1/dni.pdf`)).toBe(true);
      expect(await rawPrisma().sensitiveAccessLog.count({ where: { tenantId, action: 'Purge' } })).toBe(0);
      // La otra fila no se puede migrar (la clave de origen es única) y sigue sin archivo: informar es lo correcto.
      expect(report((await migrate('--apply', ...(await guard()), '--kind', 'persons', '--json')).out).kinds[0].errores).toBe(1);
      expect(await fileIdOf('persons', twin.id)).toBeNull();
      // Resuelta la fila gemela, el objeto se puede borrar.
      await rawPrisma().personDocument.delete({ where: { id: twin.id } });
      expect((await purge('--kind', 'persons')).code).toBe(0);
      expect(legacy.has(`${tenantId}/documents/p1/dni.pdf`)).toBe(false);
    });

    it('CP-4692 — la edad mínima y la confirmación frenan el borrado apurado', async () => {
      await seedLegacy();
      await migrate('--apply', ...(await guard()));
      // Por defecto: 7 días desde que se cifró. Todo es reciente, nada se verifica ni se borra.
      const dry = await migrate('--delete-legacy', '--dry-run', '--json');
      for (const k of report(dry.out).kinds) expect(k.verificadas).toBe(0);
      expect(report(dry.out).kinds.reduce((a: number, k: any) => a + k.recientes, 0)).toBe(6);
      const early = await migrate('--delete-legacy', ...(await guard()), '--operator', 'operadora', '--confirm', '0', '--json');
      expect(early.code).toBe(0);
      expect(report(early.out).kinds.reduce((a: number, k: any) => a + k.objetosBorrados, 0)).toBe(0);
      expect(legacy.size).toBe(9);
      // Con la edad cumplida (se envejecen los archivos) sí se borra.
      await rawPrisma().storedFile.updateMany({ data: { createdAt: new Date(Date.now() - 8 * 24 * 3600 * 1000) } });
      const dryAged = await migrate('--delete-legacy', '--dry-run', '--json');
      expect(report(dryAged.out).kinds.reduce((a: number, k: any) => a + k.verificadas, 0)).toBe(6);
      const done = await migrate('--delete-legacy', ...(await guard()), '--operator', 'operadora', '--confirm', '6', '--json');
      expect(done.code).toBe(0);
      expect(legacy.size).toBe(0);
    });

    it('CP-4692 — una fila Purge de intención queda antes de borrar, y si el borrado falla queda además la rechazada', async () => {
      await seedLegacy();
      await migrate('--apply', ...(await guard()), '--kind', 'persons');
      const failing = jest.spyOn(s3, 'deleteStrict').mockRejectedValue(new Error('boom'));
      try {
        const res = await purge('--kind', 'persons');
        expect(res.code).toBe(1);
        const rows = await rawPrisma().sensitiveAccessLog.findMany({ where: { tenantId, action: 'Purge' }, orderBy: { createdAt: 'asc' } });
        expect(rows.map((r) => [r.outcome, r.reason])).toEqual([['Granted', null], ['Denied', 'STORAGE']]);
      } finally {
        failing.mockRestore();
      }
      expect(legacy.has(`${tenantId}/documents/p1/dni.pdf`)).toBe(true);
      // Si no se puede registrar la intención, no se borra.
      const noLog = jest.spyOn(app.get(AccessLogService), 'record').mockRejectedValue(new Error('sin registro'));
      try {
        expect((await purge('--kind', 'persons')).code).toBe(1);
      } finally {
        noLog.mockRestore();
      }
      expect(legacy.has(`${tenantId}/documents/p1/dni.pdf`)).toBe(true);
    });
  });

  describe('ops:decrypt-file', () => {
    async function migratedFile() {
      const rows = await seedLegacy();
      await migrate('--apply', ...(await guard()), '--kind', 'persons');
      return (await fileIdOf('persons', rows.persons))!;
    }
    async function decrypt(...args: string[]) {
      let out = '';
      const code = await runDecryptCommand(app, args, (t) => (out += t));
      return { code, out };
    }

    it('CP-4693 — descifra al destino con permiso 0600, deja una fila Operator y entrega el contenido original', async () => {
      const fileId = await migratedFile();
      const out = join(tmp, 'recuperado.pdf');
      const res = await decrypt('--file', fileId, '--out', out, '--confirm', fileId, '--operator', 'operadora');
      expect(res.code).toBe(0);
      expect(readFileSync(out).equals(pdf)).toBe(true);
      expect(statSync(out).mode & 0o777).toBe(0o600);
      const rows = await rawPrisma().sensitiveAccessLog.findMany({ where: { subjectId: fileId, actorType: 'Operator' } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ action: 'Download', outcome: 'Granted', actorId: 'operadora', tenantId });
      expect(res.out).not.toContain('dni-frente');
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
