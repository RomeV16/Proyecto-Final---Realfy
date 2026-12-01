// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import es from './messages/es.json';
import en from './messages/en.json';

/**
 * CP-3490: cada código de error que la API puede devolver tiene su traducción en `errors.codes`, en español y en inglés.
 * La lista sale del código fuente de la API: sin traducción, la pantalla en inglés mostraría el mensaje crudo del servidor.
 */
const API_SRC = fileURLToPath(new URL('../../../api/src/', import.meta.url));

/**
 * Códigos que la API emite y que a propósito no se traducen, cada uno con su razón. Un código nuevo sin traducción
 * hace fallar la prueba: se traduce, o se agrega acá con la razón.
 */
const SIN_TRADUCCION: Record<string, string> = {
  EXPIRED_DELIVERY_DEDUCED: 'es un aviso de una fila de la importación (`ImportRowNotice`), no un error: viaja en la respuesta de la API y la web no lo muestra',
};

const SHARED_SRC = fileURLToPath(new URL('../../../../packages/shared/src/', import.meta.url));

const CODE = `'([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)'`;
// El cuerpo del error (`error:`, `errorCode:`, `code:`) o el primer argumento de las funciones que arman un error HTTP.
const EMIT = new RegExp(
  `(?:\\b(?:error|errorCode|code):\\s*${CODE})|(?:\\b(?:badRequest|conflict|notFound|forbidden|unprocessable|gone|conflictWith|blocked|assertEndAllowed|endProblem)\\(\\s*(?:\\w+,\\s*)?${CODE})`,
  'g',
);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return /\.ts$/.test(name) && !/\.(spec|testing)\.ts$/.test(name) ? [full] : [];
  });
}

// Los códigos que lanza `packages/shared` (`SettlementError`) y la API reenvía tal cual con `rethrowSettlement`.
const SHARED_EMIT = new RegExp(`\\bSettlementError\\(\\s*${CODE}`, 'g');

function emittedCodes(): Map<string, string> {
  const found = new Map<string, string>();
  for (const file of sources(SHARED_SRC)) {
    for (const match of readFileSync(file, 'utf8').matchAll(SHARED_EMIT)) {
      if (!found.has(match[1])) found.set(match[1], `shared/${path.relative(SHARED_SRC, file)}`);
    }
  }
  for (const file of sources(API_SRC)) {
    for (const match of readFileSync(file, 'utf8').matchAll(EMIT)) {
      const code = match[1] ?? match[2];
      if (!found.has(code)) found.set(code, path.relative(API_SRC, file));
    }
  }
  return found;
}

type Codes = Record<string, string>;
const codesOf = (messages: unknown): Codes => (messages as { errors: { codes: Codes } }).errors.codes;

describe('errors.codes cubre todos los códigos de la API (CP-3490)', () => {
  const emitted = emittedCodes();

  it('encuentra los códigos de todos los módulos', () => {
    expect(emitted.size).toBeGreaterThan(500);
    for (const code of ['INVALID_CREDENTIALS', 'LIQUIDACION_NOT_FOUND', 'FILE_INTEGRITY_ERROR', 'CONTRACT_NOT_ACTIVE', 'VALIDATION_ERROR'])
      expect(emitted.has(code)).toBe(true);
  });

  it('CP-3504: incluye los códigos de packages/shared', () => {
    for (const code of ['SETTLEMENT_INVALID_AMOUNT', 'SETTLEMENT_LESSOR_SHARES', 'SETTLEMENT_NEGATIVE_SHARE']) expect(emitted.has(code)).toBe(true);
  });

  it.each([
    ['es', es],
    ['en', en],
  ])('cada código tiene su traducción en %s', (lang, messages) => {
    const codes = codesOf(messages);
    const missing = [...emitted]
      .filter(([code]) => !SIN_TRADUCCION[code] && !codes[code]?.trim())
      .map(([code, file]) => `${code} (${file})`);
    // Cuántos faltan, para saber cuánto queda por traducir.
    console.info(`[${lang}] códigos de la API: ${emitted.size}; sin traducir: ${missing.length}; en la lista de excepciones: ${Object.keys(SIN_TRADUCCION).length}`);
    expect(missing).toEqual([]);
  });

  it('la lista de excepciones no guarda códigos que ya no existen ni que ya se tradujeron', () => {
    const stale = Object.keys(SIN_TRADUCCION).filter((code) => !emitted.has(code) || (codesOf(es)[code] && codesOf(en)[code]));
    expect(stale).toEqual([]);
  });

  it('las traducciones al español y al inglés tienen los mismos códigos', () => {
    expect(Object.keys(codesOf(en)).sort((a, b) => a.localeCompare(b))).toEqual(Object.keys(codesOf(es)).sort((a, b) => a.localeCompare(b)));
  });

  it('la traducción al inglés no es el texto en español', () => {
    const es_ = codesOf(es);
    const en_ = codesOf(en);
    const iguales = Object.keys(en_).filter((code) => en_[code] === es_[code] && /[áéíóúñ¿¡]/i.test(en_[code]));
    expect(iguales).toEqual([]);
  });
});
