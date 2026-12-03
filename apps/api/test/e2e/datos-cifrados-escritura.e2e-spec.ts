import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { KEY_VERSIONS_IN_USE, KeyringService, type KeyVersionsInUse } from '../../src/common/file-crypto/keyring.service';
import { identityKeys } from '../../src/common/pii/identity-keys';
import { PiiBackfillService } from '../../src/common/pii/pii-backfill.service';
import { PiiWriteBypassError } from '../../src/common/pii/pii-write-guard.extension';
import { PiiService } from '../../src/common/pii/pii.service';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { runPiiBackfillCommand } from '../../src/operations/pii-backfill.cli';
import { asPlain, rawPrisma } from '../helpers/raw-prisma';
import { cleanDatabase, piiLeakHits, piiLeakIn, registerUser, setupTestApp, teardownTestApp } from '../helpers/test-utils';
import { seedBankAccount, seedPerson } from '../../src/common/pii/pii.testing';

const CBU = '0170099220000067797370';
const CBU_2 = '0110599520000012345678';

type Sealed = {
  id: string;
  cuit: string | null;
  dni: string | null;
  cuitEnc: Buffer | null;
  dniEnc: Buffer | null;
  cuitBidx: string | null;
  dniBidx: string | null;
  cuilDniBidx: string | null;
};
type SealedAccount = { id: string; cbu: string | null; alias: string | null; holder: string | null; cbuEnc: Buffer | null; aliasEnc: Buffer | null; holderEnc: Buffer | null };

/**
 * Escritura cifrada de los datos personales (ADR-0027): cada camino que escribe CUIT, DNI, CBU, alias o titular deja su
 * cifrado y los índices ciegos, y ningún texto en claro. La guarda de escritura falla ante una escritura que se salte
 * `PiiService`. El relleno cifra y vacía lo que haya dejado un escritor anterior.
 */
describe('Datos personales cifrados: escritura y relleno (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let pii: PiiService;
  let backfill: PiiBackfillService;
  let token: string;
  let tenantId: string;
  const http = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${token}` });
  const raw = rawPrisma;

  beforeAll(async () => {
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
    pii = app.get(PiiService);
    backfill = app.get(PiiBackfillService);
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await teardownTestApp();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const admin = await registerUser(app, {
      email: `pii-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@test.com`,
      password: 'Password123!',
      firstName: 'Admin',
      lastName: 'Prueba',
    });
    token = admin.accessToken;
    tenantId = admin.user.tenantId;
  });

  const personRow = async (id: string): Promise<Sealed> =>
    (await raw().$queryRaw<Sealed[]>`SELECT id, cuit, dni, "cuitEnc", "dniEnc", "cuitBidx", "dniBidx", "cuilDniBidx" FROM persons WHERE id = ${id}`)[0];
  const accountsOf = (personId: string) =>
    raw().$queryRaw<SealedAccount[]>`SELECT id, cbu, alias, holder, "cbuEnc", "aliasEnc", "holderEnc" FROM person_bank_accounts WHERE "personId" = ${personId} ORDER BY "createdAt"`;
  /** Filas como las deja un escritor anterior: texto en claro sin cifrado (por SQL, la única forma que queda de escribirlo). */
  const insertLegacy = async (spec: { id?: string; cuit?: string | null; dni?: string | null; cbu?: string | null; alias?: string | null; holder?: string | null; name?: string }) => {
    const id = spec.id ?? randomUUID();
    await raw().$executeRaw`INSERT INTO persons (id, "tenantId", "firstName", "lastName", cuit, dni, "updatedAt")
      VALUES (${id}, ${tenantId}, ${spec.name ?? 'Vieja'}, 'Fila', ${spec.cuit ?? null}, ${spec.dni ?? null}, now())`;
    const accountId = randomUUID();
    await raw().$executeRaw`INSERT INTO person_bank_accounts (id, "tenantId", "personId", currency, cbu, alias, holder, "isDefault", "updatedAt")
      VALUES (${accountId}, ${tenantId}, ${id}, 'ARS'::"Currency", ${spec.cbu ?? null}, ${spec.alias ?? null}, ${spec.holder ?? null}, true, now())`;
    return { id, accountId };
  };
  const legacy = async (n: number) => {
    const rows: Array<{ id: string; cuit: string; dni: string; alias: string }> = [];
    for (let i = 0; i < n; i++) {
      const row = { cuit: `2011111${String(1000 + i)}`.slice(0, 11), dni: `3011${String(1000 + i)}`, alias: `vieja.${i}.alias` };
      const { id } = await insertLegacy({ ...row, cbu: CBU, holder: 'Vieja Fila', name: `Vieja${i}` });
      rows.push({ id, ...row });
    }
    return rows;
  };
  const create = async (body: Record<string, unknown>) =>
    (await http().post('/api/persons').set(auth()).send({ firstName: 'Ana', lastName: 'Pérez', ...body }).expect(201)).body;
  /** Lo que tiene que haber para una persona con ese CUIT y DNI: el texto, el cifrado que abre con su id y los tres índices. */
  const expectSealed = (row: Sealed, expected: { cuit: string | null; dni: string | null; personType?: string }) => {
    // El texto en claro ya no se guarda: las columnas quedan vacías y el valor sale del cifrado.
    expect(row.cuit).toBeNull();
    expect(row.dni).toBeNull();
    expect(row.cuitEnc ? pii.open('cuit', tenantId, row.id, row.cuitEnc) : null).toBe(expected.cuit);
    expect(row.dniEnc ? pii.open('dni', tenantId, row.id, row.dniEnc) : null).toBe(expected.dni);
    const keys = identityKeys({ ...expected, personType: expected.personType ?? 'Fisica' });
    expect(row.cuitBidx).toBe(keys.cuit ? pii.index(tenantId, 1, 'cuit', keys.cuit) : null);
    expect(row.dniBidx).toBe(keys.dni ? pii.index(tenantId, 1, 'dni', keys.dni) : null);
    expect(row.cuilDniBidx).toBe(keys.cuilDni ? pii.index(tenantId, 1, 'dni', keys.cuilDni) : null);
  };
  const expectAccount = (a: SealedAccount, expected: { cbu: string | null; alias: string | null; holder: string | null }) => {
    expect({ cbu: a.cbu, alias: a.alias, holder: a.holder }).toEqual({ cbu: null, alias: null, holder: null });
    for (const field of ['cbu', 'alias', 'holder'] as const) {
      const sealed = a[`${field}Enc`];
      expect(sealed ? pii.open(field, tenantId, a.id, sealed) : null).toBe(expected[field]);
    }
  };

  it('CP-4050 — el alta con CUIT, DNI y cuenta deja el cifrado que abre con el id de esa fila y los índices, sin texto en claro', async () => {
    const body = await create({ cuit: '20-12345678-6', dni: '12.345.678', cbu: CBU, bankAlias: 'ana.perez' });
    // La respuesta sigue trayendo el documento (se lee descifrado).
    expect(body.cuit).toBe('20-12345678-6');
    expectSealed(await personRow(body.id), { cuit: '20-12345678-6', dni: '12.345.678' });
    const [account] = await accountsOf(body.id);
    expectAccount(account, { cbu: CBU, alias: 'ana.perez', holder: 'Ana Pérez' });

    const row = await personRow(body.id);
    // Atado a su fila: copiado a otra no abre.
    expect(() => pii.open('cuit', tenantId, randomUUID(), row.cuitEnc!)).toThrow();
  });

  it('CP-4051 — un PATCH que solo cambia el DNI vuelve a sellar los tres con el CUIT de la ficha', async () => {
    const { id } = await create({ cuit: '20-12345678-6', dni: '12345678' });
    const before = await personRow(id);
    await http().patch(`/api/persons/${id}`).set(auth()).send({ dni: '30111222' }).expect(200);
    const after = await personRow(id);
    expectSealed(after, { cuit: '20-12345678-6', dni: '30111222' });
    expect(Buffer.compare(after.dniEnc!, before.dniEnc!)).not.toBe(0);
    expect(after.cuitBidx).toBe(before.cuitBidx);
    // Una edición que no toca documentos no cambia el cifrado.
    await http().patch(`/api/persons/${id}`).set(auth()).send({ phone: '+5411-0000-0000' }).expect(200);
    expect(Buffer.compare((await personRow(id)).dniEnc!, after.dniEnc!)).toBe(0);
  });

  it('CP-4850 — con el texto en claro vacío (estado posterior al retiro), un PATCH de DNI o de tipo no borra el otro dato de identidad', async () => {
    const { id } = await create({ cuit: '20-12345678-6', dni: '12345678' });
    await raw().$executeRaw`ALTER TABLE persons DISABLE TRIGGER USER`;
    try {
      await raw().$executeRaw`UPDATE persons SET cuit = NULL, dni = NULL WHERE id = ${id}`;
    } finally {
      await raw().$executeRaw`ALTER TABLE persons ENABLE TRIGGER USER`;
    }
    await http().patch(`/api/persons/${id}`).set(auth()).send({ dni: '30111222' }).expect(200);
    const afterDni = await personRow(id);
    expect(afterDni.cuitEnc).not.toBeNull();
    expect(pii.open('cuit', tenantId, id, afterDni.cuitEnc!)).toBe('20-12345678-6');
    expect(afterDni.cuitBidx).not.toBeNull();
    expect(pii.open('dni', tenantId, id, afterDni.dniEnc!)).toBe('30111222');
    await raw().$executeRaw`ALTER TABLE persons DISABLE TRIGGER USER`;
    try {
      await raw().$executeRaw`UPDATE persons SET cuit = NULL, dni = NULL WHERE id = ${id}`;
    } finally {
      await raw().$executeRaw`ALTER TABLE persons ENABLE TRIGGER USER`;
    }
    await http().patch(`/api/persons/${id}`).set(auth()).send({ personType: 'Juridica' }).expect(200);
    const afterType = await personRow(id);
    expect(pii.open('cuit', tenantId, id, afterType.cuitEnc!)).toBe('20-12345678-6');
    expect(pii.open('dni', tenantId, id, afterType.dniEnc!)).toBe('30111222');
  });

  it('CP-4052 — pasar a persona jurídica, o vaciar el CUIT, deja las columnas cifradas coherentes', async () => {
    const { id } = await create({ cuit: '20-12345678-6' });
    expect((await personRow(id)).dniBidx).not.toBeNull();
    await http().patch(`/api/persons/${id}`).set(auth()).send({ personType: 'Juridica' }).expect(200);
    expectSealed(await personRow(id), { cuit: '20-12345678-6', dni: null, personType: 'Juridica' });
    await http().patch(`/api/persons/${id}`).set(auth()).send({ cuit: null }).expect(200);
    const cleared = await personRow(id);
    expect([cleared.cuit, cleared.cuitEnc, cleared.cuitBidx, cleared.dniBidx, cleared.cuilDniBidx]).toEqual([null, null, null, null, null]);
  });

  it('CP-4053 — las cuentas creadas por POST y editadas por PATCH quedan selladas', async () => {
    const { id } = await create({});
    const created = await http().post(`/api/persons/${id}/bank-accounts`).set(auth()).send({ currency: 'ARS', cbu: CBU, alias: 'ana.uno' }).expect(201);
    let [account] = await accountsOf(id);
    expect(account.id).toBe(created.body.id);
    expectAccount(account, { cbu: CBU, alias: 'ana.uno', holder: 'Ana Pérez' });

    await http().patch(`/api/persons/${id}/bank-accounts/${account.id}`).set(auth()).send({ alias: 'ana.dos', holder: 'Ana P.' }).expect(200);
    [account] = await accountsOf(id);
    expectAccount(account, { cbu: CBU, alias: 'ana.dos', holder: 'Ana P.' });

    await http().patch(`/api/persons/${id}/bank-accounts/${account.id}`).set(auth()).send({ alias: null }).expect(200);
    [account] = await accountsOf(id);
    expectAccount(account, { cbu: CBU, alias: null, holder: 'Ana P.' });
  });

  it('CP-4054 — los proveedores se dan de alta y se editan con su cifrado', async () => {
    const res = await http()
      .post('/api/providers')
      .set(auth())
      .send({ firstName: 'Carlos', lastName: 'Plomero', rubros: ['Plomería'], coverageZones: ['CABA'], cuit: '20-11111111-2', cbu: CBU })
      .expect(201);
    const id = res.body.id;
    expectSealed(await personRow(id), { cuit: '20-11111111-2', dni: null });
    expectAccount((await accountsOf(id))[0], { cbu: CBU, alias: null, holder: 'Carlos Plomero' });
    await http().patch(`/api/providers/${id}`).set(auth()).send({ dni: '28111222' }).expect(200);
    expectSealed(await personRow(id), { cuit: '20-11111111-2', dni: '28111222' });
  });

  it('CP-4055 — el lote de importación crea y corrige personas y cuentas con su cifrado', async () => {
    const run = async (persons: unknown[]) => {
      const res = await http().post('/api/import/batches').set(auth()).send({ dryRun: false, persons }).expect(201);
      expect(JSON.stringify(res.body.rows.filter((r: any) => r.action === 'Error'))).toBe('[]');
      return res;
    };
    await run([
      {
        externalRef: 'P-1',
        firstName: 'Luz',
        lastName: 'Locadora',
        cuit: '27-22333444-5',
        dni: '22333444',
        bankAccounts: [{ currency: 'ARS', cbu: CBU, alias: 'luz.loc', isDefault: true }],
      },
    ]);
    const person = await raw().person.findFirstOrThrow({ where: { externalRef: 'P-1' } });
    expectSealed(await personRow(person.id), { cuit: '27-22333444-5', dni: '22333444' });
    expectAccount((await accountsOf(person.id))[0], { cbu: CBU, alias: 'luz.loc', holder: 'Luz Locadora' });

    await run([{ externalRef: 'P-1', firstName: 'Luz', lastName: 'Locadora', dni: '22333555', bankAccounts: [{ currency: 'ARS', cbu: CBU, alias: 'luz.nueva' }] }]);
    expectSealed(await personRow(person.id), { cuit: '27-22333444-5', dni: '22333555' });
    expectAccount((await accountsOf(person.id))[0], { cbu: CBU, alias: 'luz.nueva', holder: 'Luz Locadora' });
  });

  it('CP-4056 — la unión quita el CUIT y el DNI de la unida (con su cifrado) y se lo pasa a la conservada sellado', async () => {
    const a = await create({ firstName: 'Ana', lastName: 'Uno', cuit: '20-12345678-6', dni: '12345678' });
    const b = await create({ firstName: 'Ana', lastName: 'Uno', email: 'ana@ejemplo.test' });
    await http().post('/api/data-quality/persons/merge').set(auth()).send({ keepId: b.id, mergeIds: [a.id] }).expect(201);
    const loser = await personRow(a.id);
    expect([loser.cuit, loser.cuitEnc, loser.cuitBidx]).toEqual([null, null, null]);
    // El DNI de la unida también queda libre (texto, cifrado e índices) y pasa a la conservada.
    expect([loser.dni, loser.dniEnc, loser.dniBidx, loser.cuilDniBidx]).toEqual([null, null, null, null]);
    expectSealed(loser, { cuit: null, dni: null });
    expectSealed(await personRow(b.id), { cuit: '20-12345678-6', dni: '12345678' });
  });

  it('CP-4057 — la guarda de escritura rechaza un camino que se salta PiiService', async () => {
    await expect(asPlain(prisma.baseClient).person.create({ data: { tenantId, firstName: 'X', lastName: 'Y', cuit: '20-12345678-6' } })).rejects.toBeInstanceOf(PiiWriteBypassError);
    await expect(
      asPlain(prisma.baseClient).person.create({
        data: { tenantId, firstName: 'X', lastName: 'Y', bankAccounts: { create: [{ tenantId, currency: 'ARS', cbu: CBU }] } },
      }),
    ).rejects.toBeInstanceOf(PiiWriteBypassError);
    // El helper de pruebas escribe lo mismo con su cifrado y pasa.
    const seeded = await seedPerson(prisma.baseClient, pii, { tenantId, cuit: '20-12345678-6', dni: '12345678', bankAccounts: [{ cbu: CBU, holder: 'X Y' }] });
    expectSealed(await personRow(seeded.id), { cuit: '20-12345678-6', dni: '12345678' });
    expectAccount((await accountsOf(seeded.id))[0], { cbu: CBU, alias: null, holder: 'X Y' });
  });

  describe('relleno', () => {
    it('CP-4058 — cifra lo pendiente, una segunda corrida no cambia nada y la verificación sale limpia', async () => {
      const rows = await legacy(5);
      expect(await backfill.countPending()).toEqual({ persons: 5, bankAccounts: 5 });
      const health = await http().get('/api/health');
      expect(health.body.pii).toBe('pending');
      expect(health.body).not.toHaveProperty('piiPending');

      const first = await backfill.run({ batchSize: 2 });
      expect(first).toMatchObject({ persons: 5, bankAccounts: 5, failed: 0, pending: { persons: 0, bankAccounts: 0 } });
      for (const legacyRow of rows) {
        const row = await personRow(legacyRow.id);
        expectSealed(row, { cuit: legacyRow.cuit, dni: legacyRow.dni });
        expect(row.cuitEnc).not.toBeNull();
        const [account] = await accountsOf(legacyRow.id);
        expectAccount(account, { cbu: CBU, alias: legacyRow.alias, holder: 'Vieja Fila' });
      }
      expect((await http().get('/api/health')).body.pii).toBe('ok');

      const snapshot = await raw().$queryRaw<Array<{ id: string; enc: Buffer }>>`SELECT id, "cuitEnc" AS enc FROM persons ORDER BY id`;
      const second = await backfill.run();
      expect(second).toMatchObject({ persons: 0, bankAccounts: 0, failed: 0 });
      const again = await raw().$queryRaw<Array<{ id: string; enc: Buffer }>>`SELECT id, "cuitEnc" AS enc FROM persons ORDER BY id`;
      expect(again.map((r) => Buffer.compare(r.enc, snapshot.find((s) => s.id === r.id)!.enc))).toEqual(again.map(() => 0));

      const report = await backfill.verify();
      expect(report.mismatches).toEqual([]);
      expect(report.pending).toEqual({ persons: 0, bankAccounts: 0 });
      expect(report.checked).toBeGreaterThanOrEqual(10);
    });

    it('CP-4059 — un escritor anterior que escribe texto donde ya hay cifrado no lo deja (el disparador lo vacía y el cifrado sigue describiendo lo guardado); donde no hay cifrado queda pendiente y el relleno lo cifra', async () => {
      const { id } = await create({ cuit: '20-12345678-6', dni: '12345678', cbu: CBU, bankAlias: 'nuevo.alias' });
      const before = await personRow(id);
      await raw().$executeRaw`UPDATE persons SET cuit = '27-22333444-5', dni = '22333444' WHERE id = ${id}`;
      const row = await personRow(id);
      expect([row.cuit, row.dni]).toEqual([null, null]);
      expect([Buffer.compare(row.cuitEnc!, before.cuitEnc!), Buffer.compare(row.dniEnc!, before.dniEnc!)]).toEqual([0, 0]);
      const [account] = await accountsOf(id);
      await raw().$executeRaw`UPDATE person_bank_accounts SET alias = 'viejo.alias', cbu = '0000000000000000000000' WHERE id = ${account.id}`;
      expectAccount((await accountsOf(id))[0], { cbu: CBU, alias: 'nuevo.alias', holder: 'Ana Pérez' });
      expect(await backfill.countPending()).toEqual({ persons: 0, bankAccounts: 0 });

      // Una fila sin cifrado sí queda pendiente: el relleno la cifra y vacía el texto.
      const [pending] = await legacy(1);
      expect(await backfill.countPending()).toEqual({ persons: 1, bankAccounts: 1 });
      await backfill.run();
      expectSealed(await personRow(pending.id), { cuit: pending.cuit, dni: pending.dni });
      expect((await backfill.verify()).mismatches).toEqual([]);
    });

    it('CP-4060 — dos corridas a la vez no se pisan: cada fila se cifra una sola vez', async () => {
      await legacy(6);
      const [a, b] = await Promise.all([backfill.run({ batchSize: 2 }), backfill.run({ batchSize: 2 })]);
      expect(a.persons + b.persons).toBe(6);
      expect(a.bankAccounts + b.bankAccounts).toBe(6);
      expect(a.failed + b.failed).toBe(0);
      expect((await backfill.verify()).mismatches).toEqual([]);
    });

    it('CP-4061 — el relleno es reanudable: con un tope de filas deja el resto pendiente y la siguiente corrida sigue', async () => {
      await legacy(4);
      const partial = await backfill.run({ batchSize: 1, maxRows: 2 });
      expect(partial.persons).toBe(2);
      expect((await backfill.countPending()).persons).toBe(2);
      await backfill.run();
      expect(await backfill.countPending()).toEqual({ persons: 0, bankAccounts: 0 });
    });

    it('CP-4062 — los valores ilegibles quedan pendientes y se cuentan como error sin cortar el resto', async () => {
      const [good] = await legacy(1);
      const bad = randomUUID();
      // Un titular más largo que el tope de un campo cifrado no se puede sellar.
      await insertLegacy({ id: bad, name: 'Mala', holder: 'x'.repeat(1100) });
      const report = await backfill.run();
      expect(report.failed).toBe(1);
      // Dice cuál: tabla, id y campo, nunca el valor.
      const [account] = await accountsOf(bad);
      expect(report.failures).toEqual([{ table: 'person_bank_accounts', id: account.id, field: 'holder' }]);
      expect(JSON.stringify(report)).not.toContain('xxxxxxxx');
      const out: string[] = [];
      await runPiiBackfillCommand(app, [], (t) => out.push(t));
      expect(out.join('')).toContain(`person_bank_accounts ${account.id} holder`);
      expect(report.pending).toEqual({ persons: 0, bankAccounts: 1 });
      expect((await personRow(good.id)).cuitEnc).not.toBeNull();
    });

    it('CP-4063 — el comando verifica sin escribir y cifra sin opciones; con pendientes la verificación sale con 1', async () => {
      await legacy(2);
      const out: string[] = [];
      const write = (t: string) => out.push(t);
      expect(await runPiiBackfillCommand(app, ['--verificar'], write)).toBe(1);
      expect(out.join('')).toContain('Pendientes: 2 personas y 2 cuentas');
      expect(await backfill.countPending()).toEqual({ persons: 2, bankAccounts: 2 });
      expect(await runPiiBackfillCommand(app, [], write)).toBe(0);
      expect(await runPiiBackfillCommand(app, ['--verificar', '--json'], write)).toBe(0);
      expect(JSON.parse(out[out.length - 1])).toMatchObject({ pending: { persons: 0, bankAccounts: 0 }, mismatches: [] });
      // La salida no trae ningún dato personal.
      expect(out.join('')).not.toContain(CBU);
      expect(await runPiiBackfillCommand(app, ['--lote', '0'], write)).toBe(2);
    });

    it('CP-4064 — una cuenta con el cifrado manipulado se informa en la verificación, sin el valor', async () => {
      const { id } = await create({ cbu: CBU });
      const [account] = await accountsOf(id);
      await raw().$executeRaw`UPDATE person_bank_accounts SET "cbuEnc" = "holderEnc" WHERE id = ${account.id}`;
      await seedBankAccount(prisma.baseClient, pii, { tenantId, personId: id, cbu: CBU_2, alias: 'otra.cuenta' });
      const report = await backfill.verify();
      expect(report.mismatches).toEqual([{ table: 'person_bank_accounts', id: account.id, field: 'cbu' }]);
    });
  });

  it('CP-4068 — sin clave la alta con documento da 503 DATA_KEY_UNAVAILABLE y no escribe nada; con la verificación pendiente la escritura la reintenta y sella; el relleno completa lo que quedó pendiente', async () => {
    const keyring = app.get(KeyringService) as any;
    const registry = (pii as any).keys;
    const loaded = keyring.keyring;
    try {
      // Sin clave configurada (estado definitivo): los índices ciegos deciden los duplicados, así que no se escribe nada.
      registry.clear();
      keyring.current = 'key-missing';
      const refused = await http().post('/api/persons').set(auth()).send({ firstName: 'Ana', lastName: 'Pérez', cuit: '20-12345678-6', dni: '12345678' });
      expect(refused.status).toBe(503);
      expect(refused.body.error).toBe('DATA_KEY_UNAVAILABLE');
      expect(await raw().person.count({ where: { tenantId } })).toBe(0);
      // Sin documento no hace falta la clave.
      await create({ firstName: 'Sin', lastName: 'Documento' });
      expect(await raw().person.count({ where: { tenantId } })).toBe(1);

      // La verificación todavía no se hizo (base lenta al arrancar): la escritura la reintenta y sella.
      registry.clear();
      keyring.keyring = loaded;
      keyring.current = 'unverified';
      const sealed = await create({ cuit: '27-22333444-5' });
      expectSealed(await personRow(sealed.id), { cuit: '27-22333444-5', dni: null });
      expect(keyring.current).toBe('ready');

      // Una fila que quedó pendiente (la dejó un escritor anterior) la completa el relleno.
      const pending = await insertLegacy({ name: 'Pen', cuit: '20-12345678-6', dni: '30111222' });
      expect(await backfill.countPending()).toEqual({ persons: 1, bankAccounts: 0 });
      await backfill.run();
      expectSealed(await personRow(pending.id), { cuit: '20-12345678-6', dni: '30111222' });
      expect((await backfill.verify()).mismatches).toEqual([]);
    } finally {
      keyring.keyring = loaded;
      keyring.current = 'unverified';
      await keyring.verify();
    }
  });

  it('CP-4069 — el disparador no deja texto en claro donde hay cifrado, columna por columna, y respeta el texto donde no lo hay', async () => {
    const { id } = await create({ cuit: '20-12345678-6', cbu: CBU, bankAlias: 'ana.perez' });
    const [account] = await accountsOf(id);
    // La persona no tiene DNI cifrado: el texto del DNI queda (pendiente) y el del CUIT, que sí lo tiene, se vacía.
    await raw().$executeRaw`UPDATE persons SET cuit = '27-22333444-5', dni = '30111222' WHERE id = ${id}`;
    const row = await personRow(id);
    expect([row.cuit, row.dni]).toEqual([null, '30111222']);
    expect(row.dniEnc).toBeNull();
    // Cuenta: el CBU y el alias tienen cifrado y se vacían; un titular sin cifrado queda.
    await raw().$executeRaw`UPDATE person_bank_accounts SET "holderEnc" = NULL, holder = NULL WHERE id = ${account.id}`;
    await raw().$executeRaw`UPDATE person_bank_accounts SET cbu = '1', alias = '2', holder = 'Otro Titular' WHERE id = ${account.id}`;
    const after = (await accountsOf(id))[0];
    expect([after.cbu, after.alias, after.holder]).toEqual([null, null, 'Otro Titular']);
    // Lo pendiente lo ve el relleno (hay texto y su cifrado es null) y lo repone.
    expect(await backfill.countPending()).toEqual({ persons: 1, bankAccounts: 1 });
    await backfill.run();
    expect(await backfill.countPending()).toEqual({ persons: 0, bankAccounts: 0 });
    expectSealed(await personRow(id), { cuit: '20-12345678-6', dni: '30111222' });
    expectAccount((await accountsOf(id))[0], { cbu: CBU, alias: 'ana.perez', holder: 'Otro Titular' });
  });

  it('CP-4150 — la guarda corre siempre (también sin la variable y con warn): falla con un error propio; con off lo rechaza el propio cliente, que ya no tiene la columna', async () => {
    const data = { tenantId, firstName: 'X', lastName: 'Y', cuit: '20-12345678-6' };
    const was = process.env.PII_STRICT_WRITES;
    try {
      for (const value of ['warn', undefined, '1']) {
        if (value === undefined) delete process.env.PII_STRICT_WRITES;
        else process.env.PII_STRICT_WRITES = value;
        await expect(prisma.baseClient.person.create({ data })).rejects.toBeInstanceOf(PiiWriteBypassError);
      }
      process.env.PII_STRICT_WRITES = 'off';
      await expect(prisma.baseClient.person.create({ data })).rejects.toThrow(/Unknown argument `cuit`/);
      await expect(prisma.baseClient.person.findFirst({ where: { cuit: '20-12345678-6' } as never })).rejects.toThrow(/Unknown argument `cuit`/);
      expect(await raw().person.count({ where: { tenantId } })).toBe(0);
    } finally {
      process.env.PII_STRICT_WRITES = was;
    }
  });

  it('CP-4151 — la verificación también revisa una fila con índice y sin cifrado ni texto', async () => {
    const { id } = await create({ firstName: 'Sin', lastName: 'Datos' } as any);
    await raw().$executeRaw`UPDATE persons SET "cuitBidx" = 'manipulado' WHERE id = ${id}`;
    const report = await backfill.verify();
    expect(report.mismatches).toEqual([{ table: 'persons', id, field: 'cuitBidx' }]);
  });

  it('CP-4147 — con datos cifrados, la versión del índice ciego de las inmobiliarias también cuenta como versión en uso', async () => {
    const inUse = app.get<KeyVersionsInUse>(KEY_VERSIONS_IN_USE);
    // Sin ningún valor cifrado ni índice la versión de la inmobiliaria no cuenta (CP-4791): se crea una ficha con DNI.
    await create({ firstName: 'Con', lastName: 'Indice', dni: '31222333' } as any);
    expect(await inUse()).toContain(1);
    await raw().$executeRaw`UPDATE tenants SET "piiIndexKeyVersion" = 7 WHERE id = ${tenantId}`;
    try {
      expect(await inUse()).toContain(7);
    } finally {
      await raw().$executeRaw`UPDATE tenants SET "piiIndexKeyVersion" = 1 WHERE id = ${tenantId}`;
    }
  });

  it('CP-4153 — el centinela de respuestas ve una columna cifrada o un índice (contraprueba), también en una exportación, y no hubo ninguna', async () => {
    expect(piiLeakIn('{"person":{"cuitEnc":"AAAA"}}')).toBe(true);
    expect(piiLeakIn('id,holderEnc\n1,x')).toBe(true);
    expect(piiLeakIn(Buffer.from('{"dniBidx":"a"}'))).toBe(true);
    expect(piiLeakIn('{"cuit":"20-12345678-6","dni":"1"}')).toBe(false);
    // Recorrido por lo que antes no se miraba: exportación, auditoría, calidad de datos, importación y portal.
    const a = await create({ cuit: '20-12345678-6', dni: '12345678', cbu: CBU });
    const b = await create({ cuit: '27-22333444-5', dni: '22333444' });
    await http().get('/api/persons/export/csv').set(auth()).expect(200);
    await http().get('/api/audit-logs?entity=Person').set(auth()).expect(200);
    await http().get('/api/data-quality').set(auth()).expect(200);
    await http().post('/api/data-quality/persons/merge/preview').set(auth()).send({ keepId: a.id, mergeIds: [b.id] }).expect(201);
    await http().post('/api/data-quality/persons/merge').set(auth()).send({ keepId: a.id, mergeIds: [b.id] }).expect(201);
    await http().get('/api/audit-logs?entity=Person').set(auth()).expect(200);
    expect(piiLeakHits()).toEqual([]);
  });

  it('CP-4065 — las versiones de clave en uso incluyen la de los campos cifrados', async () => {
    const inUse = app.get<KeyVersionsInUse>(KEY_VERSIONS_IN_USE);
    await create({ cuit: '20-12345678-6' });
    expect(await inUse()).toContain(1);
    expect(app.get(KeyringService).state).toBe('ready');
  });

  it('CP-4066 — ninguna respuesta lleva columnas cifradas ni índices, ni como clave ni como valor', async () => {
    const created = await create({ cuit: '20-12345678-6', dni: '12345678', cbu: CBU });
    const provider = (await http().post('/api/providers').set(auth()).send({ firstName: 'Pro', lastName: 'Veedor', rubros: ['Gas'], coverageZones: ['CABA'], cuit: '20-11111111-2' }).expect(201)).body;
    const sealed = await personRow(created.id);
    const responses = [
      created,
      (await http().get(`/api/persons/${created.id}`).set(auth()).expect(200)).body,
      (await http().get('/api/persons').set(auth()).expect(200)).body,
      (await http().get(`/api/persons/${created.id}/bank-accounts`).set(auth()).expect(200)).body,
      (await http().patch(`/api/persons/${created.id}`).set(auth()).send({ dni: '30111222' }).expect(200)).body,
      provider,
      (await http().get(`/api/providers/${provider.id}`).set(auth()).expect(200)).body,
      (await http().get('/api/tenants/current').set(auth())).body,
    ];
    const text = JSON.stringify(responses);
    expect(text).not.toMatch(/Enc"|Bidx"|piiIndexKeyVersion/);
    expect(text).not.toContain(sealed.cuitBidx!);
    expect(text).not.toContain(Buffer.from(sealed.cuitEnc!).toString('base64'));
    expect(text).not.toContain(Buffer.from(sealed.cuitEnc!).toString('hex'));
  });
});
