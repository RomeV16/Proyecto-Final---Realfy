import { formatEditableNumber, readCoordinate, readUserNumber, type NumberLocale, type NumberReadOptions } from './number-input';

type Case = [text: string, expected: string, options?: NumberReadOptions];

/** Resultado esperado: el valor canónico, o `empty`, o el motivo del rechazo. */
function check(locale: NumberLocale, [text, expected, options]: Case) {
  const result = readUserNumber(text, locale, options);
  if (expected === 'empty') return expect(result).toEqual({ ok: 'empty' });
  if (/^-?\d/.test(expected)) return expect(result).toEqual({ ok: true, value: expected });
  return expect(result).toEqual({ ok: false, reason: expected });
}

const ES: Case[] = [
  ['65,5', '65.5'],
  ['1.500', '1500'],
  ['150.000', '150000'],
  ['1.500,25', '1500.25'],
  ['1.500.000', '1500000'],
  ['65.5', 'decimalSeparator'],
  ['1.50', 'decimalSeparator'],
  ['1.5000', 'decimalSeparator'],
  ['0.500', 'decimalSeparator'],
  ['1,500.25', 'decimalSeparator'],
  ['12.34.567', 'decimalSeparator'],
  ['1e3', 'invalid'],
  ['abc', 'invalid'],
  ['65,5m2', 'invalid'],
  ['--5', 'invalid'],
  [' 12 ', '12'],
  ['007', '7'],
  ['0', '0'],
  ['', 'empty'],
  ['   ', 'empty'],
  ['-5', 'negative'],
  ['-5', '-5', { allowNegative: true }],
  ['-0,5', '-0.5', { allowNegative: true }],
  ['0', 'positive', { positive: true }],
  ['0,00', 'positive', { positive: true }],
  ['0,01', '0.01', { positive: true }],
  ['2,5', 'integer', { integer: true }],
  ['3', '3', { integer: true }],
  ['3.000', '3000', { integer: true }],
  ['1,1234567', 'tooManyDecimals'],
  ['1500,255', 'tooManyDecimals', { maxDecimals: 2 }],
  ['1500,25', '1500.25', { maxDecimals: 2 }],
  // Tope de las columnas Decimal(15, 2): 13 enteros y 2 decimales.
  ['9.999.999.999.999,99', '9999999999999.99', { maxDecimals: 2, maxIntegerDigits: 13 }],
  ['10.000.000.000.000', 'tooLarge', { maxDecimals: 2, maxIntegerDigits: 13 }],
  ['00000000000000012', '12', { maxIntegerDigits: 13 }],
];

const EN: Case[] = [
  ['65.5', '65.5'],
  ['1,500', '1500'],
  ['150,000', '150000'],
  ['1,500.25', '1500.25'],
  ['1,500,000', '1500000'],
  ['65,5', 'decimalSeparator'],
  ['1,50', 'decimalSeparator'],
  ['1,5000', 'decimalSeparator'],
  ['1.500,25', 'decimalSeparator'],
  ['12,34,567', 'decimalSeparator'],
  ['1e3', 'invalid'],
  ['abc', 'invalid'],
  [' 12 ', '12'],
  ['', 'empty'],
  ['-5', 'negative'],
  ['0', 'positive', { positive: true }],
  ['2.5', 'integer', { integer: true }],
  ['3,000', '3000', { integer: true }],
  ['1.1234567', 'tooManyDecimals'],
];

describe('readUserNumber', () => {
  it.each(ES)('CP-2450 — español: «%s» → %s', (...c) => check('es', c as unknown as Case));
  it.each(EN)('CP-2450 — inglés: «%s» → %s', (...c) => check('en', c as unknown as Case));

  it('CP-3042 — strictGroup: un solo grupo de tres cifras es ambiguo; varios grupos o un decimal, no', () => {
    const strict = { strictGroup: true };
    expect(readUserNumber('25.123', 'es', strict)).toEqual({ ok: false, reason: 'ambiguousGroup' });
    expect(readUserNumber('1.000', 'es', strict)).toEqual({ ok: false, reason: 'ambiguousGroup' });
    expect(readUserNumber('25,123', 'en', strict)).toEqual({ ok: false, reason: 'ambiguousGroup' });
    expect(readUserNumber('1.234.567', 'es', strict)).toEqual({ ok: true, value: '1234567' });
    expect(readUserNumber('1.234,5', 'es', strict)).toEqual({ ok: true, value: '1234.5' });
    expect(readUserNumber('25,123', 'es', strict)).toEqual({ ok: true, value: '25.123' });
    expect(readUserNumber('25.123', 'en', strict)).toEqual({ ok: true, value: '25.123' });
    expect(readUserNumber('1.500', 'es')).toEqual({ ok: true, value: '1500' });
  });

  it('CP-2450 — nunca usa coma flotante: conserva todos los dígitos', () => {
    expect(readUserNumber('12345678901234567,123456', 'es')).toEqual({ ok: true, value: '12345678901234567.123456' });
    expect(readUserNumber('0,1', 'es')).toEqual({ ok: true, value: '0.1' });
  });
});

describe('readCoordinate', () => {
  it.each([
    ['-34.6037', 90, { ok: true, value: '-34.6037' }],
    ['-34.60371234567', 90, { ok: true, value: '-34.60371234567' }],
    ['-58.3816', 180, { ok: true, value: '-58.3816' }],
    ['', 90, { ok: 'empty' }],
    ['-34,6037', 90, { ok: false, reason: 'decimalSeparator' }],
    ['95', 90, { ok: false, reason: 'invalid' }],
    ['abc', 90, { ok: false, reason: 'invalid' }],
  ])('CP-2451 — coordenada «%s» (límite %s)', (text, limit, expected) => {
    expect(readCoordinate(text as string, limit as 90 | 180)).toEqual(expected);
  });
});

describe('formatEditableNumber', () => {
  it.each([
    ['65.5', 'es', '65,5'],
    ['65.5', 'en', '65.5'],
    ['90000.00', 'es', '90000'],
    ['90000.10', 'en', '90000.1'],
    [1500.25, 'es', '1500,25'],
    [null, 'es', ''],
    ['sin número', 'es', 'sin número'],
  ])('CP-2452 — se muestra «%s» en %s como «%s»', (stored, locale, expected) => {
    expect(formatEditableNumber(stored as string | number | null, locale as NumberLocale)).toBe(expected);
  });
});
