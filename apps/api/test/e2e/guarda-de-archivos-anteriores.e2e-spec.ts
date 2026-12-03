import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Prisma } from '@prisma/client';
import { rawPrisma } from '../helpers/raw-prisma';

const API_ROOT = join(__dirname, '../..');
const MIGRATIONS = join(API_ROOT, 'prisma/migrations');
const folder = readdirSync(MIGRATIONS).find((d) => d.endsWith('_retira_urls_de_archivos'))!;
const sql = readFileSync(join(MIGRATIONS, folder, 'migration.sql'), 'utf8');
// El bloque DO de la guarda, tal como corre en la migración (antes de cualquier ALTER).
const guard = /DO \$guarda\$[\s\S]*?\$guarda\$;/.exec(sql)![0];

class Rollback extends Error {}

/**
 * Corre la guarda de la migración contra tablas temporales que tapan a las de `public` (con las columnas de antes de
 * la limpieza) y deshace todo. Devuelve el mensaje con el que se negó, o `null` si dejó pasar.
 */
async function runGuard(setup: string): Promise<string | null> {
  let message: string | null = null;
  try {
    await rawPrisma().$transaction(async (tx) => {
      for (const statement of [
        `CREATE TEMP TABLE stored_files (id text PRIMARY KEY, status text NOT NULL DEFAULT 'Listo')`,
        `CREATE TEMP TABLE person_documents (id text PRIMARY KEY, url text, "fileId" text)`,
        `CREATE TEMP TABLE property_media (id text PRIMARY KEY, url text, "thumbnailUrl" text, "fileId" text, "thumbFileId" text)`,
        `CREATE TEMP TABLE ticket_attachments (id text PRIMARY KEY, url text, "thumbnailUrl" text, "fileId" text, "thumbFileId" text)`,
        `CREATE TEMP TABLE libro_iva_exports (id text PRIMARY KEY, "s3Key" text, "fileUrl" text, "fileId" text)`,
        `CREATE TEMP TABLE bill_documents (id text PRIMARY KEY, "storageKey" text, "fileId" text)`,
        `INSERT INTO stored_files (id, status) VALUES ('listo', 'Listo'), ('pendiente', 'Pendiente')`,
        ...setup.split(";").map((s) => s.trim()).filter(Boolean),
      ]) {
        await tx.$executeRawUnsafe(statement);
      }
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
  return message;
}

describe('la guarda de la migración que retira los archivos anteriores (S9)', () => {
  it('CP-4847 — con todo enlazado a un archivo listo, o sin dirección anterior, la guarda deja pasar', async () => {
    const message = await runGuard(`
      INSERT INTO person_documents VALUES ('d', 'https://x/dni.pdf', 'listo');
      INSERT INTO property_media VALUES ('m', 'https://x/a.jpg', 'https://x/t.jpg', 'listo', 'listo');
      INSERT INTO ticket_attachments VALUES ('a', NULL, NULL, 'listo', NULL);
      INSERT INTO libro_iva_exports VALUES ('l', 'k', 'https://x/l.xlsx', 'listo');
      INSERT INTO bill_documents VALUES ('b1', 'k', 'listo'), ('b2', NULL, NULL)`);
    expect(message).toBeNull();
  });

  it.each([
    ['person_documents', `INSERT INTO person_documents VALUES ('d', 'https://x/dni.pdf', NULL)`],
    ['person_documents', `INSERT INTO person_documents VALUES ('d', NULL, NULL)`],
    ['property_media', `INSERT INTO property_media VALUES ('m', 'https://x/a.jpg', NULL, NULL, NULL)`],
    ['property_media', `INSERT INTO property_media VALUES ('m', NULL, 'https://x/t.jpg', 'listo', NULL)`],
    ['ticket_attachments', `INSERT INTO ticket_attachments VALUES ('a', 'https://x/a.jpg', NULL, NULL, NULL)`],
    ['libro_iva_exports', `INSERT INTO libro_iva_exports VALUES ('l', 'k', NULL, NULL)`],
    ['bill_documents', `INSERT INTO bill_documents VALUES ('b', 'k', NULL)`],
  ])('CP-4848 — una fila de %s sin archivo cifrado hace que la guarda se niegue con P0001 y la cuenta de esa tabla', async (table, insert) => {
    const message = await runGuard(insert);
    expect(message).toContain('P0001');
    expect(message).toContain(`${table}=1`);
  });

  it.each([
    ['ticket_attachments', `INSERT INTO ticket_attachments VALUES ('a', 'https://x/a.jpg', NULL, 'huerfano', NULL)`],
    ['ticket_attachments', `INSERT INTO ticket_attachments VALUES ('a', 'https://x/a.jpg', NULL, 'pendiente', NULL)`],
    ['libro_iva_exports', `INSERT INTO libro_iva_exports VALUES ('l', NULL, 'https://x/l.xlsx', 'pendiente')`],
    ['bill_documents', `INSERT INTO bill_documents VALUES ('b', 'k', 'huerfano')`],
    ['ticket_attachments', `INSERT INTO ticket_attachments VALUES ('a', NULL, 'https://x/t.jpg', 'listo', 'pendiente')`],
  ])('CP-4849 — un fileId que no apunta a un archivo listo (%s, sin clave foránea) también frena la guarda', async (table, insert) => {
    const message = await runGuard(insert);
    expect(message).toContain('P0001');
    expect(message).toContain(`${table}=1`);
  });
});
