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
      for (const statement of compensationStatements('retiro-rol-unico.sql')) await tx.$executeRawUnsafe(statement);
      await check(tx);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

/**
 * La vuelta atrás del retiro de `users.role` y de las invitaciones viejas (U3): el SQL compensatorio de
 * `prisma/compensacion/retiro-rol-unico.sql`, aplicado a la base ya migrada, deja la forma que espera la imagen anterior sin
 * perder los usuarios ni sus roles. Se prueba dentro de una transacción que se deshace.
 */
describe('Retiro del rol único: el SQL compensatorio devuelve la forma anterior (e2e)', () => {
  const tenantId = randomUUID();
  const userIds = { admin: randomUUID(), mixed: randomUUID() };

  beforeAll(async () => {
    const db = rawPrisma();
    await db.$executeRaw`INSERT INTO tenants (id, name, province, "updatedAt") VALUES (${tenantId}, 'Vuelta atras', 'Buenos Aires', now())`;
    await db.$executeRaw`INSERT INTO users (id, email, "passwordHash", "firstName", "lastName", "tenantId", roles, "updatedAt")
      VALUES (${userIds.admin}, ${`admin-${tenantId}@vuelta.test`}, 'x', 'A', 'A', ${tenantId}, ARRAY['Admin']::"UserRole"[], now()),
             (${userIds.mixed}, ${`mixto-${tenantId}@vuelta.test`}, 'x', 'M', 'M', ${tenantId}, ARRAY['Lectura','Gerente','Ventas']::"UserRole"[], now())`;
  });

  afterAll(async () => {
    const db = rawPrisma();
    await db.$executeRaw`DELETE FROM users WHERE "tenantId" = ${tenantId}`;
    await db.$executeRaw`DELETE FROM tenants WHERE id = ${tenantId}`;
  });

  it('CP-4857 — vuelve `users.role` con el rol principal de cada usuario calculado desde sus roles, y el disparador', async () => {
    await withCompensation(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string; role: string; roles: string[] }>>`
        SELECT id, role::text AS role, roles::text[] AS roles FROM users WHERE "tenantId" = ${tenantId} ORDER BY email`;
      expect(rows.map((r) => [r.id, r.role])).toEqual([[userIds.admin, 'Admin'], [userIds.mixed, 'Gerente']]);
      // El disparador de antes: un alta solo con `roles` calcula `role`; un cambio de `role` reescribe `roles`.
      const id = randomUUID();
      await tx.$executeRaw`INSERT INTO users (id, email, "passwordHash", "firstName", "lastName", "tenantId", roles, "updatedAt")
        VALUES (${id}, ${`nuevo-${id}@vuelta.test`}, 'x', 'N', 'N', ${tenantId}, ARRAY['Soporte','Marketing']::"UserRole"[], now())`;
      expect((await tx.$queryRaw<Array<{ role: string }>>`SELECT role::text AS role FROM users WHERE id = ${id}`)[0].role).toBe('Soporte');
      await tx.$executeRaw`UPDATE users SET role = 'Liquidaciones' WHERE id = ${id}`;
      expect((await tx.$queryRaw<Array<{ roles: string[] }>>`SELECT roles::text[] AS roles FROM users WHERE id = ${id}`)[0].roles).toEqual(['Liquidaciones']);
      // La imagen anterior escribe `role` sin `roles`: el disparador completa `roles`.
      const legacy = randomUUID();
      await tx.$executeRaw`INSERT INTO users (id, email, "passwordHash", "firstName", "lastName", "tenantId", role, "updatedAt")
        VALUES (${legacy}, ${`viejo-${legacy}@vuelta.test`}, 'x', 'V', 'V', ${tenantId}, 'Ventas', now())`;
      expect((await tx.$queryRaw<Array<{ roles: string[] }>>`SELECT roles::text[] AS roles FROM users WHERE id = ${legacy}`)[0].roles).toEqual(['Ventas']);
    });
  });

  it('CP-4857 — vuelven las dos tablas de invitación, vacías y con la forma que lee la imagen anterior, y la migración deja de figurar aplicada', async () => {
    await withCompensation(async (tx) => {
      const columns = async (table: string) =>
        (await tx.$queryRaw<Array<{ column_name: string }>>`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ${table} ORDER BY column_name`).map((c) => c.column_name);
      expect(await columns('user_invitations')).toEqual(['acceptedAt', 'createdAt', 'email', 'expiresAt', 'id', 'invitedByUserId', 'revokedAt', 'role', 'roles', 'tenantId', 'token']);
      expect(await columns('portal_invitations')).toEqual(['acceptedAt', 'createdAt', 'expiresAt', 'id', 'invitedByUserId', 'personId', 'tenantId', 'token']);
      expect((await tx.$queryRaw<Array<{ n: number }>>`SELECT (SELECT count(*) FROM user_invitations)::int + (SELECT count(*) FROM portal_invitations)::int AS n`)[0].n).toBe(0);
      // Se puede invitar como lo hace la imagen anterior (con el disparador de `user_invitations`).
      const id = randomUUID();
      await tx.$executeRaw`INSERT INTO user_invitations (id, email, role, "tenantId", "invitedByUserId", token, "expiresAt")
        VALUES (${id}, 'inv@vuelta.test', 'Ventas', ${tenantId}, ${userIds.admin}, ${`tok-${id}`}, now() + interval '7 days')`;
      expect((await tx.$queryRaw<Array<{ roles: string[] }>>`SELECT roles::text[] AS roles FROM user_invitations WHERE id = ${id}`)[0].roles).toEqual(['Ventas']);
      expect((await tx.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM "_prisma_migrations" WHERE migration_name LIKE '%retiro_del_rol_unico%'`)[0].n).toBe(0);
    });
  });

  it('CP-4857 — la compensación no deja nada aplicado fuera de la transacción de la prueba', async () => {
    const columns = await rawPrisma().$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'role'`;
    expect(columns[0].n).toBe(0);
  });
});
