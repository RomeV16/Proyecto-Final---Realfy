// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import es from './messages/es.json';
import en from './messages/en.json';

/**
 * CP-2660: cada código de error que el servidor emite en los módulos de contratos, seguimientos y depósitos tiene su
 * traducción en `errors.codes` (es y en). Sin ella la pantalla muestra el mensaje en inglés de la API.
 */
const MODULES = ['contracts', 'follow-ups', 'deposits'];
const API_MODULES = fileURLToPath(new URL('../../../api/src/modules/', import.meta.url));
// Además del cuerpo del error, el código que la entrega y la rescisión le pasan a la evaluación común del fin del contrato.
const EMIT = /(?:error:\s*|badRequest\(\s*|conflict\(\s*|notFound\(\s*|forbidden\(\s*|(?:assertEndAllowed|endProblem)\(\w+,\s*)'([A-Z][A-Z0-9_]{3,})'/g;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return /\.ts$/.test(name) && !/\.(spec|testing)\.ts$/.test(name) ? [full] : [];
  });
}

describe('errors.codes cubre los códigos que emite el servidor (CP-2660)', () => {
  const emitted = new Map<string, string>();
  for (const area of MODULES) {
    for (const file of sources(path.join(API_MODULES, area))) {
      for (const match of readFileSync(file, 'utf8').matchAll(EMIT)) emitted.set(match[1], path.basename(file));
    }
  }

  it('encuentra los códigos de los módulos', () => {
    expect(emitted.size).toBeGreaterThan(50);
    for (const code of ['HANDOVER_TOO_EARLY', 'TERMINATION_TOO_EARLY', 'CONTRACT_BUSY', 'USE_TERMINATE', 'SCHEDULE_NOT_PENDING']) expect(emitted.has(code)).toBe(true);
  });

  it.each([
    ['es', es],
    ['en', en],
  ])('cada código emitido tiene su traducción en %s', (_lang, messages) => {
    const codes = (messages as { errors: { codes: Record<string, string> } }).errors.codes;
    const missing = [...emitted].filter(([code]) => !codes[code]).map(([code, file]) => `${code} (${file})`);
    expect(missing).toEqual([]);
  });
});
