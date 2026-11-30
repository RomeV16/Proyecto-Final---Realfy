import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isValidCuit } from '@realfy/shared';

/**
 * CP-2998: la regla única del dígito verificador (`isValidCuit`, la estricta: con resto 1 el número no es válido)
 * no deja sin validar ningún CUIT del repo que antes validaba. La regla anterior de la facturación aceptaba 9 con
 * resto 1; la de las personas ya era la estricta. Las semillas y los datos de ensayo de las migraciones tienen además
 * CUIT inválidos a propósito (los provisorios): esos siguen siendo inválidos.
 */
const WEIGHTS = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];

/** La regla anterior de `isValidCuit` (resto 1: verificador 9), solo como referencia de lo que antes validaba. */
function previousRule(raw: string): boolean {
  const d = raw.replace(/-/g, '');
  const rest = WEIGHTS.reduce((sum, w, i) => sum + w * Number(d[i]), 0) % 11;
  return (rest === 0 ? 0 : rest === 1 ? 9 : 11 - rest) === Number(d[10]);
}

const ROOT = join(__dirname, '..', '..', '..', '..');
/** Las pruebas de la regla misma: usan a propósito números con resto 1 para comprobar que se rechazan. */
const RULE_TESTS = new Set(['packages/shared/src/cuit.spec.ts', 'apps/api/src/modules/invoices/issuers.service.spec.ts']);
const SKIP = new Set(['node_modules', 'dist', '.next', 'coverage', '.turbo', 'coverage-e2e']);
const TEXT = /\.(ts|tsx|js|mjs|json|sql|md|csv)$/;

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name: string) => {
    if (SKIP.has(name) || name.startsWith('.')) return [];
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return files(full);
    return TEXT.test(name) ? [full] : [];
  });
}

describe('CUIT del repo con la regla única (CP-2998)', () => {
  const found = new Map<string, string>();
  for (const file of ['apps', 'packages', 'docs', 'infra'].flatMap((d) => files(join(ROOT, d)))) {
    if (RULE_TESTS.has(file.slice(ROOT.length + 1))) continue;
    for (const m of readFileSync(file, 'utf8').matchAll(/(?<![\d-])((?:20|23|24|27|30|33|34)-?\d{8}-?\d)(?![\d-])/g)) {
      if (!found.has(m[1])) found.set(m[1], file.slice(ROOT.length + 1));
    }
  }

  it('encuentra los CUIT de las semillas y los fixtures', () => {
    expect(found.size).toBeGreaterThan(20);
    expect([...found.values()].some((file) => file.includes('migration-data'))).toBe(true);
  });

  it('ninguno que antes validaba deja de validar', () => {
    const lost = [...found].filter(([cuit]) => previousRule(cuit) && !isValidCuit(cuit)).map(([cuit, file]) => `${cuit} (${file})`);
    expect(lost).toEqual([]);
  });
});
