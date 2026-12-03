import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * CP-4049: todo camino que escribe CUIT, DNI, CBU, alias o titular lo hace con el resultado de `PiiService`, que trae el
 * texto en claro junto con su copia cifrada y los índices ciegos (ADR-0027, escritura doble).
 *
 * La prueba mira el código de `src/`: en cada escritura de `person` o `personBankAccount` (create, update, upsert y sus
 * variantes en lote), los argumentos no pueden nombrar `cuit`, `dni`, `cbu`, `alias` ni `holder` a mano. Las lista de
 * excepciones está vacía. Lo que se escribe de más allá de lo que se ve (un objeto armado en otra parte) lo cubre la guarda
 * de escritura de Prisma, que los e2e encienden con `PII_STRICT_WRITES=1`.
 */
const SRC = join(__dirname, '..', '..', 'src');
const METHODS = '(?:create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert)';
// También `tx['person'].update(` y `tx.person?.update(`: la lista de escritores no depende de cómo se acceda al modelo.
const WRITE = new RegExp(`(?:\\.\\s*|\\[\\s*['"\\x60])(person|personBankAccount)(?:['"\\x60]\\s*\\])?\\s*\\??\\.\\s*${METHODS}\\s*[(<]`, 'g');
const SENSITIVE_LITERAL = /(?:\b(?:cuit|dni|cbu|alias|holder|bankAlias)\s*:)|(?:[{,]\s*(?:cuit|dni|cbu|alias|holder)\s*[,}])/;
const PII_CALL = /\.(?:withIdentity|identityData|bankAccountData)\(|\bdefaultAccountForCreate\(/;
const PII_CALL_START = /\.(?:withIdentity|identityData|bankAccountData)\(/g;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return /\.ts$/.test(name) && !/\.(spec|testing)\.ts$/.test(name) ? [full] : [];
  });
}

/** Texto entre los paréntesis que abren en `from` (el `(` o el `<` de un genérico se saltea hasta el paréntesis). */
export function callArguments(text: string, from: number): string {
  let i = text.indexOf('(', from);
  const start = i;
  let depth = 0;
  for (; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return text.slice(start + 1, i);
  }
  return text.slice(start + 1);
}

/** Los argumentos sin lo que va dentro de una llamada a `PiiService`: ahí el texto en claro es la entrada del cifrado. */
export function withoutPiiCalls(args: string): string {
  let out = args;
  for (;;) {
    PII_CALL_START.lastIndex = 0;
    const m = PII_CALL_START.exec(out);
    if (!m) return out;
    const inner = callArguments(out, m.index + m[0].length - 1);
    out = `${out.slice(0, m.index)}.pii()${out.slice(m.index + m[0].length - 1 + inner.length + 2)}`;
  }
}

export function writeCalls(text: string): Array<{ model: string; args: string }> {
  const out: Array<{ model: string; args: string }> = [];
  for (const m of text.matchAll(WRITE)) out.push({ model: m[1], args: callArguments(text, m.index! + m[0].length - 1) });
  return out;
}

/**
 * Los nombres que una escritura usa como datos enteros (`data: body`, `{ data }`, `...extra`): ahí no se ve qué columnas
 * lleva, así que tienen que venir de una llamada a `PiiService` o estar en la lista de lo revisado a mano.
 */
export function opaqueSources(args: string): string[] {
  const out = new Set<string>();
  for (const m of args.matchAll(/\b(?:data|create|update)\s*:\s*(?!await\b)([A-Za-z_]\w*)\s*(?=[,}\s)])(?!\s*[.(\[])/g)) out.add(m[1]);
  for (const m of args.matchAll(/(?:\{|,)\s*(data)\s*(?=[,}])/g)) out.add(m[1]);
  for (const m of args.matchAll(/\.\.\.\s*([A-Za-z_]\w*)\s*(?=[,}\s)])(?!\s*[.(\[])/g)) out.add(m[1]);
  return [...out];
}

/** Variables del archivo que se asignan con el resultado de `PiiService` (sus columnas ya traen el cifrado). */
export function piiDerived(text: string): Set<string> {
  const names = new Set<string>();
  for (const m of text.matchAll(/\b(?:const|let)\s+(\w+)\s*(?::[^=]+)?=\s*(?:await\s+)?[^;]*?(?:withIdentity|identityData|bankAccountData|lockedIdentity)\(/g)) names.add(m[1]);
  return names;
}

const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const files = sources(SRC).map((f) => [relative(SRC, f), stripComments(readFileSync(f, 'utf8'))] as const);

/** Archivos que escriben `personBankAccount`, con su cuenta de escrituras revisada. */
const BANK_WRITERS: Record<string, number> = {
  'modules/persons/person-bank-accounts.service.ts': 5, // alta, edición, bajas de predeterminada y baja lógica (solo `isDefault` y la marca de baja)
  'modules/import-export/batch/person.importer.ts': 3, // alta, edición y bajas de predeterminada
  'modules/data-quality/person-merge.service.ts': 3, // solo `isDefault`, `personId` y la marca de baja
};

/** Datos enteros que se pasan a una escritura y se revisaron a mano: no llevan CUIT, DNI, CBU, alias ni titular. */
const OPAQUE_REVIEWED: Record<string, string[]> = {
  'modules/data-quality/person-merge.service.ts': ['removal'], // la baja lógica (`softDeleteData`)
  'modules/persons/person-bank-accounts.service.ts': ['fields'], // el cuerpo validado sin `cbu`, `alias` ni `holder` (se desarman antes)
  'modules/persons/person-removal.ts': ['data'], // la baja lógica (`softDeleteData`)
};

/** Escriben personas sin tocar identidad: nombre, contacto, baja y restauración. No nombran CUIT, DNI ni cuentas. */
const NON_IDENTITY_WRITERS = [
  'modules/leads/leads.service.ts',
  'modules/public/public.service.ts',
  'modules/persons/person-removal.ts',
  'modules/persons/person-restore.ts',
];

describe('CP-4049 — los escritores de datos personales pasan por PiiService', () => {
  const writers = files.filter(([, text]) => writeCalls(text).length > 0);

  it('hay escritores y la prueba los encuentra', () => {
    expect(writers.map(([n]) => n)).toEqual(expect.arrayContaining(['modules/persons/persons.service.ts', 'modules/persons/person-bank-accounts.service.ts']));
  });

  it.each(writers.map(([name, text]) => [name, text] as const))('%s: ninguna escritura nombra a mano un campo sensible', (_name, text) => {
    const offending = writeCalls(text).filter((c) => SENSITIVE_LITERAL.test(withoutPiiCalls(c.args)));
    expect(offending.map((c) => c.args.slice(0, 120))).toEqual([]);
  });

  it.each(writers.filter(([n]) => !NON_IDENTITY_WRITERS.includes(n)).map(([name, text]) => [name, text] as const))(
    '%s: arma sus columnas con PiiService',
    (_name, text) => {
      expect(text).toMatch(PII_CALL);
    },
  );

  it.each(writers.map(([name, text]) => [name, text] as const))('%s: ningún dato entero opaco que no venga de PiiService', (name, text) => {
    const derived = piiDerived(text);
    const opaque = writeCalls(text).flatMap((c) => opaqueSources(withoutPiiCalls(c.args)).filter((n) => !derived.has(n) && !(OPAQUE_REVIEWED[name] ?? []).includes(n)));
    expect(opaque).toEqual([]);
  });

  it.each(NON_IDENTITY_WRITERS)('%s: no escribe identidad', (name) => {
    const text = files.find(([n]) => n === name)![1];
    for (const call of writeCalls(text)) expect(call.args).not.toMatch(/\b(cuit|dni|cbu|alias|holder|bankAccounts?)\b/i);
  });

  it('las escrituras de cuentas están contadas por archivo', () => {
    const found = Object.fromEntries(
      files
        .map(([name, text]) => [name, writeCalls(text).filter((c) => c.model === 'personBankAccount').length] as const)
        .filter(([, n]) => n > 0),
    );
    expect(found).toEqual(BANK_WRITERS);
  });

  it('ningún SQL de escritura de src/ toca las columnas de datos personales', () => {
    // Desde el retiro del texto en claro las columnas siguen en la tabla pero ningún SQL puede escribirles un valor: solo NULL
    // (el relleno las vacía). Un `INSERT` a esas tablas tampoco es de un escritor de aplicación.
    const plain = /UPDATE\s+"?(?:persons|person_bank_accounts)"?(?:\s+\w+)?\s+SET[^`;]*?"?\b(?:cuit|dni|cbu|alias|holder|bankAlias|bankName)"?\s*=(?!\s*NULL\b)/i;
    const insert = /INSERT\s+INTO\s+"?(?:persons|person_bank_accounts)"?/i;
    // El relleno solo escribe las columnas cifradas y los índices, nunca el texto en claro.
    // La supresión a pedido (`ops:erase-person`) solo pone NULL en el contacto y los índices de una ficha que conserva.
    const erasure = 'operations/erase-person.ts';
    expect(files.filter(([n, text]) => n !== erasure && (plain.test(text) || insert.test(text))).map(([n]) => n)).toEqual([]);
    expect(files.find(([n]) => n === erasure)![1]).not.toMatch(/\b(?:cuit|dni|cbu|alias|holder)"?\s*=\s*(?!NULL)\S/i);
  });

  it('CP-4152 (contraprueba) — el detector ve un dato entero opaco, el acceso por corchetes y lo que viene de PiiService', () => {
    const body = writeCalls("await tx.person.update({ where: { id }, data: body });")[0].args;
    expect(opaqueSources(body)).toEqual(['body']);
    expect(opaqueSources(writeCalls("await tx['person'].create({ data });")[0].args)).toEqual(['data']);
    expect(writeCalls("await tx.person?.update({ where: { id }, data: { ...extra } });")).toHaveLength(1);
    expect(opaqueSources(writeCalls('await tx.person.update({ where: { id }, data: { ...extra, notes } });')[0].args)).toEqual(['extra']);
    expect(opaqueSources('{ data: { ...identity, mergedIntoId: keepId } }')).toEqual(['identity']);
    expect(piiDerived('const identity = await this.pii.withIdentity(tx, t, id, null, rest);').has('identity')).toBe(true);
    expect(piiDerived('const data = { cuit };').has('data')).toBe(false);
  });

  it('el detector encuentra una escritura a mano (contraprueba)', () => {
    const calls = writeCalls("await tx.person.update({ where: { id }, data: { cuit: '20-1' } });");
    expect(calls).toHaveLength(1);
    expect(SENSITIVE_LITERAL.test(calls[0].args)).toBe(true);
    expect(SENSITIVE_LITERAL.test(writeCalls('await tx.person.update({ where: { id }, data: { ...identity } });')[0].args)).toBe(false);
    expect(SENSITIVE_LITERAL.test('{ data: { holder } }')).toBe(true);
    const viaPii = writeCalls("await db.personBankAccount.create({ data: { id, ...this.pii.bankAccountData(t, id, { cbu: a.cbu, holder }) } });")[0].args;
    expect(SENSITIVE_LITERAL.test(viaPii)).toBe(true);
    expect(SENSITIVE_LITERAL.test(withoutPiiCalls(viaPii))).toBe(false);
  });
});
