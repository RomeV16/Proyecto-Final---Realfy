import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import sharp from 'sharp';
import request from 'supertest';
import { PropertyOperationType, PropertyState, PropertyType } from '@realfy/shared';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { S3Service } from '../../src/common/media/s3.service';
import { buildLibroIvaExcel } from '../../src/modules/invoices/libro-iva.builder';
import { plainPdf } from '../../src/common/files/pdf-samples.testing';
import { runDecryptCommand, runMigrateCommand } from '../../src/operations/files-ops.cli';
import { rawPrisma } from '../helpers/raw-prisma';
import { cleanDatabase, registerUser, setupTestApp, teardownTestApp, testObjectStorage } from '../helpers/test-utils';

const PASSWORD = 'Password123!';
const BASE = 'realfy_e2e_s8';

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
  }, 120000);

  afterAll(async () => {
    spies.forEach((s) => s.mockRestore());
    rmSync(tmp, { recursive: true, force: true });
    await cleanDatabase(prisma);
    delete process.env.S3_ENDPOINT;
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
    const wrong = await migrate('--apply', '--base', 'otra_base');
    expect(wrong.code).toBe(2);
    expect(wrong.out).toContain(`--base ${BASE}`);
    expect(await files()).toHaveLength(0);
  });

  it('CP-4684 — --apply cifra cada clase, enlaza la fila, conserva la dirección anterior y la descarga da los mismos bytes', async () => {
    const rows = await seedLegacy();
    const res = await migrate('--apply', '--base', BASE, '--json');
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
    await migrate('--apply', '--base', BASE);
    const before = await files();
    const objects = testObjectStorage.objects.size;
    const second = await migrate('--apply', '--base', BASE, '--json');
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
    const res = await migrate('--apply', '--base', BASE, '--json');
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
    const again = await migrate('--apply', '--base', BASE, '--kind', 'photos', '--json');
    expect(report(again.out).kinds[0]).toMatchObject({ migradas: 1, errores: 0, yaMigradas: 2 });
  });

  it('CP-4687 — --tenant y --kind acotan lo que se migra', async () => {
    await seedLegacy();
    const other = await registerUser(app, { email: 'admin@otra-migracion.test', password: PASSWORD, firstName: 'Otra', lastName: 'Inmo' });
    await rawPrisma().tenant.update({ where: { id: other.user.tenantId }, data: { slug: 'otra-migracion' } });
    const res = await migrate('--apply', '--base', BASE, '--tenant', 'otra-migracion', '--json');
    expect(res.code).toBe(0);
    for (const k of report(res.out).kinds) expect(k).toMatchObject({ pendientes: 0, migradas: 0 });
    expect(await files()).toHaveLength(0);
    const only = await migrate('--apply', '--base', BASE, '--tenant', 'inmo-migracion', '--kind', 'bills,libro-iva', '--json');
    expect(report(only.out).kinds.map((k: any) => [k.kind, k.migradas])).toEqual([['bills', 1], ['libro-iva', 1]]);
    expect(await rawPrisma().personDocument.count({ where: { fileId: { not: null } } })).toBe(0);
    expect((await migrate('--apply', '--base', BASE, '--tenant', 'no-existe')).code).toBe(2);
  });

  it('CP-4688 — la foto de una propiedad publicada tiene su copia pública después de migrar', async () => {
    const rows = await seedLegacy();
    const res = await migrate('--apply', '--base', BASE, '--json');
    expect(report(res.out).propiedadesSincronizadas).toBe(2);
    const fileId = (await fileIdOf('published', rows.published))!;
    const stored = await rawPrisma().storedFile.findFirstOrThrow({ where: { id: fileId } });
    expect(stored.publicKey).toMatch(/^m\/[0-9a-f-]{36}\.jpg$/);
    expect(testObjectStorage.raw('public', stored.publicKey!)).toBeDefined();
    // La propiedad sin publicar no tiene copia.
    const unpublished = await rawPrisma().storedFile.findFirstOrThrow({ where: { id: (await fileIdOf('photos', rows.photos))! } });
    expect(unpublished.publicKey).toBeNull();
  });

  describe('--delete-legacy', () => {
    it('CP-4689 — solo toca lo migrado y verificado: lo pendiente conserva su objeto, y en seco no se borra nada', async () => {
      const rows = await seedLegacy();
      await migrate('--apply', '--base', BASE, '--kind', 'persons,photos');
      const pending = rows.bills;
      const dry = await migrate('--delete-legacy', '--dry-run', '--json');
      expect(dry.code).toBe(0);
      expect(Object.fromEntries(report(dry.out).kinds.map((k: any) => [k.kind, k.verificadas]))).toEqual({ persons: 1, photos: 2, tickets: 0, 'libro-iva': 0, bills: 0 });
      expect(legacy.size).toBe(9);
      // Sin --base ni --operator no borra.
      expect((await migrate('--delete-legacy')).code).toBe(2);
      expect((await migrate('--delete-legacy', '--base', BASE)).code).toBe(2);
      expect(legacy.size).toBe(9);

      const res = await migrate('--delete-legacy', '--base', BASE, '--operator', 'operadora', '--json');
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
      await migrate('--apply', '--base', BASE, '--kind', 'persons,bills');
      const bad = await rawPrisma().storedFile.findFirstOrThrow({ where: { id: (await fileIdOf('bills', rows.bills))! } });
      const stolen = testObjectStorage.raw('private', bad.objectKey)!;
      const tampered = Buffer.from(stolen);
      tampered[tampered.length - 1] ^= 0xff;
      testObjectStorage.replace('private', bad.objectKey, tampered);
      const res = await migrate('--delete-legacy', '--base', BASE, '--operator', 'operadora', '--json');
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
      await migrate('--apply', '--base', BASE, '--kind', 'persons');
      // El objeto anterior cambió después de migrar (alguien lo reemplazó): el cifrado ya no lo representa.
      legacy.set(`${tenantId}/documents/p1/dni.pdf`, Buffer.concat([pdf, Buffer.from('\n% cambio')]));
      const res = await migrate('--delete-legacy', '--base', BASE, '--operator', 'operadora', '--kind', 'persons', '--json');
      expect(res.code).toBe(1);
      expect(report(res.out).kinds[0].detalle).toEqual([{ id: rows.persons, codigo: 'CONTENT_DIFFERS' }]);
      expect(legacy.has(`${tenantId}/documents/p1/dni.pdf`)).toBe(true);
    });

    it('CP-4692 — una segunda corrida del borrado es inofensiva y cuenta lo ya borrado; la copia pública de una publicada ya existe', async () => {
      const rows = await seedLegacy();
      await migrate('--apply', '--base', BASE);
      const first = await migrate('--delete-legacy', '--base', BASE, '--operator', 'operadora', '--json');
      expect(first.code).toBe(0);
      expect(legacy.size).toBe(0);
      const second = await migrate('--delete-legacy', '--base', BASE, '--operator', 'operadora', '--json');
      expect(second.code).toBe(0);
      for (const k of report(second.out).kinds) expect(k).toMatchObject({ verificadas: 0, objetosBorrados: 0, errores: 0 });
      expect(report(second.out).kinds.map((k: any) => k.yaBorradas)).toEqual([1, 2, 1, 1, 1]);
      expect(await rawPrisma().sensitiveAccessLog.count({ where: { tenantId, action: 'Purge' } })).toBe(6);
      const published = await rawPrisma().storedFile.findFirstOrThrow({ where: { id: (await fileIdOf('published', rows.published))! } });
      expect(published.publicKey).not.toBeNull();
    });
  });

  describe('ops:decrypt-file', () => {
    async function migratedFile() {
      const rows = await seedLegacy();
      await migrate('--apply', '--base', BASE, '--kind', 'persons');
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
  });
});
