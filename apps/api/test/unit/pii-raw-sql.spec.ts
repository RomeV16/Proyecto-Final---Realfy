import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * CP-4512: ningún SQL crudo (`$queryRaw`, `$executeRaw` o `Prisma.sql`) de `src/` nombra `cuit`, `dni` ni `cbu` de
 * `persons` o `person_bank_accounts` fuera de `common/pii/` (el servicio de cifrado y el relleno). Desde la lectura de lo
 * cifrado (ADR-0027), las coincidencias, los únicos y la búsqueda comparan por índice ciego (`cuitBidx`, `dniBidx`,
 * `cuilDniBidx`): una consulta que vuelve a leer el texto en claro se salta el cifrado y deja de servir cuando se retire.
 * La lista de excepciones está vacía.
 */
const SRC = join(__dirname, '..', '..', 'src');
const ALLOWED = ['common/pii/'];
const START = /(?:\$queryRaw(?:Unsafe)?|\$executeRaw(?:Unsafe)?|Prisma\.sql)\s*(?:<[^`(]*>)?\s*\(?\s*`/g;
const SENSITIVE = /\b(?:cuit|dni|cbu)\b/i;
const PERSON_TABLE = /\bpersons?\b|\bperson_bank_accounts\b/i;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return /\.ts$/.test(name) && !/\.(spec|testing)\.ts$/.test(name) ? [full] : [];
  });
}

/** El texto de la plantilla que empieza en `from` (justo después de la comilla de apertura), sin lo que va dentro de `${}`. */
export function templateBody(text: string, from: number): string {
  let out = '';
  let i = from;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') {
      out += text.slice(i, i + 2);
      i += 2;
    } else if (ch === '`') {
      return out;
    } else if (ch === '$' && text[i + 1] === '{') {
      // Lo que va dentro de `${...}` es código (puede traer otra plantilla): se saltea con sus llaves.
      let depth = 0;
      for (i += 1; i < text.length; i++) {
        if (text[i] === '{') depth++;
        else if (text[i] === '}' && --depth === 0) break;
      }
      i += 1;
      out += ' ';
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

export function rawSqlBodies(text: string): string[] {
  return [...text.matchAll(START)].map((m) => templateBody(text, m.index! + m[0].length));
}

describe('CP-4512 — el SQL crudo no lee el texto en claro de los datos personales', () => {
  const offenders = sources(SRC)
    .filter((file) => !ALLOWED.some((prefix) => relative(SRC, file).replace(/\\/g, '/').startsWith(prefix)))
    .flatMap((file) =>
      rawSqlBodies(readFileSync(file, 'utf8'))
        // Los comentarios `--` de una consulta no cuentan.
        .map((body) => body.replace(/--.*$/gm, ''))
        .filter((body) => SENSITIVE.test(body) && PERSON_TABLE.test(body))
        .map((body) => `${relative(SRC, file)}: ${body.replace(/\s+/g, ' ').trim().slice(0, 90)}`),
    );

  it('ninguna consulta cruda de personas o cuentas nombra cuit, dni ni cbu fuera de common/pii (lista de excepciones vacía)', () => {
    expect(offenders).toEqual([]);
  });

  it('el analizador ve las consultas y distingue la columna del índice (sanidad de la prueba)', () => {
    const sample = 'await db.$queryRaw<X>`SELECT id FROM persons WHERE "cuitBidx" = ${a} AND ${Prisma.sql`dni = 1`}` + Prisma.sql`SELECT p.cuit FROM persons p`';
    const bodies = rawSqlBodies(sample);
    expect(bodies).toHaveLength(3);
    expect(bodies.filter((b) => SENSITIVE.test(b) && PERSON_TABLE.test(b))).toHaveLength(1);
    expect(bodies[1]).toBe('dni = 1');
  });
});
