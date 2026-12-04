import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { UserRole } from '@realfy/shared';
import { KEY_VERSIONS_IN_USE, type KeyVersionsInUse } from '../../src/common/file-crypto/keyring.service';
import { PiiBackfillService } from '../../src/common/pii/pii-backfill.service';
import { PiiService } from '../../src/common/pii/pii.service';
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

/**
 * Retiro del texto en claro de los datos personales y auditoría sellada (ADR-0027): las columnas en claro ya no existen ni
 * para el cliente, la lectura sale del cifrado, y el relleno sella la auditoría anterior.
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

    it('CP-4780 — un texto en claro bajo una clave sensible en una fila sellada sale como ilegible en GET /audit-logs y deja una fila audit.sealed en el registro de accesos sensibles', async () => {
      const created = await createPerson();
      const [row] = await auditOf(created.id);
      expect(row.piiKeyVersion).toBe(1);
      const FAKE = '20-11111111-2';
      await raw().$executeRaw`UPDATE audit_logs SET changes = jsonb_set(changes, '{cuit}', ${JSON.stringify(FAKE)}::jsonb) WHERE id = ${row.id}`;
      const shown = (await http().get('/api/audit-logs?entity=Person').set(auth(token)).expect(200)).body.items.find((i: any) => i.id === row.id);
      expect(shown.changes.cuit).toEqual({ $unreadable: true });
      expect(shown.changes.dni).toBe(DNI);
      expect(JSON.stringify(shown)).not.toContain(FAKE);
      const logs = await raw().$queryRaw<Array<{ resource: string; reason: string | null; outcome: string }>>`
        SELECT resource, reason, outcome FROM sensitive_access_logs WHERE "subjectId" = ${row.id}`;
      expect(logs).toEqual([{ resource: 'audit.sealed', reason: 'DECRYPT_FAILED', outcome: 'Denied' }]);
    });

    it('CP-4781 — una fila de auditoría sin revisar creada después del corte no se sella con la clave real: el relleno la informa, queda como estaba y la pantalla la muestra como manipulada', async () => {
      const id = randomUUID();
      const FAKE_CBU = '0110599520000099999999';
      await raw().$executeRaw`INSERT INTO audit_logs (id, "tenantId", action, entity, "entityId", changes, "createdAt")
        VALUES (${id}, ${tenantId}, 'UPDATE'::"AuditAction", 'Person', ${randomUUID()}, ${JSON.stringify({ after: { cbu: FAKE_CBU, firstName: 'Ana' } })}::jsonb, now() + interval '2 hours')`;
      const before = (await raw().$queryRaw<Array<{ changes: unknown }>>`SELECT changes FROM audit_logs WHERE id = ${id}`)[0].changes;

      const report = await backfill.run();
      expect(report.failures).toContainEqual({ table: 'audit_logs', id, field: 'changes' });
      expect(report.failed).toBeGreaterThanOrEqual(1);
      const [after] = await raw().$queryRaw<Array<{ changes: unknown; piiKeyVersion: number | null }>>`SELECT changes, "piiKeyVersion" FROM audit_logs WHERE id = ${id}`;
      expect(after.piiKeyVersion).toBeNull();
      expect(after.changes).toEqual(before);
      expect(await backfill.countPendingAudit()).toBeGreaterThanOrEqual(1);

      const shown = (await http().get('/api/audit-logs?entity=Person').set(auth(token)).expect(200)).body.items.find((i: any) => i.id === id);
      expect(shown.changes.after.cbu).toEqual({ $unreadable: true });
      expect(shown.changes.after.firstName).toBe('Ana');
      expect(JSON.stringify(shown)).not.toContain(FAKE_CBU);
      const logged = await raw().$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM sensitive_access_logs WHERE "subjectId" = ${id} AND resource = 'audit.sealed'`;
      expect(Number(logged[0].n)).toBe(1);
    });

    it('CP-4783 — un lote de contratos con un CBU de locador que no existe no deja el CBU en la respuesta, en import_row_logs ni en la auditoría', async () => {
      const MISSING_CBU = '0110599520000012345678';
      const res = await http()
        .post('/api/import/batches')
        .set(auth(token))
        .send({
          dryRun: false,
          persons: [
            { externalRef: 'P-LOC', firstName: 'Luz', lastName: 'Locadora', dni: '10000001', roles: ['Propietario'], bankAccounts: [{ currency: 'ARS', cbu: CBU, isDefault: true }] },
            { externalRef: 'P-INQ', firstName: 'Ines', lastName: 'Inquilina', dni: '20000001', roles: ['Inquilino'] },
          ],
          properties: [{ externalRef: 'U-1', type: 'Departamento', street: 'Calle Falsa', number: '123', city: 'Cordoba', owners: [{ personExternalRef: 'P-LOC', sharePct: 100 }] }],
          contracts: [
            {
              externalRef: 'C-1',
              propertyExternalRef: 'U-1',
              status: 'Activo',
              startDate: '2026-01-01',
              endDate: '2028-12-31',
              rentAmount: 110000,
              currency: 'ARS',
              initialRent: 100000,
              tenants: ['P-INQ'],
              lessors: [{ personExternalRef: 'P-LOC', payoutPct: 100, bankAccountCbu: MISSING_CBU }],
              terms: { adjustmentType: 'IPC', adjustmentPeriod: 'Trimestral', dueDay: 10 },
              commission: { type: 'FixedPercent', percentage: 7, adminFee: 0 },
            },
          ],
        })
        .expect(201);
      const contractRow = res.body.rows.find((r: any) => r.externalRef === 'C-1');
      expect(contractRow.errors[0]).toMatchObject({ code: 'REFERENCE_NOT_FOUND', field: 'lessors[0].bankAccountCbu' });
      await new Promise((resolve) => setTimeout(resolve, 300));
      const dumps = [
        JSON.stringify(res.body),
        ...(await raw().$queryRaw<Array<{ t: string }>>`SELECT to_jsonb(t)::text AS t FROM import_row_logs t`).map((r) => r.t),
        ...(await raw().$queryRaw<Array<{ t: string }>>`SELECT to_jsonb(t)::text AS t FROM audit_logs t`).map((r) => r.t),
      ].join('\n');
      expect(dumps).not.toContain(MISSING_CBU);
      expect(dumps).not.toContain(CBU);
    });
  });

  describe('la lectura del documento en la guarda de escritura', () => {
    it('CP-4775 — la regla 22 lee el documento descifrado: una ficha con documento solo cifrado no parece vacía y no se sobrescribe a ciegas', async () => {
      const policy = (await http().get('/api/tenants/me/read-policy').set(auth(token)).expect(200)).body;
      await http().put('/api/tenants/me/read-policy').set(auth(token)).send({ ...policy, 'persons.document': [UserRole.Admin] }).expect(200);
      const created = await createPerson();
      const [stored] = await raw().$queryRaw<Array<{ cuitEnc: Buffer | null }>>`SELECT "cuitEnc" FROM persons WHERE id = ${created.id}`;
      expect(stored.cuitEnc).not.toBeNull();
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
