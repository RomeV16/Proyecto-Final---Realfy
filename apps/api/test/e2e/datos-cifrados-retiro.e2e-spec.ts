import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { UserRole } from '@realfy/shared';
import { KEY_VERSIONS_IN_USE, type KeyVersionsInUse } from '../../src/common/file-crypto/keyring.service';
import { PiiBackfillService } from '../../src/common/pii/pii-backfill.service';
import { PiiService } from '../../src/common/pii/pii.service';
import { seedBankAccount, seedPerson } from '../../src/common/pii/pii.testing';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { rawPrisma } from '../helpers/raw-prisma';
import { cleanDatabase, createUserDirect, loginUser, registerUser, setupTestApp, teardownTestApp } from '../helpers/test-utils';

const PASSWORD = 'Password123!';
const CUIT = '20-12345678-6';
const DNI = '30111222';
const CBU = '0170099220000067797370';
const ALIAS = 'centinela.alias.retiro';
const HOLDER = 'Titular Centinela Retiro';
/** Cada forma en que el valor podría aparecer en una fila serializada. */
const NEEDLES = [CUIT, '20123456786', DNI, CBU, ALIAS, HOLDER];

const MIGRATION = join(__dirname, '..', '..', 'prisma', 'migrations', '20261203025700_retiro_del_texto_en_claro', 'migration.sql');
/** El bloque `DO` de la guarda de la migración, tal como corre en un despliegue. */
const guardSql = (): string => {
  const sql = readFileSync(MIGRATION, 'utf8');
  const start = sql.indexOf('DO $$');
  const end = sql.indexOf('END $$;', start);
  if (start < 0 || end < 0) throw new Error('la migración no tiene la guarda');
  return sql.slice(start, end + 'END $$;'.length);
};

/**
 * Retiro del texto en claro de los datos personales y auditoría sellada (ADR-0027): las columnas en claro quedan vacías y
 * fuera del cliente, la lectura sale del cifrado, el relleno cifra y vacía lo que dejó un escritor anterior y sella la
 * auditoría vieja, y la migración se niega a correr con texto sin cifrar.
 */
describe('Datos personales cifrados: retiro del texto en claro (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let pii: PiiService;
  let backfill: PiiBackfillService;
  let token: string;
  let ventas: string;
  let gerente: string;
  let tenantId: string;
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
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
    const tag = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    const admin = await registerUser(app, { email: `retiro-${tag}@test.com`, password: PASSWORD, firstName: 'Admin', lastName: 'Retiro' });
    token = admin.accessToken;
    tenantId = admin.user.tenantId;
    await createUserDirect(prisma, tenantId, { email: `ventas-${tag}@test.com`, password: PASSWORD, role: UserRole.Ventas });
    ventas = (await loginUser(app, `ventas-${tag}@test.com`, PASSWORD)).accessToken;
    await createUserDirect(prisma, tenantId, { email: `gerente-${tag}@test.com`, password: PASSWORD, role: UserRole.Gerente });
    gerente = (await loginUser(app, `gerente-${tag}@test.com`, PASSWORD)).accessToken;
  });

  const createPerson = async (body: Record<string, unknown> = {}) =>
    (await http().post('/api/persons').set(auth(token)).send({ firstName: 'Ana', lastName: 'Pérez', cuit: CUIT, dni: DNI, cbu: CBU, bankAlias: ALIAS, ...body }).expect(201)).body;
  const auditOf = async (entityId: string) => {
    for (let i = 0; i < 40; i++) {
      const rows = await raw().$queryRaw<Array<{ id: string; changes: any; piiKeyVersion: number | null }>>`
        SELECT id, changes, "piiKeyVersion" FROM audit_logs WHERE "entityId" = ${entityId} ORDER BY "createdAt"`;
      if (rows.length) return rows;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('la fila de auditoría no llegó');
  };
  const plaintextCounts = async () => ({
    persons: Number((await raw().$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM persons WHERE cuit IS NOT NULL OR dni IS NOT NULL`)[0].n),
    deprecated: Number((await raw().$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM persons WHERE cbu IS NOT NULL OR "bankAlias" IS NOT NULL OR "bankName" IS NOT NULL`)[0].n),
    accounts: Number((await raw().$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM person_bank_accounts WHERE cbu IS NOT NULL OR alias IS NOT NULL OR holder IS NOT NULL`)[0].n),
  });
  /** Una persona con una cuenta como la deja un escritor anterior: texto en claro, sin cifrado y, si se pide, con las columnas bancarias deprecadas. */
  const insertLegacy = async (spec: { cuit?: string; dni?: string; cbu?: string; alias?: string; holder?: string; deprecated?: boolean; account?: boolean }) => {
    const id = randomUUID();
    await raw().$executeRaw`INSERT INTO persons (id, "tenantId", "firstName", "lastName", cuit, dni, cbu, "bankAlias", "bankName", "updatedAt")
      VALUES (${id}, ${tenantId}, 'Vieja', 'Fila', ${spec.cuit ?? null}, ${spec.dni ?? null}, ${spec.deprecated ? '0000000000000000000099' : null},
              ${spec.deprecated ? 'alias.deprecado' : null}, ${spec.deprecated ? 'Banco Deprecado' : null}, now())`;
    if (spec.account !== false) {
      await raw().$executeRaw`INSERT INTO person_bank_accounts (id, "tenantId", "personId", currency, cbu, alias, holder, "isDefault", "updatedAt")
        VALUES (${randomUUID()}, ${tenantId}, ${id}, 'ARS'::"Currency", ${spec.cbu ?? null}, ${spec.alias ?? null}, ${spec.holder ?? null}, true, now())`;
    }
    return id;
  };

  describe('el texto en claro ya no existe para el cliente', () => {
    it('CP-4765 — una consulta con where { cuit } sobre person falla: Prisma rechaza el campo, y escribirlo falla con el error propio', async () => {
      await expect(prisma.baseClient.person.findMany({ where: { cuit: CUIT } as never })).rejects.toThrow(/Unknown argument `cuit`/);
      await expect(prisma.baseClient.person.findMany({ where: { dni: DNI } as never })).rejects.toThrow(/Unknown argument `dni`/);
      await expect(prisma.baseClient.personBankAccount.findMany({ where: { cbu: CBU } as never })).rejects.toThrow(/Unknown argument `cbu`/);
      await expect(prisma.baseClient.person.findMany({ orderBy: { cuit: 'asc' } as never })).rejects.toThrow(/cuit/);
      // La lectura, en cambio, sale del cifrado.
      const created = await createPerson();
      const read = await prisma.baseClient.person.findFirstOrThrow({ where: { id: created.id }, select: { cuit: true, dni: true } });
      expect({ ...read }).toMatchObject({ cuit: CUIT, dni: DNI });
    });

    it('CP-4766 — barrido: ni el CUIT, ni el DNI, ni el CBU, el alias o el titular aparecen en persons, person_bank_accounts, audit_logs, import_row_logs ni message_outbox', async () => {
      const created = await createPerson();
      await http().patch(`/api/persons/${created.id}`).set(auth(token)).send({ dni: '28999888', phone: '+5411-0000-1111' }).expect(200);
      await http().patch(`/api/persons/${created.id}`).set(auth(token)).send({ dni: DNI }).expect(200);
      const [account] = (await http().get(`/api/persons/${created.id}/bank-accounts`).set(auth(token)).expect(200)).body;
      await http().patch(`/api/persons/${created.id}/bank-accounts/${account.id}`).set(auth(token)).send({ alias: ALIAS, holder: HOLDER }).expect(200);
      // Una importación con filas buenas y malas: los errores de cada fila no repiten el documento.
      const batch = await http()
        .post('/api/import/batches')
        .set(auth(token))
        .send({
          dryRun: false,
          persons: [
            { externalRef: 'R-1', firstName: 'Luz', lastName: 'Importada', cuit: '27-22333444-5', dni: '22333444', bankAccounts: [{ currency: 'ARS', cbu: CBU, alias: ALIAS, isDefault: true }] },
            { externalRef: 'R-2', firstName: 'Mala', lastName: 'Fila', cuit: '20-12345678-1', dni: DNI },
          ],
        })
        .expect(201);
      expect(batch.body.rows.length).toBeGreaterThan(0);
      await auditOf(created.id);
      await new Promise((resolve) => setTimeout(resolve, 300));

      const dumps = {
        persons: await raw().$queryRaw<Array<{ t: string }>>`SELECT to_jsonb(t)::text AS t FROM persons t`,
        person_bank_accounts: await raw().$queryRaw<Array<{ t: string }>>`SELECT to_jsonb(t)::text AS t FROM person_bank_accounts t`,
        audit_logs: await raw().$queryRaw<Array<{ t: string }>>`SELECT to_jsonb(t)::text AS t FROM audit_logs t`,
        import_row_logs: await raw().$queryRaw<Array<{ t: string }>>`SELECT to_jsonb(t)::text AS t FROM import_row_logs t`,
        message_outbox: await raw().$queryRaw<Array<{ t: string }>>`SELECT to_jsonb(t)::text AS t FROM message_outbox t`,
      };
      expect(dumps.persons.length).toBeGreaterThan(1);
      expect(dumps.audit_logs.length).toBeGreaterThan(2);
      expect(dumps.import_row_logs.length).toBeGreaterThan(0);
      const found: string[] = [];
      for (const [table, rows] of Object.entries(dumps)) {
        const text = rows.map((r) => r.t).join('\n');
        for (const needle of [...NEEDLES, '27-22333444-5', '27223334445', '22333444']) if (text.includes(needle)) found.push(`${table}: ${needle.length > 3 ? needle.slice(0, 3) : needle}…`);
      }
      expect(found).toEqual([]);
    });

    it('CP-4767 — después del relleno no queda texto en claro (persona, cuenta ni columnas deprecadas); una fila sembrada solo en claro queda cifrada y vacía, y el valor sigue saliendo por la API', async () => {
      const id = await insertLegacy({ cuit: CUIT, dni: DNI, cbu: CBU, alias: ALIAS, holder: HOLDER, deprecated: true });
      expect(await plaintextCounts()).toEqual({ persons: 1, deprecated: 1, accounts: 1 });
      const health = await http().get('/api/health');
      expect(health.body.pii).toBe('pending');

      const report = await backfill.run();
      expect(report).toMatchObject({ persons: 1, bankAccounts: 1, failed: 0, pending: { persons: 0, bankAccounts: 0 } });
      expect(await plaintextCounts()).toEqual({ persons: 0, deprecated: 0, accounts: 0 });
      expect((await http().get('/api/health')).body.pii).toBe('ok');

      const detail = (await http().get(`/api/persons/${id}`).set(auth(token)).expect(200)).body;
      expect(detail).toMatchObject({ cuit: CUIT, dni: DNI });
      expect(detail.bankAccounts[0]).toMatchObject({ cbu: CBU, alias: ALIAS, holder: HOLDER });
      expect((await backfill.verify()).mismatches).toEqual([]);
      // Una segunda corrida no cambia nada.
      const again = await backfill.run();
      expect(again).toMatchObject({ persons: 0, bankAccounts: 0, auditLogs: 0, failed: 0 });
    });

    it('CP-4768 — el relleno vacía el texto de una fila que ya tenía cifrado sin tocar el cifrado, y no vacía las columnas deprecadas de una persona sin cuenta', async () => {
      const seeded = await seedPerson(prisma.baseClient, pii, { tenantId, firstName: 'Cifrada', lastName: 'Fila', cuit: CUIT, dni: DNI });
      // Un resto en claro junto al cifrado (lo deja una imagen anterior sin el disparador): queda el cifrado, se vacía el texto.
      await raw().$executeRaw`ALTER TABLE persons DISABLE TRIGGER persons_pii_plaintext_null`;
      try {
        await raw().$executeRaw`UPDATE persons SET cuit = ${CUIT}, dni = ${DNI} WHERE id = ${seeded.id}`;
      } finally {
        await raw().$executeRaw`ALTER TABLE persons ENABLE TRIGGER persons_pii_plaintext_null`;
      }
      const sinCuenta = await insertLegacy({ deprecated: true, account: false });
      expect((await plaintextCounts()).persons).toBe(1);
      await backfill.run();
      expect((await plaintextCounts()).persons).toBe(0);
      expect({ ...(await prisma.baseClient.person.findFirstOrThrow({ where: { id: seeded.id }, select: { cuit: true, dni: true } })) }).toMatchObject({ cuit: CUIT, dni: DNI });
      // Sin cuenta no hay otra fuente: el dato bancario deprecado se conserva (y la salud no lo cuenta como pendiente).
      const [kept] = await raw().$queryRaw<Array<{ cbu: string | null }>>`SELECT cbu FROM persons WHERE id = ${sinCuenta}`;
      expect(kept.cbu).toBe('0000000000000000000099');
      expect((await backfill.countPending()).persons).toBe(0);
    });
  });

  describe('auditoría sellada', () => {
    it('CP-4769 — el registro de POST /persons guarda cuit y dni sellados, con la versión de la clave, y nunca el valor', async () => {
      const created = await createPerson();
      const [row] = await auditOf(created.id);
      expect(row.changes.cuit).toEqual({ $sealed: expect.any(String) });
      expect(row.changes.dni).toEqual({ $sealed: expect.any(String) });
      expect(row.changes.firstName).toBe('Ana');
      expect(row.piiKeyVersion).toBe(1);
      const text = JSON.stringify(row.changes);
      for (const needle of NEEDLES) expect(text).not.toContain(needle);
      // Atado a su registro: copiado a otro no abre.
      expect(() => pii.openAuditChanges(tenantId, randomUUID(), row.changes, () => undefined)).not.toThrow();
      let unreadable = 0;
      pii.openAuditChanges(tenantId, randomUUID(), row.changes, () => unreadable++);
      expect(unreadable).toBeGreaterThanOrEqual(2);
    });

    it('CP-4770 — GET /audit-logs muestra los valores a un rol que los lee y los enmascara a quien no los lee (Gerente con la política que se los oculta); nunca devuelve lo sellado ni la versión', async () => {
      const created = await createPerson();
      await auditOf(created.id);
      const policy = (await http().get('/api/tenants/me/read-policy').set(auth(token)).expect(200)).body;
      await http().put('/api/tenants/me/read-policy').set(auth(token)).send({ ...policy, 'persons.document': [UserRole.Admin] }).expect(200);

      const asAdmin = (await http().get(`/api/audit-logs?entity=Person`).set(auth(token)).expect(200)).body.items.find((i: any) => i.entityId === created.id);
      expect(asAdmin.changes).toMatchObject({ cuit: CUIT, dni: DNI });
      const asGerente = await http().get(`/api/audit-logs?entity=Person`).set(auth(gerente)).expect(200);
      const row = asGerente.body.items.find((i: any) => i.entityId === created.id);
      expect(row.changes.cuit ?? null).toBeNull();
      expect(row.changes.dni ?? null).toBeNull();
      expect(JSON.stringify(row)).not.toContain(CUIT);
      const bodies = JSON.stringify(asAdmin) + JSON.stringify(asGerente.body);
      expect(bodies).not.toContain('$sealed');
      expect(bodies).not.toContain('piiKeyVersion');
    });

    it('CP-4771 — el relleno sella la auditoría anterior (sin tocar la que no trae datos personales), es idempotente y la verificación abre lo sellado', async () => {
      const personId = randomUUID();
      const old = randomUUID();
      const plain = randomUUID();
      const empty = randomUUID();
      const legacyChanges = JSON.stringify({ before: { cuit: CUIT, firstName: 'Ana' }, after: { cuit: '27-22333444-5', bankAccounts: [{ cbu: CBU, alias: ALIAS, holder: HOLDER }], password: 'x' } });
      await raw().$executeRaw`INSERT INTO audit_logs (id, "tenantId", action, entity, "entityId", changes) VALUES
        (${old}, ${tenantId}, 'UPDATE'::"AuditAction", 'Person', ${personId}, ${legacyChanges}::jsonb)`;
      await raw().$executeRaw`INSERT INTO audit_logs (id, "tenantId", action, entity, "entityId", changes) VALUES
        (${plain}, ${tenantId}, 'UPDATE'::"AuditAction", 'Penalty', ${personId}, '{"after":{"amount":5}}'::jsonb)`;
      await raw().$executeRaw`INSERT INTO audit_logs (id, "tenantId", action, entity, "entityId") VALUES (${empty}, ${tenantId}, 'DELETE'::"AuditAction", 'Penalty', ${personId})`;
      expect(await backfill.countPendingAudit()).toBe(3);

      const report = await backfill.run();
      expect(report).toMatchObject({ auditLogs: 3, failed: 0, pendingAudit: 0 });
      const rows = await raw().$queryRaw<Array<{ id: string; changes: any; piiKeyVersion: number }>>`
        SELECT id, changes, "piiKeyVersion" FROM audit_logs WHERE id IN (${old}, ${plain}, ${empty})`;
      const byId = (id: string) => rows.find((r) => r.id === id)!;
      expect(byId(old).piiKeyVersion).toBe(1);
      expect(byId(plain).piiKeyVersion).toBe(0);
      expect(byId(empty).piiKeyVersion).toBe(0);
      expect(byId(plain).changes).toEqual({ after: { amount: 5 } });
      const text = JSON.stringify(byId(old).changes);
      for (const needle of [...NEEDLES, '27-22333444-5']) expect(text).not.toContain(needle);
      expect(byId(old).changes.after.password).toBe('[REDACTED]');
      expect(byId(old).changes.before.firstName).toBe('Ana');

      // Se abre, y lo ve quien lee documentos.
      const shown = (await http().get('/api/audit-logs?entity=Person').set(auth(token)).expect(200)).body.items.find((i: any) => i.id === old);
      expect(shown.changes.after.bankAccounts[0]).toEqual({ cbu: CBU, alias: ALIAS, holder: HOLDER });
      expect(shown.changes.before.cuit).toBe(CUIT);

      // Idempotente: una segunda corrida no vuelve a sellar nada.
      const sealedBefore = JSON.stringify(byId(old).changes);
      expect(await backfill.run()).toMatchObject({ auditLogs: 0, failed: 0 });
      expect(JSON.stringify((await raw().$queryRaw<Array<{ changes: unknown }>>`SELECT changes FROM audit_logs WHERE id = ${old}`)[0].changes)).toBe(sealedBefore);
      expect((await backfill.verify()).mismatches).toEqual([]);

      // Un sellado copiado a otro registro se informa en la verificación, sin el valor.
      await raw().$executeRaw`UPDATE audit_logs SET changes = ${sealedBefore}::jsonb, "piiKeyVersion" = 1 WHERE id = ${plain}`;
      expect((await backfill.verify()).mismatches).toEqual([{ table: 'audit_logs', id: plain, field: 'changes' }]);
    });

    it('CP-4772 — la versión de la clave de la auditoría sellada cuenta como versión en uso', async () => {
      await createPerson();
      const [row] = await auditOf((await raw().$queryRaw<Array<{ id: string }>>`SELECT id FROM persons LIMIT 1`)[0].id);
      expect(row.piiKeyVersion).toBe(1);
      await raw().$executeRaw`UPDATE audit_logs SET "piiKeyVersion" = 9 WHERE id = ${row.id}`;
      expect(await app.get<KeyVersionsInUse>(KEY_VERSIONS_IN_USE)()).toContain(9);
    });
  });

  describe('la migración y la guarda de escritura', () => {
    it('CP-4773 — la migración se niega a correr con texto sin copia cifrada, con un mensaje claro, y no cambia nada; con cifrado completo corre', async () => {
      const refused = async (setup: (tx: any) => Promise<void>) =>
        raw()
          .$transaction(async (tx: any) => {
            await setup(tx);
            await tx.$executeRawUnsafe(guardSql());
          })
          .then(() => null, (err: Error) => err.message);

      const noEnc = await refused(async (tx) => {
        await tx.$executeRaw`INSERT INTO persons (id, "tenantId", "firstName", "lastName", cuit, "updatedAt") VALUES (${randomUUID()}, ${tenantId}, 'Sin', 'Cifrado', ${CUIT}, now())`;
      });
      expect(noEnc).toMatch(/1 personas y 0 cuentas bancarias todavía no tienen su copia cifrada/);
      expect(noEnc).toContain('cifrar-datos-personales');

      const noEncAccount = await refused(async (tx) => {
        const personId = randomUUID();
        await tx.$executeRaw`INSERT INTO persons (id, "tenantId", "firstName", "lastName", "updatedAt") VALUES (${personId}, ${tenantId}, 'Sin', 'Cuenta', now())`;
        await tx.$executeRaw`INSERT INTO person_bank_accounts (id, "tenantId", "personId", currency, holder, "updatedAt") VALUES (${randomUUID()}, ${tenantId}, ${personId}, 'ARS'::"Currency", ${HOLDER}, now())`;
      });
      expect(noEncAccount).toMatch(/0 personas y 1 cuentas bancarias/);

      const deprecated = await refused(async (tx) => {
        await tx.$executeRaw`INSERT INTO persons (id, "tenantId", "firstName", "lastName", cbu, "updatedAt") VALUES (${randomUUID()}, ${tenantId}, 'Dep', 'Recado', '0000000000000000000099', now())`;
      });
      expect(deprecated).toMatch(/1 personas tienen datos bancarios deprecados sin cuenta/);

      // Con todo cifrado (el texto está vacío) la guarda no se opone; la base queda como estaba.
      expect(await refused(async () => undefined)).toBeNull();
      await createPerson();
      expect(await refused(async () => undefined)).toBeNull();
      // La tabla marcadora del ensayo la apaga (acá dentro de una transacción que se deshace).
      const rehearsal = await raw()
        .$transaction(async (tx: any) => {
          await tx.$executeRaw`INSERT INTO persons (id, "tenantId", "firstName", "lastName", cuit, "updatedAt") VALUES (${randomUUID()}, ${tenantId}, 'Sin', 'Cifrado', ${CUIT}, now())`;
          await tx.$executeRawUnsafe('CREATE TABLE realfy_ensayo_conservar_texto (nota text)');
          await tx.$executeRawUnsafe(guardSql());
          throw new Error('la guarda no se opuso');
        })
        .then(() => 'ok', (err: Error) => err.message);
      expect(rehearsal).toBe('la guarda no se opuso');
      expect((await plaintextCounts()).persons).toBe(0);
    });

    it('CP-4774 — el disparador deja el texto vacío donde hay cifrado, también si una imagen anterior lo escribe, y no toca una fila sin cifrado', async () => {
      const seeded = await seedPerson(prisma.baseClient, pii, { tenantId, firstName: 'Cifrada', lastName: 'Fila', cuit: CUIT, bankAccounts: [] });
      await raw().$executeRaw`UPDATE persons SET cuit = '20-11111111-2', dni = ${DNI} WHERE id = ${seeded.id}`;
      const [row] = await raw().$queryRaw<Array<{ cuit: string | null; dni: string | null }>>`SELECT cuit, dni FROM persons WHERE id = ${seeded.id}`;
      // El CUIT tiene cifrado y se vacía; el DNI no lo tiene y queda pendiente para el relleno.
      expect(row).toEqual({ cuit: null, dni: DNI });
      const account = await seedBankAccount(prisma.baseClient, pii, { tenantId, personId: seeded.id, cbu: CBU, alias: ALIAS });
      await raw().$executeRaw`UPDATE person_bank_accounts SET cbu = '1', alias = '2', holder = 'Sin cifrar' WHERE id = ${account.id}`;
      const [acc] = await raw().$queryRaw<Array<{ cbu: string | null; alias: string | null; holder: string | null }>>`SELECT cbu, alias, holder FROM person_bank_accounts WHERE id = ${account.id}`;
      expect(acc).toEqual({ cbu: null, alias: null, holder: 'Sin cifrar' });
    });

    it('CP-4775 — la regla 22 lee el documento descifrado: una ficha con documento solo cifrado no parece vacía y no se sobrescribe a ciegas', async () => {
      const policy = (await http().get('/api/tenants/me/read-policy').set(auth(token)).expect(200)).body;
      await http().put('/api/tenants/me/read-policy').set(auth(token)).send({ ...policy, 'persons.document': [UserRole.Admin] }).expect(200);
      const created = await createPerson();
      const [stored] = await raw().$queryRaw<Array<{ cuit: string | null; dni: string | null; cuitEnc: Buffer | null }>>`SELECT cuit, dni, "cuitEnc" FROM persons WHERE id = ${created.id}`;
      expect([stored.cuit, stored.dni, stored.cuitEnc !== null]).toEqual([null, null, true]);
      for (const body of [{ dni: '28999888' }, { dni: null }, { cuit: '' }, { dni: DNI }]) {
        const res = await http().patch(`/api/persons/${created.id}`).set(auth(ventas)).send({ notes: 'editada', ...body });
        expect([res.status, res.body.error]).toEqual([403, 'DOCUMENT_READ_REQUIRED']);
      }
      expect({ ...(await prisma.baseClient.person.findFirstOrThrow({ where: { id: created.id }, select: { cuit: true, dni: true } })) }).toMatchObject({ cuit: CUIT, dni: DNI });
      // Una ficha sin documento sí admite cargarlo.
      const blank = await createPerson({ cuit: undefined, dni: undefined, cbu: undefined, bankAlias: undefined, lastName: 'Sinpapeles' });
      await http().patch(`/api/persons/${blank.id}`).set(auth(ventas)).send({ dni: '27333444' }).expect(200);
    });
  });

  it('CP-4776 — la exportación y la búsqueda por documento siguen entregando y encontrando los datos descifrados', async () => {
    await createPerson();
    const csv = await http().get('/api/persons/export/csv').set(auth(token)).expect(200);
    expect(csv.text).toContain(CUIT);
    expect(csv.text).toContain(CBU);
    const found = await http().get('/api/persons').query({ search: DNI }).set(auth(token)).expect(200);
    expect(found.body.items?.length ?? found.body.data?.length ?? 0).toBeGreaterThan(0);
  });
});
