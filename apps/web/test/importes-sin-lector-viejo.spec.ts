import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * CP-2960: los importes, porcentajes y cantidades que escribe una persona se leen con `readUserNumber` (vía
 * `lib/amount-input`), que sabe del idioma. Esta prueba falla si aparece un uso nuevo de la lectura vieja
 * (`toDecimalString`, `parseFloat(`, `.replace(',', '.')`) o de un `<input type="number">`, que en español lee «1.500»
 * como 1,5, fuera de la lista de excepciones de abajo.
 */
const SRC = join(__dirname, '../src');

const FORBIDDEN: { name: string; pattern: RegExp }[] = [
  { name: 'toDecimalString', pattern: /\btoDecimalString\b/ },
  { name: 'parseFloat(', pattern: /\bparseFloat\(/ },
  { name: "replace(',', '.')", pattern: /\.replace\(\s*','\s*,\s*'\.'\s*\)/ },
  { name: 'type="number"', pattern: /type=["']number["']|type:\s*['"]number['"]/ },
];

/**
 * Lo que sigue usando la lectura vieja, con el motivo. Las zonas reservadas están pendientes de migrar; el resto son
 * campos que no son importes ni porcentajes (enteros de configuración) o gráficos.
 */
const EXCEPTIONS: Record<string, { allow: string[]; why: string }> = {
  // Zonas reservadas: otra rama las está cambiando; se migran después de que entre.
  'components/liquidaciones/liquidacion-detail.tsx': { allow: ['toDecimalString'], why: 'zona reservada (liquidaciones), pendiente de migrar' },
  'components/liquidaciones/payment-form.tsx': { allow: ['type="number"'], why: 'zona reservada (liquidaciones), pendiente de migrar' },
  'lib/charges.ts': { allow: ['toDecimalString'], why: 'lo usa solo el centro de carga (components/charges, zona reservada)' },
  'lib/cash.ts': { allow: ['toDecimalString'], why: 'parsePositiveAmount obsoleta: la usa solo liquidaciones/payment-form (zona reservada)' },
  // Definición de la función obsoleta.
  'lib/index-values.ts': { allow: ['toDecimalString', "replace(',', '.')"], why: 'definición de la función obsoleta' },
  // Enteros que no son importes ni porcentajes.
  'components/inbox/inbox-settings.tsx': { allow: ['type="number"'], why: 'minutos y horas enteros' },
  'components/listings/portals-settings-dialog.tsx': { allow: ['type="number"'], why: 'días enteros' },
  'components/invoices/fiscal/pdv-section.tsx': { allow: ['type="number"'], why: 'número de punto de venta entero' },
  'components/invoices/fiscal/emission-recovery-section.tsx': { allow: ['type="number"'], why: 'número de punto de venta entero' },
  'components/settings/ticket-categories-manager.tsx': { allow: ['type="number"'], why: 'orden entero' },
  'app/[locale]/(app)/configuracion/pipeline/page.tsx': { allow: ['type="number"'], why: 'días enteros' },
  // Eje de un gráfico, no un campo.
  'components/dashboard/portfolio-analytics.tsx': { allow: ['type="number"'], why: 'eje de un gráfico' },
  'components/reports/report-chart.tsx': { allow: ['type="number"'], why: 'eje de un gráfico' },
};

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe('CP-2960 lectura de importes: sin usos nuevos de la lectura que no sabe de idioma', () => {
  const files = sources(SRC).map((path) => ({ file: relative(SRC, path), text: readFileSync(path, 'utf8') }));

  it('ningún archivo usa la lectura vieja fuera de la lista de excepciones', () => {
    const found = files.flatMap(({ file, text }) =>
      FORBIDDEN.filter(({ name, pattern }) => pattern.test(text) && !(EXCEPTIONS[file]?.allow ?? []).includes(name)).map(
        ({ name }) => `${file}: ${name}`,
      ),
    );
    expect(found).toEqual([]);
  });

  it('cada excepción sigue siendo necesaria (si ya no se usa, se saca de la lista)', () => {
    const stale = Object.entries(EXCEPTIONS).flatMap(([file, { allow }]) => {
      const text = files.find((f) => f.file === file)?.text ?? '';
      return allow.filter((name) => !FORBIDDEN.find((f) => f.name === name)!.pattern.test(text)).map((name) => `${file}: ${name}`);
    });
    expect(stale).toEqual([]);
  });

  it('las excepciones de zonas reservadas son las únicas que tocan un campo de dinero', () => {
    const reserved = Object.keys(EXCEPTIONS).filter((f) => EXCEPTIONS[f].why.includes('reservada'));
    expect(reserved.sort((a, b) => a.localeCompare(b))).toEqual([
      'components/liquidaciones/liquidacion-detail.tsx',
      'components/liquidaciones/payment-form.tsx',
      'lib/cash.ts',
      'lib/charges.ts',
    ]);
  });
});
