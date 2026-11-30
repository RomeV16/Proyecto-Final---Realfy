import { describe, expect, it } from 'vitest';
import { IndexType } from '@realfy/shared';
import {
  EXCHANGE_RATE_SPEC,
  INDEX_VALUE,
  MONEY,
  MONEY_POSITIVE,
  MONEY_SIGNED,
  PERCENT,
  PERCENT_4,
  QUANTITY_3,
  RATE,
  amountIssue,
  readAmount,
  readAmountResult,
  type AmountSpec,
  type NumberLocale,
} from './amount-input';
import { formatMoney } from './format';
import { parseBulk } from './index-values';
import { parseConsumptionInput } from './service-bills';
import { formToRule, MULTIPLIER, ruleToForm } from './penalty-rule';

/** Perfiles no monetarios: «25.123» tiene un solo grupo de tres cifras y puede ser 25,123 o 25123: se rechaza. */
const NON_MONEY: [string, AmountSpec][] = [
  ['INDEX_VALUE', INDEX_VALUE],
  ['QUANTITY_3', QUANTITY_3],
  ['RATE', RATE],
  ['EXCHANGE_RATE', EXCHANGE_RATE_SPEC],
  ['PERCENT', PERCENT],
  ['PERCENT_4', PERCENT_4],
  ['MULTIPLIER', MULTIPLIER],
];

describe('CP-3032 perfiles no monetarios: un solo grupo de tres cifras es ambiguo', () => {
  it.each(NON_MONEY)('%s: «25.123» y «1.000» en español, «25,123» y «1,000» en inglés se rechazan', (_name, spec) => {
    for (const [text, locale] of [
      ['25.123', 'es'],
      ['1.000', 'es'],
      ['25,123', 'en'],
      ['1,000', 'en'],
    ] as [string, NumberLocale][]) {
      expect(readAmount(text, locale, spec), `${text} (${locale})`).toBeNull();
    }
  });

  it.each(NON_MONEY)('%s: «25,123» en español, «25.123» en inglés y «25123» se leen sin ambigüedad', (name, spec) => {
    if (name === 'PERCENT' || name === 'PERCENT_4' || name === 'MULTIPLIER') return; // topes propios, ver CP-3033
    if (name === 'RATE' || name === 'EXCHANGE_RATE') return;
    expect(readAmount('25,123', 'es', spec)).toBe('25.123');
    expect(readAmount('25.123', 'en', spec)).toBe('25.123');
    expect(readAmount('25123', 'es', spec)).toBe('25123');
  });

  it('con varios grupos o con separador de miles y decimal es inequívoco', () => {
    expect(readAmount('1.234.567', 'es', QUANTITY_3)).toBe('1234567');
    expect(readAmount('1.234,5', 'es', INDEX_VALUE)).toBe('1234.5');
    expect(readAmount('1,234,567', 'en', QUANTITY_3)).toBe('1234567');
    expect(readAmount('1,234.5', 'en', INDEX_VALUE)).toBe('1234.5');
  });

  it('en dinero se mantiene la regla del idioma: «1.500» es mil quinientos', () => {
    expect(readAmount('1.500', 'es', MONEY)).toBe('1500.00');
    expect(readAmount('1,500', 'en', MONEY_POSITIVE)).toBe('1500.00');
  });

  it('el pegado de índices rechaza «25.123» en español y el consumo «12.345»', () => {
    const bulk = parseBulk('2026-09;25.123', IndexType.IPC, 'es');
    expect(bulk.rows).toEqual([]);
    expect(bulk.errors).toEqual([{ line: 1, text: '2026-09;25.123', reason: 'value' }]);
    expect(parseConsumptionInput('12.345', 'es')).toBeNull();
    expect(parseConsumptionInput('12,345', 'es')).toBe('12.345');
  });

  it('punitorios: «1.000» de tasa diaria y «2.000» de tope no se leen como 1000 y 2000', () => {
    const form = { ...ruleToForm(null, 'es'), value: '1.000' };
    expect(formToRule(form, 'es').ok).toBe(false);
    const cap = { ...ruleToForm(null, 'es'), maxMultiplier: '2.000' };
    expect(formToRule(cap, 'es').ok).toBe(false);
  });
});

describe('CP-3035 pegar lo copiado de la propia pantalla: formateador → lector', () => {
  const VALUES = ['0', '1500', '1500.5', '1234.56', '65.5', '1000000', '9999999999999.99', '0.01'];
  const CURRENCIES = ['ARS', 'USD', 'EUR'];

  it.each(['es', 'en'] as const)('%s: formatMoney (con símbolo y espacio) se lee de vuelta al mismo valor', (locale) => {
    for (const currency of CURRENCIES) {
      for (const value of VALUES) {
        const shown = formatMoney(value, currency, { decimals: 2, locale });
        const read = readAmount(shown, locale, MONEY);
        expect(read, `${shown} (${locale})`).not.toBeNull();
        // Sin coma flotante: las cifras salen tal cual, con 2 decimales.
        const [int, frac = ''] = value.split('.');
        expect(read).toBe(`${int}.${frac.padEnd(2, '0')}`);
      }
    }
  });

  it('con la moneda del campo conocida solo vale el símbolo de esa moneda', () => {
    const ars = { ...MONEY, currency: 'ARS' };
    const usd = { ...MONEY, currency: 'USD' };
    const eur = { ...MONEY, currency: 'EUR' };
    expect(readAmount('$ 1.500,00', 'es', ars)).toBe('1500.00');
    expect(readAmount('ARS 1.500,00', 'es', ars)).toBe('1500.00');
    expect(readAmount('US$ 1.500,00', 'es', usd)).toBe('1500.00');
    expect(readAmount('USD 1,500.00', 'en', usd)).toBe('1500.00');
    expect(readAmount('$1,500.00', 'en', usd)).toBe('1500.00');
    expect(readAmount('€ 1.500,00', 'es', eur)).toBe('1500.00');
    expect(readAmount('EUR 1.500,00', 'es', eur)).toBe('1500.00');
    // Un símbolo de otra moneda se rechaza con su propio motivo.
    for (const [text, spec] of [
      ['US$ 1.500,00', ars],
      ['$ 1.500,00', usd],
      ['€ 1.500,00', ars],
      ['USD 1.500,00', eur],
    ] as const) {
      expect(readAmountResult(text, 'es', spec), text).toEqual({ ok: false, reason: 'currencyMismatch' });
      expect(amountIssue(text, 'es', spec)).toBe('validation.numberCurrencyMismatch');
    }
  });

  it('sin moneda conocida solo vale lo que produce el formateador; nada de «tres mayúsculas cualesquiera»', () => {
    expect(readAmount('$ 1.500,00', 'es', MONEY)).toBe('1500.00');
    expect(readAmount('US$ 1.500,00', 'es', MONEY)).toBe('1500.00');
    expect(readAmount('EUR 1.500,00', 'es', MONEY)).toBe('1500.00');
    expect(readAmount('€ 1.500,00', 'es', MONEY)).toBeNull();
    expect(readAmount('€ 1,500.00', 'en', MONEY)).toBe('1500.00');
    expect(readAmount('ARS 1,500.00', 'en', MONEY)).toBe('1500.00');
    expect(readAmount('ABC 25,5', 'es', MONEY)).toBeNull();
    expect(readAmount('IPC 1,9', 'es', MONEY)).toBeNull();
    expect(readAmount('£ 1.500,00', 'es', MONEY)).toBeNull();
    // En español el formateador no produce «ARS» ni en inglés «US$»: no se aceptan sin moneda conocida.
    expect(readAmount('ARS 1.500,00', 'es', MONEY)).toBeNull();
    expect(readAmount('US$ 1,500.00', 'en', MONEY)).toBeNull();
  });

  it('ningún símbolo en porcentajes, índices, tasas ni cantidades', () => {
    for (const spec of [PERCENT, PERCENT_4, INDEX_VALUE, RATE, QUANTITY_3, EXCHANGE_RATE_SPEC]) {
      expect(readAmount('$ 1,5', 'es', spec)).toBeNull();
      expect(readAmount('US$ 1,5', 'es', spec)).toBeNull();
      expect(readAmount('ARS 1.5', 'en', spec)).toBeNull();
      expect(readAmount('IPC 1,9', 'es', spec)).toBeNull();
    }
  });

  it('el símbolo y el espacio (normal, U+00A0 o U+202F) se aceptan solo antes del número', () => {
    expect(readAmount('$\u00a01.500,00', 'es', MONEY)).toBe('1500.00');
    expect(readAmount('US$\u202f1,500.00', 'en', { ...MONEY, currency: 'USD' })).toBe('1500.00');
    expect(readAmount('1.500,00 $', 'es', MONEY)).toBeNull();
    expect(readAmount('1.500,00\u00a0$', 'es', MONEY)).toBeNull();
    expect(readAmount('1 500', 'es', MONEY)).toBeNull();
    expect(readAmount('1\u00a0500', 'es', MONEY)).toBeNull();
    expect(readAmount('1\u202f500,00', 'es', MONEY)).toBeNull();
    expect(readAmount('$1.5$00', 'es', MONEY)).toBeNull();
  });

  it('el importe negativo que muestra la pantalla también se lee', () => {
    expect(readAmount(formatMoney('-1500', 'ARS', { decimals: 2, locale: 'es' }), 'es', MONEY_SIGNED)).toBe('-1500.00');
    expect(readAmount(formatMoney('-1500', 'USD', { decimals: 2, locale: 'en' }), 'en', MONEY_SIGNED)).toBe('-1500.00');
  });
});
