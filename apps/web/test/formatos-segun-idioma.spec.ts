import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * CP-3491: fechas, números, importes y porcentajes de la interfaz se formatean con los ayudantes de `lib/format.ts`,
 * que siguen el idioma de la pantalla. Esta prueba falla si aparece un formato armado a mano o con un idioma fijo
 * fuera de ellos: `toLocale*String`, `Intl.*` sueltos, un locale escrito (`'es-AR'`, `'en-US'`) o un mes y año unidos con
 * barras.
 *
 * `lib/format.ts` es el único lugar donde se crean los `Intl.*`; `lib/amount-input.ts` solo lee lo que escribe una
 * persona y toma de ahí el símbolo de la moneda.
 *
 * Lo que va a PDF, planillas Excel y notificaciones se arma en la API y sigue en español por decisión: no pasa por la web.
 * Cada excepción se declara con archivo, texto de la línea y razón; la lista tiene que ser exacta.
 */
const SRC = join(__dirname, '../src');

const RULES: Record<string, RegExp> = {
  'toLocale*String': /\btoLocale(?:Date|Time)?String\(/,
  'Intl.* suelto': /\bIntl\.(?:NumberFormat|DateTimeFormat|RelativeTimeFormat|ListFormat|PluralRules)\b/,
  'locale escrito': /['"`](?:es|en)-(?:AR|ES|US|GB)['"`]/,
  'mes y año unidos con barras': /\.reverse\(\)\.join\(['"]\/['"]\)/,
};

/** Archivos que crean los formatos o leen lo que se escribe. */
const HELPERS = new Set(['lib/format.ts']);

interface Exception {
  file: string;
  rule: string;
  line: string;
  why: string;
}

const MES_Y_ANIO = "const monthLabel = (period: string) => period.split('-').reverse().join('/');";
const WHY_MES_Y_ANIO = 'es `MM/AAAA` (sin día, no se confunde con otro orden), igual que en las descripciones de los renglones que arma la API: debe coincidir con ese texto';

const EXCEPTIONS: Exception[] = [
  { file: 'components/liquidaciones/rent-check-panel.tsx', rule: 'mes y año unidos con barras', line: "const monthOf = (period: string) => period.split('-').reverse().join('/');", why: WHY_MES_Y_ANIO },
  { file: 'components/contracts/rent-differences.tsx', rule: 'mes y año unidos con barras', line: MES_Y_ANIO, why: WHY_MES_Y_ANIO },
  { file: 'components/contracts/legacy-review-notice.tsx', rule: 'mes y año unidos con barras', line: MES_Y_ANIO, why: WHY_MES_Y_ANIO },
  { file: 'components/liquidaciones/legacy-pending-notice.tsx', rule: 'mes y año unidos con barras', line: MES_Y_ANIO, why: WHY_MES_Y_ANIO },
];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return /\.(ts|tsx)$/.test(name) && !/\.(test|spec|testing)\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

const isComment = (line: string) => /^\s*(?:\/\/|\*|\/\*)/.test(line);

interface Hit {
  file: string;
  rule: string;
  line: string;
}

function findHits(): Hit[] {
  const hits: Hit[] = [];
  for (const full of sources(SRC)) {
    const file = relative(SRC, full).split(sep).join('/');
    if (HELPERS.has(file) || file.startsWith('test-support/')) continue;
    for (const raw of readFileSync(full, 'utf8').split('\n')) {
      if (isComment(raw)) continue;
      const line = raw.trim();
      for (const [rule, re] of Object.entries(RULES)) if (re.test(line)) hits.push({ file, rule, line });
    }
  }
  return hits;
}

describe('los formatos siguen el idioma de la pantalla (CP-3491)', () => {
  const hits = findHits();
  const key = (h: Hit) => `${h.file}|${h.rule}|${h.line}`;
  const allowed = new Set(EXCEPTIONS.map(key));

  it('ningún archivo formatea con un idioma fijo o a mano fuera de los ayudantes', () => {
    const offenders = hits.filter((h) => !allowed.has(key(h))).map((h) => `${h.file} [${h.rule}] ${h.line}`);
    expect(offenders).toEqual([]);
  });

  it('cada excepción declarada sigue existiendo en el código', () => {
    const present = new Set(hits.map(key));
    expect(EXCEPTIONS.filter((e) => !present.has(key(e))).map((e) => `${e.file}: ${e.line}`)).toEqual([]);
  });

  it('cada excepción trae su razón', () => {
    expect(EXCEPTIONS.every((e) => e.why.trim().length > 20)).toBe(true);
  });

  it('los ayudantes existen y crean los formatos', () => {
    for (const helper of HELPERS) expect(readFileSync(join(SRC, helper), 'utf8')).toMatch(/Intl\./);
  });

  it('informa cuántas excepciones quedan', () => {
    console.info(`[formatos] excepciones declaradas: ${EXCEPTIONS.length}`);
    expect(EXCEPTIONS.length).toBeLessThan(10);
  });
});
