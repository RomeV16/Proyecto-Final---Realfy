import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * CP-3044: ningún archivo de `apps/web/src` ni de `apps/web/test` lleva un carácter invisible literal (U+00A0, U+202F,
 * U+200B o U+FEFF): en el código y en las pruebas se escribe con su escape (`\u00a0`, `\u202f`), que se ve y se revisa.
 * Los archivos de abajo ya los traían antes de esta rama y no se tocaron; cuando alguien los edite, se convierten y se
 * sacan de la lista (la prueba falla si uno de la lista ya no tiene ninguno).
 */
const ROOT = join(__dirname, '..');
const INVISIBLE = /[\u00a0\u202f\u200b\ufeff]/;

const LEGACY = new Set([
  'src/app/[locale]/(app)/dashboard/page.screen.test.tsx',
  'src/app/[locale]/(app)/delinquency/page.screen.test.tsx',
  'src/app/[locale]/(app)/leads/[id]/page.screen.test.tsx',
  'src/app/[locale]/(app)/providers/[id]/page.screen.test.tsx',
  'src/components/adjustments/monthly-adjustments.screen.test.tsx',
  'src/components/charges/charge-center.screen.test.tsx',
  'src/components/contracts/closure-summary.screen.test.tsx',
  'src/components/contracts/contract-detail.formats.test.tsx',
  'src/components/contracts/contract-list.screen.test.tsx',
  'src/components/contracts/contract-rules.test.tsx',
  'src/components/fees/fee-summary.test.tsx',
  'src/components/invoices/invoice-list.screen.test.tsx',
  'src/components/liquidaciones/liquidacion-detail.screen.test.tsx',
  'src/components/liquidaciones/liquidacion-list.screen.test.tsx',
  'src/components/properties/property-list.screen.test.tsx',
  'src/components/properties/property-valuations.screen.test.tsx',
  'src/components/renditions/rendition-detail.screen.test.tsx',
  'src/components/renditions/rendition-list.screen.test.tsx',
  'src/components/reports/reports-page.screen.test.tsx',
  'src/lib/format-duration.test.ts',
  'src/lib/format.test.ts',
]);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === 'node_modules' || name === '.next') return [];
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx|json)$/.test(name) ? [path] : [];
  });
}

describe('CP-3044 sin caracteres invisibles literales', () => {
  const withInvisible = [...files(join(ROOT, 'src')), ...files(join(ROOT, 'test'))]
    .filter((path) => INVISIBLE.test(readFileSync(path, 'utf8')))
    .map((path) => relative(ROOT, path));

  it('solo los archivos anteriores a esta rama (sin tocar) los tienen', () => {
    expect(withInvisible.filter((file) => !LEGACY.has(file))).toEqual([]);
  });

  it('la lista de archivos anteriores es exacta', () => {
    expect([...LEGACY].filter((file) => !withInvisible.includes(file))).toEqual([]);
  });
});
