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
const WRITE = new RegExp(`\\.\\s*(person|personBankAccount)\\s*\\.\\s*${METHODS}\\s*[(<]`, 'g');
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

const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const files = sources(SRC).map((f) => [relative(SRC, f), stripComments(readFileSync(f, 'utf8'))] as const);

/** Archivos que escriben `personBankAccount`, con su cuenta de escrituras revisada. */
const BANK_WRITERS: Record<string, number> = {
  'modules/persons/person-bank-accounts.service.ts': 4, // alta, edición y bajas de predeterminada
  'modules/import-export/batch/person.importer.ts': 3, // alta, edición y bajas de predeterminada
  'modules/data-quality/person-merge.service.ts': 1, // solo `isDefault` y `personId`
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
    const plain = /UPDATE\s+"?(?:persons|person_bank_accounts)"?\s+SET[^`;]*?"?\b(?:cuit|dni|cbu|alias|holder)"?\s*=/i;
    const insert = /INSERT\s+INTO\s+"?(?:persons|person_bank_accounts)"?/i;
    // El relleno solo escribe las columnas cifradas y los índices, nunca el texto en claro.
    expect(files.filter(([, text]) => plain.test(text) || insert.test(text)).map(([n]) => n)).toEqual([]);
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
