import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * CP-1669: ninguna escritura de personas pasa el cuerpo de un pedido a Prisma sin acotarlo.
 *
 * Una escritura de `person` (create, update, upsert…) solo puede estar en un archivo
 * revisado. Los que reciben datos de un pedido pasan por `pickPersonFields` (lista
 * explícita de columnas); los demás arman el objeto campo por campo. Un archivo nuevo
 * que escriba personas hace fallar esta prueba hasta que se lo revise y se lo anote.
 */
const SRC = join(__dirname, '..', '..', 'src');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return /\.ts$/.test(name) && !/\.(spec|testing)\.ts$/.test(name) ? [full] : [];
  });
}

const PERSON_WRITE = /\bperson\.(create|createMany|update|updateMany|upsert)\(/;

/** Archivos que escriben personas y por qué es seguro. */
const REVIEWED: Record<string, 'pickPersonFields' | 'campos explícitos'> = {
  'modules/persons/persons.service.ts': 'pickPersonFields',
  'modules/providers/providers.service.ts': 'pickPersonFields',
  'modules/import-export/import-export.service.ts': 'pickPersonFields',
  'modules/import-export/batch/person.importer.ts': 'campos explícitos',
  'modules/leads/leads.service.ts': 'campos explícitos',
  'modules/public/public.service.ts': 'campos explícitos',
  'modules/data-quality/person-merge.service.ts': 'campos explícitos',
};

const files = sources(SRC).map((f) => [relative(SRC, f), readFileSync(f, 'utf8')] as const);

describe('Escrituras de personas acotadas (CP-1669)', () => {
  it('todo archivo que escribe una persona está revisado', () => {
    const writers = files.filter(([, text]) => PERSON_WRITE.test(text)).map(([name]) => name);
    expect(writers.sort()).toEqual(Object.keys(REVIEWED).sort());
  });

  it.each(Object.entries(REVIEWED).filter(([, how]) => how === 'pickPersonFields'))(
    '%s filtra los datos con pickPersonFields',
    (name) => {
      const text = files.find(([n]) => n === name)![1];
      expect(text).toContain('pickPersonFields(');
    },
  );

  it.each(Object.entries(REVIEWED).filter(([, how]) => how === 'campos explícitos'))(
    '%s no esparce un objeto de datos en la escritura de la persona',
    (name) => {
      const text = files.find(([n]) => n === name)![1];
      // `person.create({ data: { ...x` o `person.update({ ... data: x }` con una variable que no es un literal.
      const spread = /\bperson\.(create|update|upsert)\(\{[^}]*?data:\s*(\{\s*\.\.\.|[a-zA-Z_]+\s*[,}])/s;
      const match = spread.exec(text);
      if (name.endsWith('person-merge.service.ts')) {
        // La unión copia campos de una lista fija (MERGE_FILL_FIELDS) entre personas ya guardadas.
        expect(text).toContain('MERGE_FILL_FIELDS');
        return;
      }
      if (name.endsWith('person.importer.ts')) {
        // El importador escribe los campos de `personFields(row)`, una lista explícita de columnas.
        expect(text).toContain('export function personFields');
        return;
      }
      expect(match?.[0]).toBeUndefined();
    },
  );

  it('el alta y la edición de proveedor no reciben el cuerpo como un objeto sin esquema', () => {
    const service = files.find(([n]) => n === 'modules/providers/providers.service.ts')![1];
    const controller = files.find(([n]) => n === 'modules/providers/providers.controller.ts')![1];
    expect(service).toContain('CreateProviderSchema');
    expect(service).toContain('UpdateProviderSchema');
    expect(service).not.toMatch(/const data = body as/);
    expect(controller).not.toContain('@Body() body: Record<string, any>');
  });
});
