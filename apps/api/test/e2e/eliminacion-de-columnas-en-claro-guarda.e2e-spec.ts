import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rawPrisma } from '../helpers/raw-prisma';

const MIGRATION = join(__dirname, '..', '..', 'prisma', 'migrations', '20261203064100_eliminacion_de_las_columnas_en_claro', 'migration.sql');
const RETIRO = join(__dirname, '..', '..', 'prisma', 'migrations', '20261203062700_retiro_del_texto_en_claro', 'migration.sql');
const SCHEMA = 'guarda_pr8';
const TENANT = 'tenant-guarda';
/** Una copia cifrada ficticia con la forma de un sobre (67 bytes): no abre, pero la guarda la acepta. */
const FAKE_ENVELOPE = "decode('5246595601000100' || repeat('00', 59), 'hex')";

/** Las sentencias de la migración tal como corren en un despliegue: el bloque `DO` de la guarda y cada `DROP` que le sigue. */
function migrationStatements(): string[] {
  const sql = readFileSync(MIGRATION, 'utf8');
  const start = sql.indexOf('DO $$');
  const end = sql.indexOf('END $$;', start) + 'END $$;'.length;
  if (start < 0 || end < start) throw new Error('la migración no tiene la guarda');
  const rest = sql
    .slice(end)
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  return [sql.slice(start, end), ...rest];
}

/** La función de forma del sobre, copiada de la migración que la creó (en la base real ya no existe: esta migración la elimina). */
function envelopeFunction(): string {
  const sql = readFileSync(RETIRO, 'utf8');
  const start = sql.indexOf('CREATE FUNCTION realfy_pii_envelope_ok');
  const end = sql.indexOf('$$', sql.indexOf('$$', start) + 2) + 2;
  return sql.slice(start, end);
}

class Rollback extends Error {}

/**
 * La guarda de la migración que elimina las columnas en claro (PR8b), ejecutada sobre un esquema temporal con las tablas
 * reducidas a lo que lee y elimina la migración. Es la única red ante una pérdida irreversible: se comprueba que se niega con
 * un sobre inválido (CP-4819), que exige los únicos de identidad (CP-4820) y que un fallo no cambia nada (CP-4821).
 */
describe('Eliminación de las columnas en claro: la guarda de la migración (e2e)', () => {
  const raw = rawPrisma;

  beforeAll(async () => {
    const db = raw();
    await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await db.$executeRawUnsafe(`CREATE SCHEMA ${SCHEMA}`);
    const create = [
      `CREATE TABLE ${SCHEMA}.persons (id text PRIMARY KEY, "tenantId" text NOT NULL, cuit text, dni text, cbu text, "bankAlias" text, "bankName" text,
         "cuitEnc" bytea, "dniEnc" bytea, "cuitBidx" text, "dniBidx" text, "identityConflict" boolean NOT NULL DEFAULT false, "dniShared" boolean NOT NULL DEFAULT false)`,
      `CREATE TABLE ${SCHEMA}.person_bank_accounts (id text PRIMARY KEY, "personId" text NOT NULL, cbu text, alias text, holder text,
         "cbuEnc" bytea, "aliasEnc" bytea, "holderEnc" bytea)`,
      `CREATE UNIQUE INDEX "persons_tenantId_cuit_key" ON ${SCHEMA}.persons ("tenantId", cuit)`,
      `CREATE UNIQUE INDEX "persons_cuitBidx_unique" ON ${SCHEMA}.persons ("tenantId", "cuitBidx") WHERE "cuitBidx" IS NOT NULL AND NOT "identityConflict"`,
      `CREATE UNIQUE INDEX "persons_dniBidx_unique" ON ${SCHEMA}.persons ("tenantId", "dniBidx") WHERE "dniBidx" IS NOT NULL AND NOT "identityConflict" AND NOT "dniShared"`,
      envelopeFunction().replace('CREATE FUNCTION realfy_pii_envelope_ok', `CREATE FUNCTION ${SCHEMA}.realfy_pii_envelope_ok`),
      `CREATE FUNCTION ${SCHEMA}.realfy_pii_plaintext_null() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$`,
      `CREATE TRIGGER persons_pii_plaintext_null BEFORE UPDATE ON ${SCHEMA}.persons FOR EACH ROW EXECUTE FUNCTION ${SCHEMA}.realfy_pii_plaintext_null()`,
      `CREATE TRIGGER person_bank_accounts_pii_plaintext_null BEFORE UPDATE ON ${SCHEMA}.person_bank_accounts FOR EACH ROW EXECUTE FUNCTION ${SCHEMA}.realfy_pii_plaintext_null()`,
    ];
    for (const statement of create) await db.$executeRawUnsafe(statement);
  });

  afterAll(async () => {
    await raw().$executeRawUnsafe(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  });

  /** Corre la migración entera en una transacción, con `setup` antes; devuelve el mensaje si falla y `null` si pasa. Siempre deshace. */
  async function run(setup: (tx: any) => Promise<void> = async () => undefined, after?: (tx: any) => Promise<void>): Promise<string | null> {
    return raw()
      .$transaction(async (tx: any) => {
        await tx.$executeRawUnsafe(`SET LOCAL search_path TO ${SCHEMA}, pg_catalog`);
        await setup(tx);
        for (const statement of migrationStatements()) await tx.$executeRawUnsafe(statement);
        if (after) await after(tx);
        throw new Rollback();
      })
      .then(
        () => null,
        (err: Error) => (err instanceof Rollback ? null : err.message),
      );
  }
  const personWithEnc = (enc: string) => async (tx: any) => {
    await tx.$executeRawUnsafe(`INSERT INTO persons (id, "tenantId", cuit, "cuitEnc") VALUES ('${randomUUID()}', '${TENANT}', '20-12345678-6', ${enc})`);
  };

  it('CP-4819 — se niega con texto sin sobre, con un sobre truncado, de otra marca o de otro largo, y con datos bancarios deprecados sin cuenta; pasa con un sobre válido y con blancos', async () => {
    const refusal = /todavía tienen texto sin su copia cifrada válida/;
    expect(await run(async (tx) => tx.$executeRawUnsafe(`INSERT INTO persons (id, "tenantId", cuit) VALUES ('${randomUUID()}', '${TENANT}', '20-12345678-6')`))).toMatch(refusal);
    expect(await run(personWithEnc("''::bytea"))).toMatch(refusal);
    expect(await run(personWithEnc("decode('52465956010001', 'hex')"))).toMatch(refusal);
    expect(await run(personWithEnc("decode('584646' || repeat('00', 64), 'hex')"))).toMatch(refusal);
    expect(await run(personWithEnc("decode('5246595601000100' || repeat('00', 60), 'hex')"))).toMatch(refusal);
    // Una cuenta con un sobre inválido en una sola columna.
    const badAccount = await run(async (tx) => {
      const personId = randomUUID();
      await tx.$executeRawUnsafe(`INSERT INTO persons (id, "tenantId") VALUES ('${personId}', '${TENANT}')`);
      await tx.$executeRawUnsafe(
        `INSERT INTO person_bank_accounts (id, "personId", cbu, "cbuEnc", alias, "aliasEnc") VALUES ('${randomUUID()}', '${personId}', '0170099220000067797370', ${FAKE_ENVELOPE}, 'a.b', '\\x01')`,
      );
    });
    expect(badAccount).toMatch(refusal);
    const deprecated = await run(async (tx) => {
      await tx.$executeRawUnsafe(`INSERT INTO persons (id, "tenantId", cbu) VALUES ('${randomUUID()}', '${TENANT}', '0000000000000000000099')`);
    });
    expect(deprecated).toMatch(/1 personas tienen datos bancarios deprecados sin cuenta/);
    expect(deprecated).toContain('prisma migrate resolve --rolled-back 20261203064100_eliminacion_de_las_columnas_en_claro');
    // Con un sobre válido y con blancos en las deprecadas, corre entera: las columnas y los disparadores desaparecen.
    const gone: string[] = [];
    const passed = await run(
      async (tx) => {
        await personWithEnc(FAKE_ENVELOPE)(tx);
        await tx.$executeRawUnsafe(`INSERT INTO persons (id, "tenantId", cbu, "bankAlias", "bankName") VALUES ('${randomUUID()}', '${TENANT}', '', '   ', ' ')`);
      },
      async (tx) => {
        const rows = await tx.$queryRawUnsafe(
          `SELECT column_name FROM information_schema.columns WHERE table_schema = '${SCHEMA}' AND table_name = 'persons' AND column_name IN ('cuit', 'dni', 'cbu', 'bankAlias', 'bankName')`,
        );
        gone.push(...rows.map((r: { column_name: string }) => r.column_name));
        const triggers = await tx.$queryRawUnsafe(`SELECT tgname FROM pg_trigger WHERE tgname LIKE '%plaintext_null' AND NOT tgisinternal`);
        gone.push(...triggers.map((r: { tgname: string }) => r.tgname));
      },
    );
    expect(passed).toBeNull();
    expect(gone).toEqual([]);
  }, 60000);

  it('CP-4820 — se niega si falta alguno de los únicos de identidad sobre los índices ciegos', async () => {
    const missing = /faltan los únicos de identidad/;
    const withoutCuit = await run(async (tx) => tx.$executeRawUnsafe('DROP INDEX "persons_cuitBidx_unique"'));
    expect(withoutCuit).toMatch(missing);
    expect(withoutCuit).toContain('hay 1 de 2');
    expect(await run(async (tx) => tx.$executeRawUnsafe('DROP INDEX "persons_dniBidx_unique"'))).toMatch(missing);
    expect(
      await run(async (tx) => {
        await tx.$executeRawUnsafe('DROP INDEX "persons_cuitBidx_unique"');
        await tx.$executeRawUnsafe('DROP INDEX "persons_dniBidx_unique"');
      }),
    ).toContain('hay 0 de 2');
    expect(await run()).toBeNull();
  }, 60000);

  it('CP-4821 — un fallo de la guarda no cambia nada: las columnas, el único del CUIT, los disparadores y la función siguen', async () => {
    const failure = await run(async (tx) => tx.$executeRawUnsafe(`INSERT INTO persons (id, "tenantId", cuit) VALUES ('${randomUUID()}', '${TENANT}', '20-12345678-6')`));
    expect(failure).toMatch(/todavía tienen texto sin su copia cifrada válida/);
    const columns = await raw().$queryRawUnsafe<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = '${SCHEMA}' AND table_name = 'persons' AND column_name IN ('cuit', 'dni', 'cbu', 'bankAlias', 'bankName')`,
    );
    const objects = await raw().$queryRawUnsafe<Array<{ n: number }>>(
      `SELECT (SELECT count(*) FROM pg_trigger WHERE tgname LIKE '%plaintext_null' AND NOT tgisinternal)
            + (SELECT count(*) FROM pg_indexes WHERE schemaname = '${SCHEMA}' AND indexname = 'persons_tenantId_cuit_key')
            + (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = '${SCHEMA}' AND p.proname IN ('realfy_pii_plaintext_null', 'realfy_pii_envelope_ok')) AS n`,
    );
    expect([Number(columns[0].n), Number(objects[0].n)]).toEqual([5, 5]);
  }, 60000);
});
