import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Prisma } from '@prisma/client';
import { rawPrisma } from '../helpers/raw-prisma';

const MIGRATIONS = join(__dirname, '../../prisma/migrations');
const folder = readdirSync(MIGRATIONS).find((d) => d.endsWith('_retiro_del_rol_unico_y_de_las_invitaciones_viejas'))!;
const sql = readFileSync(join(MIGRATIONS, folder, 'migration.sql'), 'utf8');
// El bloque DO de la guarda, tal como corre en la migración (antes de cualquier DROP).
const guard = /DO \$guarda\$[\s\S]*?\$guarda\$;/.exec(sql)![0];
// La consulta de solo lectura que se corre antes de desplegar (la misma que la guarda).
const preDeploy = readFileSync(join(__dirname, '../../prisma/pre-deploy/retiro-rol-unico.sql'), 'utf8').replace(/;\s*$/, '');

class Rollback extends Error {}

/**
 * Corre la guarda de la migración contra tablas temporales que tapan a las de `public` (con la forma de antes del retiro)
 * y deshace todo. Devuelve el mensaje con el que se negó, o `null` si dejó pasar. La consulta previa al despliegue corre sobre los
 * mismos datos y tiene que dar filas exactamente cuando la guarda se niega.
 */
async function runGuard(setup: string): Promise<string | null> {
  let message: string | null = null;
  let pending: unknown[] = [];
  try {
    await rawPrisma().$transaction(async (tx) => {
      for (const statement of [
        `CREATE TEMP TABLE users (id text PRIMARY KEY, "tenantId" text, email text, role text, roles text[])`,
        `CREATE TEMP TABLE user_invitations (id text PRIMARY KEY, "tenantId" text, email text, "acceptedAt" timestamp, "revokedAt" timestamp, "expiresAt" timestamp)`,
        `CREATE TEMP TABLE access_links (id text PRIMARY KEY, purpose text, "tenantId" text, email text, "personId" text)`,
        `CREATE TEMP TABLE persons (id text PRIMARY KEY, email text, "deletedAt" timestamp)`,
        `CREATE TEMP TABLE portal_invitations (id text PRIMARY KEY, "personId" text, token text, "acceptedAt" timestamp, "expiresAt" timestamp)`,
        `CREATE TEMP TABLE inquilino_credentials (id text PRIMARY KEY, "personId" text)`,
        ...setup.split(';').map((s) => s.trim()).filter(Boolean),
      ]) {
        await tx.$executeRawUnsafe(statement);
      }
      pending = await tx.$queryRawUnsafe<unknown[]>(preDeploy);
      try {
        await tx.$executeRawUnsafe(guard);
      } catch (error) {
        message = error instanceof Prisma.PrismaClientKnownRequestError ? `${error.code}: ${error.message}` : String(error);
      }
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
  expect(pending.length === 0).toBe(message === null);
  return message;
}

const FUTURE = `now() + interval '3 days'`;
const PAST = `now() - interval '3 days'`;

describe('la guarda de la migración que retira `users.role` y las invitaciones viejas', () => {
  it('CP-4852 — con roles completos, invitaciones con su enlace y sin tokens en claro, la guarda deja pasar', async () => {
    const message = await runGuard(`
      INSERT INTO users VALUES ('u1', 't', 'a@x.test', 'Admin', '{Admin,Ventas}');
      INSERT INTO user_invitations VALUES ('i1', 't', 'Nueva@X.test', NULL, NULL, ${FUTURE});
      INSERT INTO user_invitations VALUES ('i2', 't', 'vencida@x.test', NULL, NULL, ${PAST});
      INSERT INTO user_invitations VALUES ('i3', 't', 'a@x.test', NULL, NULL, ${FUTURE});
      INSERT INTO access_links VALUES ('al1', 'StaffInvitation', 't', 'nueva@x.test', NULL);
      INSERT INTO persons VALUES ('p1', 'p@x.test', NULL), ('p2', 'sin@x.test', now()), ('p3', NULL, NULL);
      INSERT INTO portal_invitations VALUES ('pi1', 'p1', 'migrado:pi1', NULL, ${FUTURE});
      INSERT INTO portal_invitations VALUES ('pi2', 'p2', 'migrado:pi2', NULL, ${FUTURE});
      INSERT INTO portal_invitations VALUES ('pi3', 'p3', 'migrado:pi3', NULL, ${FUTURE});
      INSERT INTO portal_invitations VALUES ('pi4', 'p1', 'migrado:pi4', now(), ${FUTURE});
      INSERT INTO access_links VALUES ('al2', 'PortalInvitation', 't', 'p@x.test', 'p1')`);
    expect(message).toBeNull();
  });

  it.each([
    ['un usuario sin roles', `INSERT INTO users VALUES ('u1', 't', 'a@x.test', 'Admin', '{}')`],
    ['un usuario con un rol que roles no incluye', `INSERT INTO users VALUES ('u1', 't', 'a@x.test', 'Admin', '{Ventas}')`],
    [
      'una invitación del equipo vigente sin enlace ni usuario',
      `INSERT INTO user_invitations VALUES ('i1', 't', 'nueva@x.test', NULL, NULL, ${FUTURE})`,
    ],
    [
      'una invitación del equipo vigente cuyo enlace es de otra inmobiliaria',
      `INSERT INTO user_invitations VALUES ('i1', 't', 'nueva@x.test', NULL, NULL, ${FUTURE});
       INSERT INTO access_links VALUES ('al1', 'StaffInvitation', 'otra', 'nueva@x.test', NULL)`,
    ],
  ])('CP-4852 — %s frena la guarda (P0001) y no cambia nada', async (_caso, setup) => {
    const message = await runGuard(setup);
    expect(message).toContain('P0001');
    expect(message).toMatch(/users\.role|user_invitations/);
  });

  it.each([
    [
      'un token en claro',
      `INSERT INTO persons VALUES ('p1', 'p@x.test', NULL);
       INSERT INTO portal_invitations VALUES ('pi1', 'p1', 'token-en-claro', now(), ${PAST})`,
      /1 con token en claro/,
    ],
    [
      'una invitación vigente de una persona viva con correo, sin enlace ni credencial',
      `INSERT INTO persons VALUES ('p1', 'p@x.test', NULL);
       INSERT INTO portal_invitations VALUES ('pi1', 'p1', 'migrado:pi1', NULL, ${FUTURE})`,
      /1 invitaciones vigentes sin enlace/,
    ],
  ])('CP-4853 — %s frena la guarda (P0001)', async (_caso, setup, texto) => {
    const message = await runGuard(setup);
    expect(message).toContain('P0001');
    expect(message).toMatch(texto);
  });

  it('CP-4853 — una credencial ya activada de la persona alcanza: la invitación vieja no pierde nada', async () => {
    const message = await runGuard(`
      INSERT INTO persons VALUES ('p1', 'p@x.test', NULL);
      INSERT INTO portal_invitations VALUES ('pi1', 'p1', 'migrado:pi1', NULL, ${FUTURE});
      INSERT INTO inquilino_credentials VALUES ('c1', 'p1')`);
    expect(message).toBeNull();
  });

  it('CP-4851 — la migración empieza con un comentario y la guarda corre antes del primer DROP', () => {
    expect(sql.startsWith('--')).toBe(true);
    expect(sql.indexOf('$guarda$')).toBeLessThan(sql.search(/\bDROP\b/));
  });
});
