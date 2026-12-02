// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import es from './messages/es.json';
import en from './messages/en.json';

/**
 * CP-3497: un código cuya traducción tiene huecos (`{period}`, `{count}`) recibe esos datos de la API en `params`.
 * La prueba lee el código fuente de la API: en cada lugar donde se lanza el código, el nombre de cada hueco tiene que
 * aparecer entre los datos que se mandan. Así no se puede traducir un hueco que el servidor nunca llena (la pantalla
 * caería al mensaje del servidor, en otro idioma) ni dejar un lugar sin sus datos.
 */
const API_SRC = fileURLToPath(new URL('../../../api/src/', import.meta.url));
type Codes = Record<string, string>;
const codesOf = (messages: unknown): Codes => (messages as { errors: { codes: Codes } }).errors.codes;
const fallbackOf = (messages: unknown): Codes => (messages as { errors: { codesFallback: Codes } }).errors.codesFallback;

/** Los datos que pide una traducción: `{name}` y `{name, select|plural, …}`. */
function placeholders(template: string): string[] {
  return [...new Set([...template.matchAll(/\{(\w+)(?:\}|\s*,)/g)].map((m) => m[1]))].sort((a, b) => a.localeCompare(b));
}

/** Lugares donde la API lanza un código y no manda todos sus datos, cada uno con su razón. */
const SIN_DATOS: Record<string, string> = {
  HANDOVER_TOO_EARLY: 'lo lanza `assertEndAllowed`, que arma el cuerpo con `endProblem` (ahí van los datos)',
  TERMINATION_TOO_EARLY: 'lo lanza `assertEndAllowed`, que arma el cuerpo con `endProblem` (ahí van los datos)',
};

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return /\.ts$/.test(name) && !/\.(spec|testing)\.ts$/.test(name) ? [full] : [];
  });
}

describe('los huecos de las traducciones de errores (CP-3497)', () => {
  const codesEs = codesOf(es);
  const codesEn = codesOf(en);
  const withHoles = Object.keys(codesEs).filter((code) => placeholders(codesEs[code]).length > 0);

  it('hay traducciones con datos variables', () => {
    expect(withHoles.length).toBeGreaterThan(60);
  });

  it('cada texto sin datos corresponde a un código que tiene huecos, en los dos idiomas', () => {
    expect(Object.keys(fallbackOf(es)).sort((a, b) => a.localeCompare(b))).toEqual(Object.keys(fallbackOf(en)).sort((a, b) => a.localeCompare(b)));
    for (const code of Object.keys(fallbackOf(es))) {
      expect(withHoles, code).toContain(code);
      expect(placeholders(fallbackOf(es)[code]), code).toEqual([]);
    }
  });

  it('español e inglés piden los mismos datos', () => {
    const differ = Object.keys(codesEs)
      .filter((code) => placeholders(codesEs[code]).join() !== placeholders(codesEn[code] ?? '').join())
      .map((code) => `${code}: es {${placeholders(codesEs[code])}} / en {${placeholders(codesEn[code] ?? '')}}`);
    expect(differ).toEqual([]);
  });

  it('en cada lugar donde la API lanza el código manda los datos que su traducción pide', () => {
    const missing: string[] = [];
    const files = sources(API_SRC).map((file) => ({ file: path.relative(API_SRC, file), text: readFileSync(file, 'utf8') }));
    for (const code of withHoles) {
      const names = placeholders(codesEs[code]);
      let found = 0;
      for (const { file, text } of files) {
        // También cuando el código se lanza con su constante (`error: MISSING_INDEX_DATA`).
        for (const m of text.matchAll(new RegExp(`'${code}'|(?<=error:\\s*)\\b${code}\\b`, 'g'))) {
          // El lugar donde se lanza: desde el código hasta el cierre de la llamada o del objeto (acotado).
          const start = m.index;
          const window = text.slice(start, start + 1400);
          const next = window.slice(10).search(/\berror:\s*'[A-Z]|\bthrow\b/);
          const area = next > 0 ? window.slice(0, next + 10) : window;
          // Solo los lugares que lanzan el código (no las listas ni los tipos).
          const before = text.slice(Math.max(0, start - 60), start);
          if (!/(error:\s*|\(\s*(?:\w+,\s*)?)$/.test(before)) continue;
          found += 1;
          // Un dato escrito en el texto del mensaje (`${input.period}`) no cuenta: tiene que viajar en `params`.
          const sinTexto = area.replaceAll(/\$\{[^}]*\}/g, '');
          const absent = names.filter((name) => !new RegExp(`\\b${name}\\b\\s*[:,}]|\\b${name}\\b\\s*$|\\b${name}\\s*\\}`).test(sinTexto));
          // Otro lugar de la API lanza el mismo código por otro motivo y sin datos: tiene su texto sin huecos en los dos idiomas.
          const excused = code in SIN_DATOS || Boolean(fallbackOf(es)[code] && fallbackOf(en)[code]);
          if (absent.length > 0 && !excused) missing.push(`${code} (${file}): falta ${absent.join(', ')}`);
        }
      }
      if (found === 0) missing.push(`${code}: la API no lo lanza`);
    }
    expect(missing).toEqual([]);
  });

  // Quien lee el cuerpo de un error y no lo devuelve a la pantalla, con su razón.
  const NO_REENVIAN: Record<string, string> = {
    'common/filters/all-exceptions.filter.ts': 'es el filtro que arma la respuesta HTTP: deja pasar `params` y `detail` tal cual',
    'modules/invoices/lessor-invoicing.service.ts': '`describeError` arma el texto del registro de un trabajo, no una respuesta a la pantalla',
  };

  it('CP-3503: quien reenvía el error de otro (código y mensaje) copia también `params` y `detail`', () => {
    const lost: string[] = [];
    for (const file of sources(API_SRC)) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/getResponse\??\.?\(\)/g)) {
        // El reenvío: desde la lectura del cuerpo hasta el cierre de la función (acotado).
        const rest = text.slice(m.index, m.index + 1200);
        const end = rest.search(/\n {0,4}\}\n/);
        const area = end > 0 ? rest.slice(0, end) : rest;
        const forwardsMessage = /\b(?:body|response|resp)\??\.message\b/.test(area);
        if (forwardsMessage && !NO_REENVIAN[path.relative(API_SRC, file)] && !(/\bparams\b/.test(area) && /\bdetail\b/.test(area))) lost.push(path.relative(API_SRC, file));
      }
    }
    expect(lost).toEqual([]);
  });

  describe('errores por fila de la importación (CP-3499)', () => {
    const rowsOf = (messages: unknown): Codes => (messages as { errors: { rowCodes: Codes } }).errors.rowCodes;
    const IMPORT_SRC = path.join(API_SRC, 'modules/import-export/batch');
    const shared = readFileSync(fileURLToPath(new URL('../../../../packages/shared/src/schemas/import-batch.schema.ts', import.meta.url)), 'utf8');
    const importCodes = [...(/IMPORT_ERROR_CODES = \[([\s\S]*?)\] as const/.exec(shared)?.[1] ?? '').matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);

    it('cada código de error de fila tiene su traducción en los dos idiomas', () => {
      expect(importCodes.length).toBeGreaterThan(15);
      for (const code of importCodes) {
        expect(rowsOf(es)[code], `es ${code}`).toBeTruthy();
        expect(rowsOf(en)[code], `en ${code}`).toBeTruthy();
      }
    });

    it('español e inglés piden los mismos datos', () => {
      for (const code of Object.keys(rowsOf(es))) {
        expect(placeholders(rowsOf(en)[code] ?? '').join(), code).toBe(placeholders(rowsOf(es)[code]).join());
      }
    });

    it('cada situación (`kind`) que el importador manda existe como opción en la traducción de su código', () => {
      const missing: string[] = [];
      for (const file of readdirSync(IMPORT_SRC).filter((name) => /\.ts$/.test(name) && !/\.(spec|testing)\.ts$/.test(name))) {
        const text = readFileSync(path.join(IMPORT_SRC, file), 'utf8');
        for (const m of text.matchAll(/kind: '(\w+)'/g)) {
          const kind = m[1];
          const arm = new RegExp(`\\b${kind}\\s*\\{`);
          if (!Object.values(rowsOf(es)).some((t) => arm.test(t)) || !Object.values(rowsOf(en)).some((t) => arm.test(t))) missing.push(`${file}: ${kind}`);
        }
      }
      expect(missing).toEqual([]);
    });
  });
});
