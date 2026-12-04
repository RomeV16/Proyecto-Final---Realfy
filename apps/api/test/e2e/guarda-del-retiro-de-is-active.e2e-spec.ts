import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Prisma } from '@prisma/client';
import { rawPrisma } from '../helpers/raw-prisma';

const MIGRATIONS = join(__dirname, '../../prisma/migrations');
const folder = readdirSync(MIGRATIONS).find((d) => d.endsWith('_retira_is_active_de_personas_propiedades_interesados_y_emisores'))!;
const sql = readFileSync(join(MIGRATIONS, folder, 'migration.sql'), 'utf8');
// El bloque DO de la guarda, tal como corre en la migración (antes de cualquier DROP).
const guard = /DO \$guarda\$[\s\S]*?\$guarda\$;/.exec(sql)![0];
// La consulta de solo lectura que se corre antes de desplegar (la misma que la guarda).
const preDeploy = readFileSync(join(__dirname, '../../prisma/pre-deploy/retiro-is-active.sql'), 'utf8').replace(/;\s*$/, '');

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
        ...['persons', 'properties', 'leads', 'arca_issuers'].map(
          (t) => `CREATE TEMP TABLE ${t} (id text PRIMARY KEY, "isActive" boolean NOT NULL DEFAULT true, "deletedAt" timestamp)`,
        ),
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

describe('la guarda de la migración que retira isActive de personas, propiedades, interesados y emisores', () => {
  it('CP-4882 — con vivos activos y eliminados con la baja puesta, la guarda deja pasar', async () => {
    const message = await runGuard(`
      INSERT INTO persons VALUES ('p1', true, NULL), ('p2', false, now());
      INSERT INTO properties VALUES ('q1', true, NULL), ('q2', false, now());
      INSERT INTO leads VALUES ('l1', true, NULL), ('l2', false, now());
      INSERT INTO arca_issuers VALUES ('i1', true, NULL), ('i2', false, now())`);
    expect(message).toBeNull();
  });

  it('CP-4882 — una persona eliminada con la versión anterior (isActive en falso y sin deletedAt) frena la guarda', async () => {
    const message = await runGuard(`INSERT INTO persons VALUES ('p1', false, NULL)`);
    expect(message).toContain('P0001');
    expect(message).toContain('personas=1');
  });

  it.each([
    ['propiedades', 'properties', 'propiedades=1'],
    ['interesados', 'leads', 'interesados=1'],
    ['emisores', 'arca_issuers', 'emisores=1'],
  ])('CP-4882 — una fila de %s dada de baja solo con isActive frena la guarda con su cuenta', async (_nombre, tabla, cuenta) => {
    const message = await runGuard(`INSERT INTO ${tabla} VALUES ('x1', false, NULL)`);
    expect(message).toContain('P0001');
    expect(message).toContain(cuenta);
  });

  it('CP-4882 — un emisor reactivado con la versión anterior (isActive en verdadero y la baja puesta) frena la guarda', async () => {
    const message = await runGuard(`INSERT INTO arca_issuers VALUES ('i1', true, now())`);
    expect(message).toContain('P0001');
    expect(message).toContain('reactivados con la baja puesta (1)');
  });

  it('CP-4881 — la migración empieza con un comentario y la guarda corre antes del primer DROP', () => {
    expect(sql.startsWith('--')).toBe(true);
    expect(sql.indexOf('$guarda$')).toBeLessThan(sql.search(/\bDROP\b/));
  });
});
