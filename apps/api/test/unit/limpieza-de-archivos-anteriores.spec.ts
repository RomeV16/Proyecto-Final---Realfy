import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const API_ROOT = join(__dirname, '../..');
const MIGRATIONS = join(API_ROOT, 'prisma/migrations');
const folder = readdirSync(MIGRATIONS).find((d) => d.endsWith('_retira_urls_de_archivos'))!;
const sql = readFileSync(join(MIGRATIONS, folder, 'migration.sql'), 'utf8');
const schema = readFileSync(join(API_ROOT, 'prisma/schema.prisma'), 'utf8');

const modelBody = (name: string): string => new RegExp(`^model ${name} \\{([\\s\\S]*?)^\\}`, 'm').exec(schema)![1];

/**
 * Limpieza de las columnas de los archivos anteriores al almacén cifrado (S9). La prueba contra la base real está en el
 * ensayo de migraciones (`checks/93_retira_urls_de_archivos.sql`); acá se fija la forma de la migración y del esquema.
 */
describe('limpieza de los archivos anteriores al almacén cifrado (S9)', () => {
  it('CP-4841 — la migración empieza con un comentario y se niega a correr antes de tocar ninguna tabla si quedó algo sin migrar', () => {
    expect(sql.startsWith('--')).toBe(true);
    const guard = sql.indexOf('RAISE EXCEPTION');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(sql.indexOf('ALTER TABLE'));
    // Mira cada tabla con un archivo anterior: filas sin archivo cifrado (o miniatura) en las obligatorias y clave sin archivo en las boletas.
    for (const table of ['person_documents', 'property_media', 'ticket_attachments', 'libro_iva_exports', 'bill_documents']) {
      expect(sql.slice(0, guard)).toContain(`"${table}"`);
    }
    expect(sql.slice(0, guard)).toMatch(/"storageKey" IS NOT NULL AND \(t\."fileId" IS NULL/);
    // Donde no hay clave foránea (adjuntos, Libro IVA, boletas) el fileId tiene que apuntar a un archivo listo.
    expect(sql.slice(0, guard)).toContain(`f."status" = 'Listo'`);
  });

  it('CP-4841 — la consulta que se corre antes de desplegar es la misma que usa la guarda de la migración', () => {
    const preDeploy = readFileSync(join(API_ROOT, 'prisma/pre-deploy/archivos-anteriores-pendientes.sql'), 'utf8')
      .split('\n')
      .filter((line) => !line.startsWith('--'))
      .join('\n')
      .trim()
      .replace(/;$/, '');
    expect(sql).toContain(preDeploy);
  });

  it('CP-4842 — ninguna tabla de negocio conserva una columna con una dirección o clave del almacenamiento anterior, y fileId es obligatorio donde corresponde', () => {
    const removed: Record<string, string[]> = {
      PersonDocument: ['url'],
      PropertyMedia: ['url', 'thumbnailUrl'],
      TicketAttachment: ['url', 'thumbnailUrl'],
      LibroIvaExport: ['s3Key', 'fileUrl'],
      BillDocument: ['storageKey'],
      Liquidacion: ['pdfUrl'],
      OwnerStatement: ['pdfUrl'],
      OwnerRendicion: ['pdfUrl'],
      Comprobante: ['pdfUrl'],
    };
    for (const [model, columns] of Object.entries(removed)) {
      for (const column of columns) expect([model, new RegExp(`^\\s+${column}\\s`, 'm').test(modelBody(model))]).toEqual([model, false]);
    }
    for (const model of ['PersonDocument', 'PropertyMedia', 'TicketAttachment', 'LibroIvaExport']) {
      expect([model, /^\s+fileId\s+String\s+@unique/m.test(modelBody(model))]).toEqual([model, true]);
    }
    // En las boletas el archivo sigue siendo opcional: un mensaje puede no traer adjunto.
    expect(/^\s+fileId\s+String\?\s+@unique/m.test(modelBody('BillDocument'))).toBe(true);
  });
});
