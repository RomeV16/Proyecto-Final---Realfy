import { randomUUID } from 'node:crypto';
import { compensationStatements } from '../helpers/compensation-sql';
import { rawPrisma } from '../helpers/raw-prisma';

class Rollback extends Error {}

type Db = ReturnType<typeof rawPrisma>;
type Tx = Parameters<Parameters<Db['$transaction']>[0]>[0];

/** Corre `check` dentro de una transacción con la compensación aplicada y la deshace al final. */
async function withCompensation(check: (tx: Tx) => Promise<void>): Promise<void> {
  try {
    await rawPrisma().$transaction(async (tx) => {
      for (const statement of compensationStatements('retiro-is-active.sql')) await tx.$executeRawUnsafe(statement);
      await check(tx);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

/**
 * La vuelta atrás del retiro de `isActive` (PR 11): el SQL compensatorio de `prisma/compensacion/retiro-is-active.sql`, aplicado a
 * la base ya migrada, devuelve la columna y los dos índices con el valor que daba la escritura doble (falso si la fila está
 * eliminada) y no cambia ninguna fila de datos. Se prueba dentro de una transacción que se deshace.
 */
describe('Retiro de isActive: el SQL compensatorio devuelve la columna y su valor (e2e)', () => {
  const tenantId = randomUUID();
  const ids = { vivaP: randomUUID(), bajaP: randomUUID(), vivaQ: randomUUID(), bajaQ: randomUUID(), vivoL: randomUUID(), bajoL: randomUUID(), vivoI: randomUUID(), bajoI: randomUUID(), pipeline: randomUUID(), stage: randomUUID() };

  beforeAll(async () => {
    const db = rawPrisma();
    await db.$executeRaw`INSERT INTO tenants (id, name, province, "updatedAt") VALUES (${tenantId}, 'Vuelta atras isActive', 'Buenos Aires', now())`;
    await db.$executeRaw`INSERT INTO persons (id, "tenantId", "firstName", "lastName", "deletedAt", "updatedAt")
      VALUES (${ids.vivaP}, ${tenantId}, 'Viva', 'Persona', NULL, now()), (${ids.bajaP}, ${tenantId}, 'Baja', 'Persona', now(), now())`;
    await db.$executeRaw`INSERT INTO properties (id, "tenantId", title, type, "deletedAt", "updatedAt")
      VALUES (${ids.vivaQ}, ${tenantId}, 'Viva', 'Departamento', NULL, now()), (${ids.bajaQ}, ${tenantId}, 'Baja', 'Departamento', now(), now())`;
    await db.$executeRaw`INSERT INTO pipelines (id, "tenantId", type, name, "updatedAt") VALUES (${ids.pipeline}, ${tenantId}, 'Alquiler', 'Embudo', now())`;
    await db.$executeRaw`INSERT INTO pipeline_stages (id, "pipelineId", name, "sortOrder", "updatedAt") VALUES (${ids.stage}, ${ids.pipeline}, 'Nuevo', 0, now())`;
    await db.$executeRaw`INSERT INTO leads (id, "tenantId", "personId", "pipelineId", "currentStageId", source, "deletedAt", "updatedAt")
      VALUES (${ids.vivoL}, ${tenantId}, ${ids.vivaP}, ${ids.pipeline}, ${ids.stage}, 'Other', NULL, now()),
             (${ids.bajoL}, ${tenantId}, ${ids.vivaP}, ${ids.pipeline}, ${ids.stage}, 'Other', now(), now())`;
    await db.$executeRaw`INSERT INTO arca_issuers (id, "tenantId", cuit, "businessName", "fiscalCondition", "updatedAt")
      VALUES (${ids.vivoI}, ${tenantId}, '30711111118', 'Viva SA', 'ResponsableInscripto', now())`;
    await db.$executeRaw`INSERT INTO arca_issuers (id, "tenantId", cuit, "businessName", "fiscalCondition", "deletedAt", "updatedAt")
      VALUES (${ids.bajoI}, ${tenantId}, '30722222229', 'Baja SA', 'ResponsableInscripto', now(), now())`;
  });

  afterAll(async () => {
    const db = rawPrisma();
    await db.$executeRaw`DELETE FROM leads WHERE "tenantId" = ${tenantId}`;
    await db.$executeRaw`DELETE FROM pipeline_stages WHERE "pipelineId" = ${ids.pipeline}`;
    await db.$executeRaw`DELETE FROM pipelines WHERE "tenantId" = ${tenantId}`;
    for (const table of ['arca_issuers', 'properties', 'persons']) await db.$executeRawUnsafe(`DELETE FROM ${table} WHERE "tenantId" = $1`, tenantId);
    await db.$executeRaw`DELETE FROM tenants WHERE id = ${tenantId}`;
  });

  it('CP-4888 — vuelve `isActive` en las cuatro tablas: verdadero si la fila está viva y falso si está eliminada', async () => {
    await withCompensation(async (tx) => {
      const state = async (table: string) =>
        tx.$queryRawUnsafe<Array<{ id: string; isActive: boolean }>>(`SELECT id, "isActive" FROM ${table} WHERE "tenantId" = $1 ORDER BY id`, tenantId);
      const byId = (rows: Array<{ id: string; isActive: boolean }>) => Object.fromEntries(rows.map((r) => [r.id, r.isActive]));
      expect(byId(await state('persons'))).toEqual({ [ids.vivaP]: true, [ids.bajaP]: false });
      expect(byId(await state('properties'))).toEqual({ [ids.vivaQ]: true, [ids.bajaQ]: false });
      expect(byId(await state('leads'))).toEqual({ [ids.vivoL]: true, [ids.bajoL]: false });
      expect(byId(await state('arca_issuers'))).toEqual({ [ids.vivoI]: true, [ids.bajoI]: false });
    });
  });

  it('CP-4888 — vuelven los dos índices, el código anterior puede escribir `isActive` y la migración deja de figurar aplicada', async () => {
    await withCompensation(async (tx) => {
      const indexes = await tx.$queryRaw<Array<{ indexname: string }>>`SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname LIKE '%\\_isActive\\_idx' ORDER BY indexname`;
      expect(indexes.map((i) => i.indexname)).toEqual(expect.arrayContaining(['persons_tenantId_isActive_idx', 'properties_tenantId_isActive_idx']));
      // La imagen anterior elimina escribiendo `isActive` junto con `deletedAt`.
      await tx.$executeRaw`UPDATE persons SET "isActive" = false, "deletedAt" = now() WHERE id = ${ids.vivaP}`;
      expect((await tx.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM persons WHERE "tenantId" = ${tenantId} AND "isActive" = false`)[0].n).toBe(2);
      expect((await tx.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM "_prisma_migrations" WHERE migration_name LIKE '%retira_is_active%'`)[0].n).toBe(0);
    });
  });

  it('CP-4888 — fuera de la transacción de la prueba no queda ninguna columna `isActive` en esas tablas', async () => {
    const rows = await rawPrisma().$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name IN ('persons', 'properties', 'leads', 'arca_issuers') AND column_name = 'isActive'`;
    expect(rows[0].n).toBe(0);
  });
});
