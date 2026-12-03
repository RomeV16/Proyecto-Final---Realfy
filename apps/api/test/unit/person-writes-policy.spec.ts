import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * CP-1669: ninguna escritura de personas pasa el cuerpo de un pedido a Prisma sin acotarlo.
 *
 * Cada escritura de `person` (create, update, upsert y sus variantes en lote) está contada por archivo.
 * La cuenta está congelada: agregar una escritura, en un archivo nuevo o en uno ya revisado, hace
 * fallar esta prueba hasta que alguien la revise (los datos del pedido pasan por `pickPersonFields`, o
 * el objeto se arma campo por campo) y suba el número acá.
 */
const SRC = join(__dirname, '..', '..', 'src');

const METHODS = '(?:create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert)';
const CALL = `\\s*\\.\\s*${METHODS}\\s*[(<]`;

/**
 * Cuenta las escrituras de `person` de un texto: `x.person.update(`, `x['person'].update(`, y las que
 * se hacen por un delegado guardado en una variable (`const p = tx.person; p.update(`).
 */
export function countPersonWrites(text: string): number {
  let count = (text.match(new RegExp(`\\bperson${CALL}`, 'g')) ?? []).length;
  count += (text.match(new RegExp(`\\[\\s*['"\`]person['"\`]\\s*\\]${CALL}`, 'g')) ?? []).length;

  const alias = /(?:const|let|var)\s+(\w+)\s*(?::[^=;]+)?=\s*[^;=]*?(?:\.\s*person\b(?!\s*\.)|\[\s*['"`]person['"`]\s*\])\s*[;\n]/g;
  for (const m of text.matchAll(alias)) {
    count += (text.match(new RegExp(`\\b${m[1]}${CALL}`, 'g')) ?? []).length;
  }
  return count;
}

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return /\.ts$/.test(name) && !/\.(spec|testing)\.ts$/.test(name) ? [full] : [];
  });
}

/**
 * Archivo → escrituras de persona revisadas. `picks` son las que reciben datos de un pedido y los filtran
 * con `pickPersonFields`; el resto arma el objeto campo por campo (literal, lista fija o bajas lógicas).
 */
const FROZEN: Record<string, { writes: number; picks: number }> = {
  'modules/persons/person-create.ts': { writes: 1, picks: 0 }, // alta única: quien llama acota los campos (pickPersonFields, lista fija o esquema de fila)
  'modules/persons/persons.service.ts': { writes: 1, picks: 1 }, // edición (el alta pasa por person-create.ts)
  'modules/providers/providers.service.ts': { writes: 1, picks: 1 }, // edición (el alta pasa por person-create.ts)
  'modules/persons/person-removal.ts': { writes: 1, picks: 0 }, // eliminación lógica: solo softDeleteData e isActive
  'modules/persons/person-restore.ts': { writes: 1, picks: 0 }, // restauración: solo restoreData e isActive
  'modules/import-export/batch/person.importer.ts': { writes: 2, picks: 0 }, // `personFields(row)`: lista explícita y la referencia externa de la adopción (el alta pasa por person-create.ts)
  'modules/data-quality/person-merge.service.ts': { writes: 2, picks: 0 }, // `MERGE_FILL_FIELDS` y baja de las unidas
};

const files = sources(SRC).map((f) => [relative(SRC, f), readFileSync(f, 'utf8')] as const);

describe('Escrituras de personas acotadas (CP-1669)', () => {
  it('la cuenta de escrituras por archivo coincide con la revisada', () => {
    const found = Object.fromEntries(
      files.map(([name, text]) => [name, countPersonWrites(text)] as const).filter(([, n]) => n > 0),
    );
    expect(found).toEqual(Object.fromEntries(Object.entries(FROZEN).map(([k, v]) => [k, v.writes])));
  });

  it.each(Object.entries(FROZEN).filter(([, v]) => v.picks > 0))('%s filtra con pickPersonFields cada escritura que recibe datos de un pedido', (name, v) => {
    const text = files.find(([n]) => n === name)![1];
    expect((text.match(/\bpickPersonFields\(/g) ?? []).length).toBeGreaterThanOrEqual(v.picks);
  });

  it('el importador por lotes escribe una lista explícita y la unión una lista fija', () => {
    expect(files.find(([n]) => n.endsWith('person.importer.ts'))![1]).toContain('export function personFields');
    expect(files.find(([n]) => n.endsWith('person-merge.service.ts'))![1]).toContain('MERGE_FILL_FIELDS');
  });

  it('el alta y la edición de proveedor no reciben el cuerpo como un objeto sin esquema', () => {
    const service = files.find(([n]) => n === 'modules/providers/providers.service.ts')![1];
    const controller = files.find(([n]) => n === 'modules/providers/providers.controller.ts')![1];
    expect(service).toContain('CreateProviderSchema');
    expect(service).toContain('UpdateProviderSchema');
    expect(service).not.toMatch(/const data = body as/);
    expect(controller).not.toContain('@Body() body: Record<string, any>');
  });
});

describe('El detector de escrituras de personas no se esquiva (CP-1669)', () => {
  it.each([
    ['la forma directa con el cuerpo', 'await this.prisma.client.person.update({ where: { id }, data: body });', 1],
    ['por una transacción', 'await tx.person.create({ data: { ...dto, tenantId } });', 1],
    ['el upsert', 'await db.person.upsert({ where, create: body, update: body });', 1],
    ['las variantes en lote', 'await tx.person.createManyAndReturn({ data: rows }); await tx.person.updateManyAndReturn({ data });', 2],
    ['createMany y updateMany', 'tx.person.createMany({ data }); tx.person.updateMany({ data });', 2],
    ['el acceso por corchetes', "await tx['person'].update({ where, data: body });", 1],
    ['el acceso por corchetes con comillas dobles', 'await tx["person"].createMany({ data });', 1],
    ['un delegado guardado en una variable', 'const people = tx.person;\nawait people.update({ where, data: body });\nawait people.create({ data: body });', 2],
    ['un delegado por corchetes', "const people = tx['person'];\nawait people.upsert({ where, create, update });", 1],
    ['un delegado con tipo', 'const people: any = this.prisma.client.person;\nawait people.update({ where, data });', 1],
    ['con genéricos', 'await tx.person.update<Foo>({ where, data });', 1],
  ])('cuenta %s', (_name, code, expected) => {
    expect(countPersonWrites(code)).toBe(expected);
  });

  it.each([
    ['lecturas', 'await tx.person.findFirst({ where }); await tx.person.count();'],
    ['otros modelos con nombre parecido', 'await tx.personRoleAssignment.create({ data }); await tx.personBankAccount.update({ where, data });'],
    ['una relación anidada de otro modelo', 'await tx.contract.create({ data: { person: { connect: { id } } } });'],
    ['un delegado que no es el de persona', 'const roles = tx.personRoleAssignment;\nawait roles.update({ where, data });'],
  ])('no cuenta %s', (_name, code) => {
    expect(countPersonWrites(code)).toBe(0);
  });

  it('una escritura nueva en un archivo ya revisado cambia la cuenta y haría fallar la prueba', () => {
    const revisado = files.find(([n]) => n === 'modules/persons/person-create.ts')![1];
    const conUnaMas = `${revisado}\nasync function extra(tx: any, body: any) { await tx.person.update({ where: { id: 'x' }, data: body }); }`;
    expect(countPersonWrites(conUnaMas)).toBe(FROZEN['modules/persons/person-create.ts'].writes + 1);
  });
});
