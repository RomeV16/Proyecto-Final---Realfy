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
import { rawPrisma } from '../helpers/raw-prisma';
import { cleanDatabase, registerUser, setupTestApp, teardownTestApp } from '../helpers/test-utils';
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
 * Escritura doble del cifrado de datos personales (ADR-0027, PR2): cada camino que escribe CUIT, DNI, CBU, alias o titular
 * deja también su copia cifrada y los índices ciegos; las lecturas todavía usan el texto en claro. La guarda de escritura
 * está encendida (`PII_STRICT_WRITES=1`): una escritura que se salte `PiiService` falla en lugar de dejar la fila pendiente.
 */
describe('Datos personales cifrados: escritura doble y relleno (e2e)', () => {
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
    process.env.PII_STRICT_WRITES = '1';
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
    pii = app.get(PiiService);
    backfill = app.get(PiiBackfillService);
  });

  afterAll(async () => {
    delete process.env.PII_STRICT_WRITES;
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
  const create = async (body: Record<string, unknown>) =>
    (await http().post('/api/persons').set(auth()).send({ firstName: 'Ana', lastName: 'Pérez', ...body }).expect(201)).body;
  /** Lo que tiene que haber para una persona con ese CUIT y DNI: el texto, el cifrado que abre con su id y los tres índices. */
  const expectSealed = (row: Sealed, expected: { cuit: string | null; dni: string | null; personType?: string }) => {
    expect(row.cuit).toBe(expected.cuit);
    expect(row.dni).toBe(expected.dni);
    expect(row.cuitEnc ? pii.open('cuit', tenantId, row.id, row.cuitEnc) : null).toBe(expected.cuit);
    expect(row.dniEnc ? pii.open('dni', tenantId, row.id, row.dniEnc) : null).toBe(expected.dni);
    const keys = identityKeys({ ...expected, personType: expected.personType ?? 'Fisica' });
    expect(row.cuitBidx).toBe(keys.cuit ? pii.index(tenantId, 1, 'cuit', keys.cuit) : null);
    expect(row.dniBidx).toBe(keys.dni ? pii.index(tenantId, 1, 'dni', keys.dni) : null);
    expect(row.cuilDniBidx).toBe(keys.cuilDni ? pii.index(tenantId, 1, 'dni', keys.cuilDni) : null);
  };
  const expectAccount = (a: SealedAccount, expected: { cbu: string | null; alias: string | null; holder: string | null }) => {
    expect({ cbu: a.cbu, alias: a.alias, holder: a.holder }).toEqual(expected);
    for (const field of ['cbu', 'alias', 'holder'] as const) {
      const sealed = a[`${field}Enc`];
      expect(sealed ? pii.open(field, tenantId, a.id, sealed) : null).toBe(expected[field]);
    }
  };

  it('CP-4050 — el alta con CUIT, DNI y cuenta deja el cifrado que abre con el id de esa fila y los índices; el texto sigue', async () => {
    const body = await create({ cuit: '20-12345678-6', dni: '12.345.678', cbu: CBU, bankAlias: 'ana.perez' });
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

  it('CP-4056 — la unión quita el CUIT de la unida (con su cifrado) y se lo pasa a la conservada sellado', async () => {
    const a = await create({ firstName: 'Ana', lastName: 'Uno', cuit: '20-12345678-6', dni: '12345678' });
    const b = await create({ firstName: 'Ana', lastName: 'Uno', email: 'ana@ejemplo.test' });
    await http().post('/api/data-quality/persons/merge').set(auth()).send({ keepId: b.id, mergeIds: [a.id] }).expect(201);
    const loser = await personRow(a.id);
    expect([loser.cuit, loser.cuitEnc, loser.cuitBidx]).toEqual([null, null, null]);
    // El DNI de la unida se conserva (todavía) y su índice sigue siendo el del DNI propio.
    expectSealed(loser, { cuit: null, dni: '12345678' });
    expectSealed(await personRow(b.id), { cuit: '20-12345678-6', dni: '12345678' });
  });

  it('CP-4057 — la guarda de escritura rechaza un camino que se salta PiiService', async () => {
    await expect(prisma.baseClient.person.create({ data: { tenantId, firstName: 'X', lastName: 'Y', cuit: '20-12345678-6' } })).rejects.toBeInstanceOf(PiiWriteBypassError);
    await expect(
      prisma.baseClient.person.create({
        data: { tenantId, firstName: 'X', lastName: 'Y', bankAccounts: { create: [{ tenantId, currency: 'ARS', cbu: CBU }] } },
      }),
    ).rejects.toBeInstanceOf(PiiWriteBypassError);
    // El helper de pruebas escribe lo mismo con su cifrado y pasa.
    const seeded = await seedPerson(prisma.baseClient, pii, { tenantId, cuit: '20-12345678-6', dni: '12345678', bankAccounts: [{ cbu: CBU, holder: 'X Y' }] });
    expectSealed(await personRow(seeded.id), { cuit: '20-12345678-6', dni: '12345678' });
    expectAccount((await accountsOf(seeded.id))[0], { cbu: CBU, alias: null, holder: 'X Y' });
  });

  describe('relleno', () => {
    /** Filas como las deja un escritor anterior: texto en claro sin cifrado. */
    const legacy = async (n: number) => {
      const ids: string[] = [];
      for (let i = 0; i < n; i++) {
        const id = randomUUID();
        ids.push(id);
        await raw().person.create({
          data: { id, tenantId, firstName: `Vieja${i}`, lastName: 'Fila', cuit: `2011111${String(1000 + i)}`.slice(0, 11), dni: `3011${String(1000 + i)}`, bankAccounts: { create: [{ tenantId, currency: 'ARS', cbu: CBU, alias: `vieja.${i}.alias`, holder: 'Vieja Fila' }] } },
        });
      }
      return ids;
    };

    it('CP-4058 — cifra lo pendiente, una segunda corrida no cambia nada y la verificación sale limpia', async () => {
      const ids = await legacy(5);
      expect(await backfill.countPending()).toEqual({ persons: 5, bankAccounts: 5 });
      const health = await http().get('/api/health');
      expect(health.body.piiPending).toBe(10);

      const first = await backfill.run({ batchSize: 2 });
      expect(first).toMatchObject({ persons: 5, bankAccounts: 5, failed: 0, pending: { persons: 0, bankAccounts: 0 } });
      for (const id of ids) {
        const row = await personRow(id);
        expectSealed(row, { cuit: row.cuit, dni: row.dni });
        expect(row.cuitEnc).not.toBeNull();
        const [account] = await accountsOf(id);
        expectAccount(account, { cbu: CBU, alias: account.alias, holder: 'Vieja Fila' });
      }
      expect((await http().get('/api/health')).body.piiPending).toBe(0);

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

    it('CP-4059 — un escritor viejo que cambia el texto deja el cifrado en null y el relleno lo repone', async () => {
      const { id } = await create({ cuit: '20-12345678-6', dni: '12345678', cbu: CBU });
      await raw().$executeRaw`UPDATE persons SET cuit = '27-22333444-5', dni = '22333444' WHERE id = ${id}`;
      const stale = await personRow(id);
      expect([stale.cuitEnc, stale.dniEnc, stale.cuitBidx, stale.dniBidx, stale.cuilDniBidx]).toEqual([null, null, null, null, null]);
      const [account] = await accountsOf(id);
      await raw().$executeRaw`UPDATE person_bank_accounts SET alias = 'viejo.alias' WHERE id = ${account.id}`;
      expect((await accountsOf(id))[0]).toMatchObject({ cbuEnc: null, aliasEnc: null, holderEnc: null });

      // Un escritor nuevo que cambia el texto y el cifrado a la vez no dispara la limpieza (la creación de arriba lo prueba).
      expect((await backfill.countPending()).persons).toBe(1);
      await backfill.run();
      expectSealed(await personRow(id), { cuit: '27-22333444-5', dni: '22333444' });
      expectAccount((await accountsOf(id))[0], { cbu: CBU, alias: 'viejo.alias', holder: 'Ana Pérez' });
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
      await raw().person.create({ data: { id: bad, tenantId, firstName: 'Mala', lastName: 'Fila', bankAccounts: { create: [{ tenantId, currency: 'ARS', holder: 'x'.repeat(1100) }] } } });
      const report = await backfill.run();
      expect(report.failed).toBe(1);
      expect(report.pending).toEqual({ persons: 0, bankAccounts: 1 });
      expect((await personRow(good)).cuitEnc).not.toBeNull();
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

  it('CP-4065 — las versiones de clave en uso incluyen la de los campos cifrados', async () => {
    const inUse = app.get<KeyVersionsInUse>(KEY_VERSIONS_IN_USE);
    expect(await inUse()).not.toContain(1);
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
