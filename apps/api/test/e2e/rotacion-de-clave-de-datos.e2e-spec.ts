import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import sharp from 'sharp';
import request from 'supertest';
import { MessageChannel } from '@realfy/shared';
import { MemoryKeyCheckStore, keyEnv, testMasterKey } from '../../src/common/file-crypto/file-crypto.testing';
import { KEY_VERSIONS_IN_USE, KeyringService, type KeyVersionsInUse } from '../../src/common/file-crypto/keyring.service';
import { consentAddressForms, optOutAddressHash } from '../../src/common/messaging/opt-out-key';
import { PiiBackfillService } from '../../src/common/pii/pii-backfill.service';
import { PiiService } from '../../src/common/pii/pii.service';
import { OBJECT_STORAGE } from '../../src/common/storage/object-storage';
import { AppModule } from '../../src/app.module';
import { runRotateKeyCommand } from '../../src/operations/key-rotation.cli';
import { rawPrisma } from '../helpers/raw-prisma';
import { cleanDatabase, registerUser, testObjectStorage } from '../helpers/test-utils';

const K1 = testMasterKey('pr8-v1');
const K2 = testMasterKey('pr8-v2');
const PASSWORD = 'Password123!';
const CBU = '0170099220000067797370';
const PEOPLE = [
  { firstName: 'Ana', lastName: 'Rota', cuit: '20-12345678-6', dni: '12345678', email: 'ana@rotacion.test', cbu: CBU, alias: 'ana.rota.alias', holder: 'Ana Rota' },
  { firstName: 'Beto', lastName: 'Rota', cuit: '27-22333444-5', dni: '22333444', email: 'beto@rotacion.test', cbu: '0110599520000012345678', alias: 'beto.rota.alias', holder: 'Beto Rota' },
  { firstName: 'Cora', lastName: 'Rota', cuit: '20-30111222-0', dni: '30111222', email: 'cora@rotacion.test' },
];

/**
 * Rotación de la clave maestra de datos (PR8): dos instancias de la API contra la misma base, la de antes (V1 activa) con los
 * datos cargados y la de después (V1 y V2, V2 activa) con el comando. Al final, una tercera instancia solo con la V2 lee todo.
 */
describe('rotar-clave-de-datos — rotación de la clave maestra de datos (e2e)', () => {
  const store = new MemoryKeyCheckStore();
  const apps: INestApplication[] = [];
  let after: INestApplication;
  let tenantId = '';
  let admin: { Authorization: string };
  const people: Array<{ id: string; spec: (typeof PEOPLE)[number] }> = [];
  const fileIds: string[] = [];

  async function instance(versions: Record<number, Buffer>, active: number): Promise<INestApplication> {
    const env = keyEnv(versions, active);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OBJECT_STORAGE)
      .useValue(testObjectStorage)
      .overrideProvider(KeyringService)
      .useFactory({
        factory: (inUse: KeyVersionsInUse) => new KeyringService(store, env, inUse),
        inject: [KEY_VERSIONS_IN_USE],
      })
      .compile();
    const app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    apps.push(app);
    return app;
  }

  async function rotate(app: INestApplication, ...args: string[]) {
    let out = '';
    const code = await runRotateKeyCommand(app, args, (t) => (out += t));
    return { code, out };
  }
  const json = (out: string) => JSON.parse(out);
  /** `--base`, `--huella-base`, `--huella-clave` y `--operator` como los copia quien opera desde `--env-check`. */
  async function guard(app: INestApplication): Promise<string[]> {
    const env = json((await rotate(app, '--env-check', '--json')).out);
    return ['--base', env.base, '--huella-base', env.huellaBase, '--huella-clave', env.huellaActiva, '--operator', 'operadora'];
  }

  const http = (app: INestApplication = after) => request(app.getHttpServer());
  const raw = rawPrisma;
  const versionOf = (sealed: Uint8Array) => Buffer.from(sealed).readUInt16BE(5);
  const encVersions = async () => {
    const persons = await raw().$queryRaw<Array<{ c: number | null; d: number | null }>>`
      SELECT (get_byte("cuitEnc", 5) * 256 + get_byte("cuitEnc", 6))::int AS c, (get_byte("dniEnc", 5) * 256 + get_byte("dniEnc", 6))::int AS d
      FROM persons WHERE "cuitEnc" IS NOT NULL OR "dniEnc" IS NOT NULL`;
    const accounts = await raw().$queryRaw<Array<{ c: number | null; a: number | null; h: number | null }>>`
      SELECT (get_byte("cbuEnc", 5) * 256 + get_byte("cbuEnc", 6))::int AS c, (get_byte("aliasEnc", 5) * 256 + get_byte("aliasEnc", 6))::int AS a,
             (get_byte("holderEnc", 5) * 256 + get_byte("holderEnc", 6))::int AS h FROM person_bank_accounts`;
    const audit = await raw().$queryRaw<Array<{ v: number }>>`SELECT DISTINCT "piiKeyVersion"::int AS v FROM audit_logs WHERE "piiKeyVersion" > 0`;
    const files = await raw().storedFile.findMany({ select: { dekWrapped: true } });
    const tenants = await raw().$queryRaw<Array<{ v: number }>>`SELECT "piiIndexKeyVersion"::int AS v FROM tenants`;
    const distinct = (list: Array<number | null | undefined>) => [...new Set(list.filter((v): v is number => v !== null && v !== undefined))].sort();
    return {
      persons: distinct(persons.flatMap((r) => [r.c, r.d])),
      accounts: distinct(accounts.flatMap((r) => [r.c, r.a, r.h])),
      audit: distinct(audit.map((r) => r.v)),
      files: distinct(files.map((f) => versionOf(f.dekWrapped))),
      tenants: distinct(tenants.map((r) => r.v)),
    };
  };
  const optOuts = () => raw().contactConsent.findMany({ where: { tenantId }, orderBy: { id: 'asc' }, select: { id: true, address: true } });
  /** Todo lo que las pruebas de lectura pueden mirar con la clave que haya: documentos, cuentas, búsqueda y duplicados. */
  async function readsEverything(app: INestApplication) {
    for (const { id, spec } of people) {
      const detail = (await http(app).get(`/api/persons/${id}`).set(admin).expect(200)).body;
      expect(detail).toMatchObject({ cuit: spec.cuit, dni: spec.dni });
      if (spec.cbu) expect(detail.bankAccounts[0]).toMatchObject({ cbu: spec.cbu, alias: spec.alias, holder: spec.holder });
      const found = (await http(app).get('/api/persons').query({ search: spec.dni }).set(admin).expect(200)).body.items;
      expect(found.map((p: { id: string }) => p.id)).toContain(id);
      const byCuit = (await http(app).get('/api/persons').query({ search: spec.cuit }).set(admin).expect(200)).body.items;
      expect(byCuit.map((p: { id: string }) => p.id)).toContain(id);
      // La búsqueda por índice ciego usa la clave de la versión de la inmobiliaria: un alta con el mismo CUIT choca.
      const dup = await http(app).post('/api/persons').set(admin).send({ firstName: 'Repe', lastName: 'Tida', cuit: spec.cuit });
      expect([dup.status, dup.body.error]).toEqual([409, 'PERSON_CUIT_EXISTS']);
    }
    for (const fileId of fileIds) await http(app).get(`/api/files/${fileId}`).set(admin).expect(200);
  }

  beforeAll(async () => {
    process.env.S3_ENDPOINT = 'http://localhost:9000';
    const before = await instance({ 1: K1 }, 1);
    await cleanDatabase();
    testObjectStorage.objects.clear();
    const a = await registerUser(before, { email: 'admin@rotacion.test', password: PASSWORD, firstName: 'Ada', lastName: 'Clave' });
    tenantId = a.user.tenantId;
    admin = { Authorization: `Bearer ${a.accessToken}` };
    for (const spec of PEOPLE) {
      const { cbu, alias, holder, ...person } = spec;
      const created = (await http(before).post('/api/persons').set(admin).send(person).expect(201)).body;
      people.push({ id: created.id, spec });
      if (cbu) {
        await http(before).post(`/api/persons/${created.id}/bank-accounts`).set(admin).send({ currency: 'ARS', cbu, alias, holder, isDefault: true }).expect(201);
      }
    }
    const jpeg = await sharp({ create: { width: 200, height: 100, channels: 3, background: '#445566' } }).jpeg().toBuffer();
    for (let i = 0; i < 3; i++) {
      const res = await http(before)
        .post(`/api/persons/${people[0].id}/documents`)
        .set(admin)
        .field('kind', 'Otro')
        .attach('file', jpeg, { filename: `d${i}.jpg`, contentType: 'image/jpeg' })
        .expect(201);
      fileIds.push(res.body.fileId);
    }
    // La auditoría se escribe en segundo plano: se espera a que llegue y a que esté sellada.
    for (let i = 0; i < 60 && (await raw().auditLog.count({ where: { tenantId, piiKeyVersion: 1 } })) < 3; i++) await new Promise((r) => setTimeout(r, 100));
    await before.close();
    apps.pop();
    after = await instance({ 1: K1, 2: K2 }, 2);
    // Dos bajas de comunicaciones guardadas como HMAC de la versión 1: la dirección de Ana y la de Beto siguen en sus fichas.
    for (const { spec } of people.slice(0, 2)) {
      const hashed = optOutAddressHash(tenantId, 1, MessageChannel.Email, spec.email);
      await raw().$executeRaw`INSERT INTO contact_consents (id, "tenantId", channel, address, status, source, "at")
        VALUES (${randomUUID()}, ${tenantId}, 'Email'::"MessageChannel", ${hashed}, 'OptOut'::"ConsentStatus", 'Manual'::"ConsentSource", now())`;
    }
  }, 240000);

  afterAll(async () => {
    for (const app of apps) await app.close();
    await cleanDatabase();
    testObjectStorage.objects.clear();
    delete process.env.S3_ENDPOINT;
  });

  it('CP-4800 — antes de rotar todo está en la versión 1 y, con la V2 activa, el informe en seco cuenta cada clase sin escribir nada', async () => {
    expect(await encVersions()).toEqual({ persons: [1], accounts: [1], audit: [1], files: [1], tenants: [1] });
    const before = await optOuts();
    const dry = await rotate(after, '--a', '2', '--json');
    expect(dry.code).toBe(0);
    const report = json(dry.out);
    expect(report).toMatchObject({ dryRun: true, toVersion: 2, testigo: true });
    expect(report.encontrado).toMatchObject({ personas: 3, cuentas: 2, inmobiliarias: 1, bajas: 2, archivos: 3 });
    expect(report.encontrado.auditoria).toBeGreaterThanOrEqual(3);
    expect(report.rotado).toEqual({ personas: 0, cuentas: 0, auditoria: 0, inmobiliarias: 0, bajas: 0, archivos: 0 });
    expect(await encVersions()).toEqual({ persons: [1], accounts: [1], audit: [1], files: [1], tenants: [1] });
    expect(await optOuts()).toEqual(before);
    // El testigo de la V2 quedó sellado al dejar el anillo listo.
    expect([...store.rows.keys()].sort()).toEqual([1, 2]);
  }, 120000);

  it('CP-4801 — escribir pide --aplicar, la base, su huella y quién opera; el destino tiene que ser la versión activa', async () => {
    const env = json((await rotate(after, '--env-check', '--json')).out);
    const refused = async (...args: string[]) => (await rotate(after, '--a', '2', '--aplicar', ...args)).code;
    expect(await refused()).toBe(2);
    expect(await refused('--base', env.base, '--huella-base', 'otra', '--huella-clave', env.huellaActiva, '--operator', 'x')).toBe(2);
    expect(await refused('--base', 'otra-base', '--huella-base', env.huellaBase, '--huella-clave', env.huellaActiva, '--operator', 'x')).toBe(2);
    expect(await refused('--base', env.base, '--huella-base', env.huellaBase, '--huella-clave', env.huellaActiva)).toBe(2);
    expect((await rotate(after, '--a', '1', '--aplicar', ...(await guard(after)))).out).toContain('TARGET_NOT_ACTIVE');
    expect(await encVersions()).toEqual({ persons: [1], accounts: [1], audit: [1], files: [1], tenants: [1] });
  }, 120000);

  it('CP-4802 — una corrida interrumpida deja lo hecho y la siguiente sigue con lo que quedó en la versión vieja', async () => {
    const original = PiiService.prototype.reseal;
    let calls = 0;
    const spy = jest.spyOn(PiiService.prototype, 'reseal').mockImplementation(function (this: PiiService, ...args: Parameters<PiiService['reseal']>) {
      if (++calls === 3) throw new Error('corte');
      return original.apply(this, args);
    });
    let first;
    try {
      first = await rotate(after, '--a', '2', '--aplicar', ...(await guard(after)), '--json');
    } finally {
      spy.mockRestore();
    }
    expect(first.code).toBe(1);
    const partial = json(first.out);
    expect(partial.errores.length).toBeGreaterThan(0);
    expect(partial.errores[0]).toMatchObject({ tabla: expect.stringMatching(/persons|person_bank_accounts/), campo: 'cifrado' });
    expect(JSON.stringify(partial)).not.toMatch(/20-12345678-6|12345678|0170099220000067797370/);
    // Lo hecho queda; algo quedó en la versión vieja y la verificación lo ve.
    const mid = await encVersions();
    expect([...mid.persons, ...mid.accounts]).toEqual(expect.arrayContaining([1, 2]));
    expect((await rotate(after, '--a', '2', '--verificar')).code).toBe(1);
    // La siguiente corrida termina lo que falta.
    const second = await rotate(after, '--a', '2', '--aplicar', ...(await guard(after)), '--json');
    expect(second.code).toBe(0);
    expect(json(second.out)).toMatchObject({ errores: [], restante: { personas: 0, cuentas: 0, auditoria: 0, inmobiliarias: 0, bajas: 0, archivos: 0 } });
    expect(await encVersions()).toEqual({ persons: [2], accounts: [2], audit: [2], files: [2], tenants: [2] });
  }, 180000);

  it('CP-4803 — después de rotar, las lecturas, la búsqueda por documento y los duplicados por índice ciego siguen funcionando', async () => {
    await readsEverything(after);
    // Los índices ciegos están calculados con la clave de la versión 2: un alta nueva con otro CUIT no choca.
    await http().post('/api/persons').set(admin).send({ firstName: 'Nueva', lastName: 'Persona', cuit: '20-40111222-8', dni: '40111222' }).expect(201);
    expect((await after.get(PiiBackfillService).verify()).mismatches).toEqual([]);
    expect((await rotate(after, '--a', '2', '--verificar')).code).toBe(0);
    expect((await rotate(after, '--a', '2', '--verificar')).code).toBe(0);
  }, 120000);

  it('CP-4804 — las bajas de comunicaciones se vuelven a calcular con la versión 2 y se siguen respetando', async () => {
    const rows = await optOuts();
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.address).toMatch(/^hmac:2:[0-9a-f]{32}$/);
    for (const { spec } of people.slice(0, 2)) {
      const forms = await consentAddressForms(rawPrisma(), tenantId, MessageChannel.Email, spec.email);
      const found = await raw().contactConsent.count({ where: { tenantId, address: { in: forms } } });
      expect(found).toBe(1);
    }
    // Una dirección que no era de ninguna baja sigue sin estarlo.
    const none = await consentAddressForms(rawPrisma(), tenantId, MessageChannel.Email, people[2].spec.email);
    expect(await raw().contactConsent.count({ where: { tenantId, address: { in: none } } })).toBe(0);
  });

  it('CP-4805 — una segunda corrida no cambia nada y la clave 1 ya no está en uso', async () => {
    const snapshot = await raw().$queryRaw<Array<{ id: string; enc: Buffer | null }>>`SELECT id, "cuitEnc" AS enc FROM persons ORDER BY id`;
    const again = await rotate(after, '--a', '2', '--aplicar', ...(await guard(after)), '--json');
    expect(again.code).toBe(0);
    expect(json(again.out)).toMatchObject({ encontrado: { personas: 0, cuentas: 0, auditoria: 0, inmobiliarias: 0, bajas: 0, archivos: 0 }, versionesEnUso: [2] });
    const now = await raw().$queryRaw<Array<{ id: string; enc: Buffer | null }>>`SELECT id, "cuitEnc" AS enc FROM persons ORDER BY id`;
    expect(now.map((r) => (r.enc ? Buffer.compare(r.enc, snapshot.find((s) => s.id === r.id)!.enc!) : 0))).toEqual(now.map(() => 0));
    expect(await after.get<KeyVersionsInUse>(KEY_VERSIONS_IN_USE)()).toEqual([2]);
    // Una fila `Rewrap` de operador por archivo.
    const log = await raw().sensitiveAccessLog.findMany({ where: { tenantId, action: 'Rewrap' } });
    expect(log).toHaveLength(3);
    expect(log.every((r) => r.actorType === 'Operator' && r.actorId === 'operadora')).toBe(true);
  });

  it('CP-4806 — una baja cuya dirección ya no está en ninguna ficha conserva su versión, se sigue respetando y la clave 1 sigue en uso', async () => {
    const orphan = optOutAddressHash(tenantId, 1, MessageChannel.Email, 'suprimida@rotacion.test')!;
    const id = randomUUID();
    await raw().$executeRaw`INSERT INTO contact_consents (id, "tenantId", channel, address, status, source, "at")
      VALUES (${id}, ${tenantId}, 'Email'::"MessageChannel", ${orphan}, 'OptOut'::"ConsentStatus", 'Manual'::"ConsentSource", now())`;
    // Cualquier inmobiliaria pendiente la dejaría sin volver a calcular: se la lleva a la versión 1 y se rota de nuevo.
    await raw().$executeRaw`UPDATE tenants SET "piiIndexKeyVersion" = 1 WHERE id = ${tenantId}`;
    const res = await rotate(after, '--a', '2', '--aplicar', ...(await guard(after)), '--json');
    expect(res.code).toBe(0);
    expect(json(res.out)).toMatchObject({ bajasSinDireccion: 1, versionesEnUso: [1, 2] });
    expect((await optOuts()).find((r) => r.id === id)!.address).toBe(orphan);
    const forms = await consentAddressForms(rawPrisma(), tenantId, MessageChannel.Email, 'suprimida@rotacion.test');
    expect(forms).toContain(orphan);
    expect(await after.get<KeyVersionsInUse>(KEY_VERSIONS_IN_USE)()).toContain(1);
    await raw().contactConsent.delete({ where: { id } });
    expect(await after.get<KeyVersionsInUse>(KEY_VERSIONS_IN_USE)()).toEqual([2]);
  }, 120000);

  it('CP-4814 — una ficha escrita con el índice de la versión vieja en una inmobiliaria ya rotada la ve la verificación, que dice cómo corregirla, y --aplicar la corrige', async () => {
    const cora = people[2];
    // Se deja el índice del CUIT de Cora como lo habría calculado con la versión 1 (un valor que no es el de la versión 2).
    const v1 = (after.get(PiiService) as PiiService).index(tenantId, 1, 'cuit', '20301112220');
    const v2 = (after.get(PiiService) as PiiService).index(tenantId, 2, 'cuit', '20301112220');
    expect(v1).not.toBe(v2);
    await raw().$executeRaw`UPDATE persons SET "cuitBidx" = ${v1} WHERE id = ${cora.id}`;
    const verify = await rotate(after, '--a', '2', '--verificar');
    expect(verify.code).toBe(1);
    expect(verify.out).toContain(`persons ${cora.id} cuitBidx`);
    expect(verify.out).toContain('índice ciego de otra versión');
    expect(verify.out).toContain('rotar-clave-de-datos --a 2 --aplicar');
    const fixed = json((await rotate(after, '--a', '2', '--aplicar', ...(await guard(after)), '--json')).out);
    expect(fixed).toMatchObject({ indicesCorregidos: 1, errores: [] });
    expect((await raw().$queryRaw<Array<{ b: string }>>`SELECT "cuitBidx" AS b FROM persons WHERE id = ${cora.id}`)[0].b).toBe(v2);
    expect((await rotate(after, '--a', '2', '--verificar')).code).toBe(0);
    const dup = await http().post('/api/persons').set(admin).send({ firstName: 'Repe', lastName: 'Tida', cuit: cora.spec.cuit });
    expect([dup.status, dup.body.error]).toEqual([409, 'PERSON_CUIT_EXISTS']);
  }, 120000);

  it('CP-4815 — una fila con forma de baja pero mal formada no cambia las versiones en uso, se informa y la API sigue lista', async () => {
    const ids = [randomUUID(), randomUUID()];
    for (const [i, address] of ['hmac:9:a@b.co', 'hmac:7:'].entries()) {
      await raw().$executeRaw`INSERT INTO contact_consents (id, "tenantId", channel, address, status, source, "at")
        VALUES (${ids[i]}, ${tenantId}, 'Email'::"MessageChannel", ${address}, 'OptOut'::"ConsentStatus", 'Manual'::"ConsentSource", now())`;
    }
    expect(await after.get<KeyVersionsInUse>(KEY_VERSIONS_IN_USE)()).toEqual([2]);
    expect(await after.get(KeyringService).verify()).toBe('ready');
    const report = json((await rotate(after, '--a', '2', '--aplicar', ...(await guard(after)), '--json')).out);
    expect(report).toMatchObject({ bajasMalformadas: 2, bajasSinDireccion: 0, versionesEnUso: [2] });
    expect(report.restante.bajas).toBe(0);
    await http().get('/api/persons').set(admin).expect(200);
    await raw().contactConsent.deleteMany({ where: { id: { in: ids } } });
  }, 120000);

  it('CP-4816 — escribir pide la huella de la clave nueva de la custodia y se niega si no coincide con la cargada', async () => {
    const args = await guard(after);
    const withoutKey = args.filter((_, i) => args[i] !== '--huella-clave' && args[i - 1] !== '--huella-clave');
    const missing = await rotate(after, '--a', '2', '--aplicar', ...withoutKey);
    expect([missing.code, missing.out]).toEqual([2, expect.stringContaining('--huella-clave')]);
    const wrong = await rotate(after, '--a', '2', '--aplicar', ...withoutKey, '--huella-clave', 'ffffffffffff');
    expect([wrong.code, wrong.out]).toEqual([2, expect.stringContaining('no coincide con la de la custodia')]);
    process.env.DATA_KEY_CUSTODY_FINGERPRINT = args[args.indexOf('--huella-clave') + 1];
    try {
      expect((await rotate(after, '--a', '2', '--aplicar', ...withoutKey)).code).toBe(0);
    } finally {
      delete process.env.DATA_KEY_CUSTODY_FINGERPRINT;
    }
  }, 120000);

  it('CP-4817 — la importación por archivo lee la versión del índice y guarda la ficha en una sola transacción: espera a una rotación y queda con el índice de la versión vigente', async () => {
    const csv = 'nombre,apellido,cuit\nDora,Importada,20-40222333-3\n';
    const upload = await http().post('/api/import/upload').set(admin).attach('file', Buffer.from(csv), 'personas.csv').expect(201);
    let done = false;
    let pending: Promise<request.Response> | undefined;
    await raw().$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM tenants WHERE id = ${tenantId} FOR UPDATE`;
      pending = http()
        .post('/api/import/execute')
        .set(admin)
        .send({
          fileId: upload.body.fileId,
          entityType: 'person',
          columnMappings: [
            { sourceColumn: 'nombre', targetField: 'firstName' },
            { sourceColumn: 'apellido', targetField: 'lastName' },
            { sourceColumn: 'cuit', targetField: 'cuit' },
          ],
        })
        .then((res) => {
          done = true;
          return res;
        });
      await new Promise((r) => setTimeout(r, 800));
      expect(done).toBe(false);
    });
    const res = await pending!;
    expect(res.body.importedRows).toBe(1);
    expect((await after.get(PiiBackfillService).verify()).mismatches).toEqual([]);
  }, 120000);

  it('CP-4807 — con solo la clave 2 configurada la aplicación abre todo: la 1 se puede retirar', async () => {
    await after.close();
    apps.splice(apps.indexOf(after), 1);
    const onlyV2 = await instance({ 2: K2 }, 2);
    expect(onlyV2.get(KeyringService).state).toBe('ready');
    after = onlyV2;
    await readsEverything(onlyV2);
  }, 120000);
});
