import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * CP-3898: ninguna lectura de renglones de liquidación cuenta los de un borrador eliminado.
 *
 * Los renglones no llevan marca propia: cuelgan de la liquidación eliminada. La extensión filtra las
 * lecturas de la liquidación y sus relaciones a-muchos, pero no la relación a-uno `liquidacion` de un
 * renglón. Por eso toda lectura (`findMany`, `findFirst`, `count`, `aggregate`, `groupBy`) de
 * `liquidacionLineItem` tiene que acotarse por `liquidacionId` (una liquidación ya leída y viva) o por
 * `liquidacion: { ..., deletedAt: null }`. Una lectura que no cumple falla acá hasta que se corrija o,
 * si se justifica, se agregue a `REVIEWED` con el motivo.
 */
const SRC = join(__dirname, '..', '..', 'src');
const READ = /\bliquidacionLineItem\s*\.\s*(findMany|findFirst|findFirstOrThrow|findUnique|findUniqueOrThrow|count|aggregate|groupBy)\s*[(<]/g;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return /\.ts$/.test(name) && !/\.(spec|testing)\.ts$/.test(name) ? [full] : [];
  });
}

/** Texto de los argumentos de la llamada que empieza en `from` (el paréntesis de apertura), con paréntesis balanceados. */
function callArgs(text: string, from: number): string {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return text.slice(from, i + 1);
  }
  return text.slice(from);
}

/** Lecturas que no se acotan por liquidación, con el motivo por el que no cuentan renglones eliminados. */
const REVIEWED: Record<string, { count: number; why: string }> = {
  'modules/liquidaciones/liquidaciones.service.ts': {
    count: 2,
    why: 'lockLineItem: busca el renglón por id y enseguida bloquea y lee su liquidación con el cliente filtrado (lockEditable): si está eliminada responde 404 antes de usarlo',
  },
};

export function unscopedReads(text: string): number {
  let n = 0;
  for (const m of text.matchAll(READ)) {
    const args = callArgs(text, text.indexOf('(', m.index));
    const scoped = /\bliquidacionId\b/.test(args) || /\bliquidacion\s*:\s*\{[^]*?deletedAt\s*:\s*null/.test(args);
    if (!scoped) n++;
  }
  return n;
}

const files = sources(SRC).map((f) => [relative(SRC, f), readFileSync(f, 'utf8')] as const);

describe('Lecturas de renglones de liquidación acotadas (CP-3898)', () => {
  it('ninguna lectura de renglones queda sin acotar por una liquidación viva', () => {
    const found = Object.fromEntries(files.map(([f, t]) => [f, unscopedReads(t)]).filter(([, n]) => (n as number) > 0));
    const expected = Object.fromEntries(Object.entries(REVIEWED).map(([f, r]) => [f, r.count]));
    expect(found).toEqual(expected);
  });

  it('detecta una lectura sin acotar y acepta las acotadas', () => {
    expect(unscopedReads("tx.liquidacionLineItem.findMany({ where: { sourceType: 'X' } })")).toBe(1);
    expect(unscopedReads("db.liquidacionLineItem.count({ where: { forPeriod: p, liquidacion: { contractId: 'c' } } })")).toBe(1);
    expect(unscopedReads("db.liquidacionLineItem.findMany({ where: { liquidacion: { contractId: 'c', deletedAt: null } } })")).toBe(0);
    expect(unscopedReads('tx.liquidacionLineItem.findMany({ where: { liquidacionId: id } })')).toBe(0);
  });
});
