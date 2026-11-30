import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  EXCHANGE_RATE_SPEC,
  INDEX_VALUE,
  INVOICE_QUANTITY,
  INVOICE_UNIT_PRICE,
  MONEY,
  PERCENT,
  PERCENT_4,
  QUANTITY_3,
  RATE,
  compareDecimals,
  readAmountResult,
  type AmountSpec,
} from './amount-input';

/**
 * CP-3033: cada perfil que usa un formulario se prueba contra el esquema de la API del campo. Se prueban los bordes
 * (máximo de enteros y de decimales, y uno más) y lo que el perfil acepta lo acepta el esquema, y al revés. El texto
 * del esquema (regex o llamada) tiene que seguir en su archivo: si la API cambia, esta prueba lo avisa.
 */
const SHARED = join(__dirname, '../../../../packages/shared/src');

interface Profile {
  name: string;
  spec: AmountSpec;
  file: string;
  /** Texto que tiene que seguir en el archivo del esquema. */
  literal: string;
  /** Lo que acepta el esquema (la regex y los topes), sobre el texto decimal con punto. */
  schema: (value: string) => boolean;
}

const regex = (re: RegExp, max?: string) => (value: string) => re.test(value) && (max === undefined || compareDecimals(value, max) <= 0);

const PROFILES: Profile[] = [
  { name: 'MONEY', spec: MONEY, file: 'schemas/liquidacion.schema.ts', literal: '/^\\d{1,13}(\\.\\d{1,2})?$/', schema: regex(/^\d{1,13}(\.\d{1,2})?$/) },
  { name: 'PERCENT', spec: PERCENT, file: 'schemas/commission.schema.ts', literal: '/^\\d{1,3}(\\.\\d{1,2})?$/', schema: regex(/^\d{1,3}(\.\d{1,2})?$/, '100') },
  { name: 'PERCENT_4', spec: PERCENT_4, file: 'schemas/party.schema.ts', literal: '/^\\d{1,3}(\\.\\d{1,4})?$/', schema: regex(/^\d{1,3}(\.\d{1,4})?$/, '100') },
  { name: 'INVOICE_QUANTITY', spec: INVOICE_QUANTITY, file: 'dto/invoices.ts', literal: 'const DECIMAL_RE = /^\\d{1,9}(\\.\\d{1,4})?$/;', schema: regex(/^\d{1,9}(\.\d{1,4})?$/) },
  { name: 'INVOICE_UNIT_PRICE', spec: INVOICE_UNIT_PRICE, file: 'dto/invoices.ts', literal: 'const DECIMAL_RE = /^\\d{1,9}(\\.\\d{1,4})?$/;', schema: regex(/^\d{1,9}(\.\d{1,4})?$/) },
  { name: 'EXCHANGE_RATE', spec: EXCHANGE_RATE_SPEC, file: 'dto/invoices.ts', literal: 'const RATE_RE = /^\\d{1,6}(\\.\\d{1,6})?$/;', schema: regex(/^\d{1,6}(\.\d{1,6})?$/) },
  { name: 'RATE', spec: RATE, file: 'schemas/cash.schema.ts', literal: '/^\\d+(\\.\\d{1,6})?$/', schema: regex(/^\d+(\.\d{1,6})?$/) },
  { name: 'QUANTITY_3', spec: QUANTITY_3, file: 'schemas/service.schema.ts', literal: 'consumption: decimal(3)', schema: regex(/^\d+(\.\d{1,3})?$/) },
  { name: 'INDEX_VALUE', spec: INDEX_VALUE, file: 'schemas/contract.schema.ts', literal: '/^-?\\d+(\\.\\d{1,6})?$/', schema: regex(/^-?\d+(\.\d{1,6})?$/) },
];

/** Valores en el borde: del máximo de enteros y decimales del perfil, y uno más de cada. */
function edgeValues(spec: AmountSpec): string[] {
  const int = spec.maxIntegerDigits ?? 13;
  const dec = spec.maxDecimals ?? 6;
  const ints = ['0', '1', '9'.repeat(int), '9'.repeat(int + 1), '1'.repeat(int)];
  const fracs = ['', ...(dec > 0 ? ['5', '9'.repeat(dec)] : []), '9'.repeat(dec + 1)];
  const values = ints.flatMap((i) => fracs.map((f) => (f ? `${i}.${f}` : i)));
  if (spec.max !== undefined) values.push(spec.max, `${spec.max}.${'0'.repeat(Math.max(dec, 1))}`, `${spec.max}.${'0'.repeat(Math.max(dec - 1, 0))}1`);
  return values;
}

describe('CP-3033 los perfiles de los formularios coinciden con el esquema de la API', () => {
  it.each(PROFILES)('$name: el texto del esquema sigue en $file', ({ file, literal }) => {
    expect(readFileSync(join(SHARED, file), 'utf8')).toContain(literal);
  });

  it.each(PROFILES)('$name: lo que acepta el perfil lo acepta el esquema y al revés (bordes de enteros y decimales)', ({ spec, schema }) => {
    const disagreements: string[] = [];
    for (const value of edgeValues(spec)) {
      // «en»: el punto es el decimal y no hay separador de miles que confundir.
      const result = readAmountResult(value, 'en', { ...spec, strictGroup: false });
      const profileAccepts = result.ok === true && !(spec.positive && /^0(\.0*)?$/.test(value));
      const schemaAccepts = schema(value);
      // El perfil puede ser más estricto que un esquema sin tope de enteros; nunca más laxo.
      const unbounded = spec.maxIntegerDigits !== undefined && value.split('.')[0].length > spec.maxIntegerDigits;
      if (profileAccepts && !schemaAccepts) disagreements.push(`${value}: el perfil acepta y la API rechaza`);
      if (!profileAccepts && schemaAccepts && !unbounded && !(spec.positive && /^0(\.0*)?$/.test(value))) {
        disagreements.push(`${value}: la API acepta y el perfil rechaza`);
      }
    }
    expect(disagreements).toEqual([]);
  });

  it('el valor guardado de más decimales que el perfil no se muestra en un formato que no se pueda volver a enviar', () => {
    // «0.0350» (4 decimales) en un perfil de 2 decimales: no es un valor que el formulario pueda producir.
    expect(readAmountResult('0.035', 'en', { ...PERCENT, strictGroup: false }).ok).toBe(false);
    expect(readAmountResult('0.035', 'en', PERCENT_4).ok).toBe(true);
  });
});
