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
  POSSIBLE_DUPLICATE: 'es un aviso de una fila de la importación por lotes (`ImportRowNotice`), no un error: se muestra en el detalle de la importación con su propio texto (`importBatches.detail.notices`)',
  EXPIRED_DELIVERY_DEDUCED: 'es un aviso de una fila de la importación (`ImportRowNotice`), no un error: viaja en la respuesta de la API y la web no lo muestra',
};

const SHARED_SRC = fileURLToPath(new URL('../../../../packages/shared/src/', import.meta.url));

const CODE = `'([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)'`;
// Funciones que arman un error HTTP y reciben el código como primer argumento (las fijas más toda la que se declare con
// un parámetro `error`/`code`/`errorCode`: así una función nueva no deja códigos sin ver).
const FIXED_BUILDERS = ['badRequest', 'conflict', 'notFound', 'forbidden', 'unprocessable', 'gone', 'conflictWith', 'blocked', 'assertEndAllowed', 'endProblem', 'assertPerson'];
const BUILDER_DECLARATION = /(?:const|function)\s+(\w+)\s*(?:=\s*)?(?:\(|<[^>]*>\()\s*(?:error|code|errorCode)\s*:\s*string/g;
const DIRECT = [
  `\\b(?:error|errorCode|code):\\s*${CODE}`,
  // `error: cond ? 'A' : 'B'`
  `\\b(?:error|errorCode|code):\\s*[^?\\n,]+\\?\\s*${CODE}\\s*:\\s*${CODE}`,
  // `const MISSING_INDEX_DATA = 'MISSING_INDEX_DATA'`: el código se guarda en una constante con su propio nombre.
  `\\bconst\\s+([A-Z][A-Z0-9_]+)\\s*=\\s*'\\1'`,
  // `new XError('CODE', …)`: errores propios con código (motor de honorarios, reglas de cargo).
  `\\bnew\\s+(?!ImportRowError)\\w+Error\\(\\s*${CODE}`,
];

/**
 * Servicios que solo usa la línea de comandos del operador (`files-ops.cli.ts` y `key-rotation.cli.ts`; `FilesOpsModule` no tiene controladores): sus
 * códigos salen en la terminal de quien opera y nunca llegan a una pantalla.
 */
const SOLO_OPERADOR = new Set(['operations/file-recovery.service.ts', 'operations/files-migration.service.ts', 'operations/files-rewrap.service.ts', 'operations/files-purge.service.ts', 'operations/key-rotation.service.ts']);

function builderPattern(builders: string[]): RegExp {
  return new RegExp(`\\b(?:${builders.join('|')})\\(\\s*(?:[\\w.]+,\\s*)?${CODE}`, 'g');
}

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return /\.ts$/.test(name) && !/\.(spec|testing)\.ts$/.test(name) ? [full] : [];
  });
}

// Los códigos que lanza `packages/shared` (`SettlementError`, `FeeEngineError`…) y la API reenvía tal cual, más lo que
// devuelve `ticketTransitionBlock` (`return 'TICKET_…'`).
const SHARED_EMIT = new RegExp(`(?:\\b\\w*Error\\(\\s*${CODE})|(?:\\breturn\\s+${CODE}\\s*;)`, 'g');

const codesIn = (match: RegExpMatchArray): string[] => match.slice(1).filter((group): group is string => Boolean(group));

function emittedCodes(): Map<string, string> {
  const found = new Map<string, string>();
  const add = (code: string, where: string) => {
    if (!found.has(code)) found.set(code, where);
  };
  const apiFiles = sources(API_SRC)
    .filter((file) => !SOLO_OPERADOR.has(path.relative(API_SRC, file)))
    .map((file) => ({ file, text: readFileSync(file, 'utf8') }));
  const builders = new Set(FIXED_BUILDERS);
  for (const { text } of apiFiles) for (const match of text.matchAll(BUILDER_DECLARATION)) builders.add(match[1]);
  const emit = [builderPattern([...builders]), ...DIRECT.map((source) => new RegExp(source, 'g'))];
  for (const file of sources(SHARED_SRC)) {
    for (const match of readFileSync(file, 'utf8').matchAll(SHARED_EMIT)) for (const code of codesIn(match)) add(code, `shared/${path.relative(SHARED_SRC, file)}`);
  }
  for (const { file, text } of apiFiles) {
    for (const pattern of emit) for (const match of text.matchAll(pattern)) for (const code of codesIn(match)) add(code, path.relative(API_SRC, file));
  }
  return found;
}

type Codes = Record<string, string>;
const codesOf = (messages: unknown): Codes => (messages as { errors: { codes: Codes } }).errors.codes;

describe('errors.codes cubre todos los códigos de la API (CP-3490)', () => {
  const emitted = emittedCodes();

  it('CP-4168: encuentra los códigos de todos los módulos y de los motores', () => {
    expect(emitted.size).toBeGreaterThan(500);
    for (const code of ['INVALID_CREDENTIALS', 'LIQUIDACION_NOT_FOUND', 'FILE_INTEGRITY_ERROR', 'CONTRACT_NOT_ACTIVE', 'VALIDATION_ERROR', 'INVALID_TERM', 'TICKET_NEEDS_PROVIDER', 'MISSING_INDEX_DATA', 'RENT_DECREASE_REQUIRES_REVIEW', 'NO_REPLY_CHANNEL', 'WHATSAPP_WINDOW_CLOSED', 'AGENT_NOT_FOUND', 'CSV_REQUIRED'])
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
    // Los códigos `CSV_…` son los de una celda de la importación CSV: se traducen en `errors.rowCodes`.
    const rowCodes = (messages as { errors: { rowCodes: Codes } }).errors.rowCodes;
    const missing = [...emitted]
      .filter(([code]) => !SIN_TRADUCCION[code] && !(code.startsWith('CSV_') ? rowCodes[code] : codes[code])?.trim())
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
