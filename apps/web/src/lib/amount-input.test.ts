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

  it.each(['es', 'en'] as const)('%s: formatMoney (con símbolo y espacio) se lee de vuelta al mismo valor, con la moneda del campo', (locale) => {
    for (const currency of CURRENCIES) {
      for (const value of VALUES) {
        const shown = formatMoney(value, currency, { decimals: 2, locale });
        const read = readAmount(shown, locale, { ...MONEY, currency });
        expect(read, `${shown} (${locale})`).not.toBeNull();
        // Sin coma flotante: las cifras salen tal cual, con 2 decimales.
        const [int, frac = ''] = value.split('.');
        expect(read).toBe(`${int}.${frac.padEnd(2, '0')}`);
        // Sin moneda conocida lo que trae símbolo se rechaza (como en main).
        expect(readAmount(shown, locale, MONEY), `${shown} sin moneda`).toBeNull();
      }
    }
  });

  // El símbolo que produce el formateador de la app para cada moneda: el mismo en los dos idiomas.
  const SYMBOL = {
    es: { ARS: '$', USD: 'US$', EUR: 'EUR' },
    en: { ARS: '$', USD: 'US$', EUR: 'EUR' },
  } as const;
  const TEXTS = ['$ N', 'US$ N', 'EUR N', 'ARS N', '$N', '€N', 'N'] as const;

  it('el formateador de la app produce los símbolos de la tabla (no divergen)', () => {
    for (const locale of ['es', 'en'] as const) {
      for (const currency of ['ARS', 'USD', 'EUR'] as const) {
        expect(formatMoney('1500', currency, { decimals: 2, locale }).startsWith(SYMBOL[locale][currency]), `${locale} ${currency}`).toBe(true);
      }
    }
  });

  it.each(['es', 'en'] as const)('%s: tabla de símbolos por moneda del campo (ARS, USD, EUR y sin moneda)', (locale) => {
    const number = locale === 'es' ? '1.500,00' : '1,500.00';
    for (const currency of ['ARS', 'USD', 'EUR', undefined] as const) {
      for (const template of TEXTS) {
        const text = template.replace('N', number);
        const symbol = template === 'N' ? null : template.replace(' N', '').replace('N', '');
        const result = readAmountResult(text, locale, { ...MONEY, currency });
        const label = `${locale} · campo ${currency ?? 'sin moneda'} · «${text}»`;
        if (symbol === null) expect(result, label).toEqual({ ok: true, value: '1500.00' });
        else if (currency === undefined) expect(result, label).toEqual({ ok: false, reason: 'currencySymbol' });
        else if (SYMBOL[locale][currency] === symbol) expect(result, label).toEqual({ ok: true, value: '1500.00' });
        else expect(result, label).toEqual({ ok: false, reason: 'currencyMismatch' });
      }
    }
  });

  it('los motivos tienen su mensaje: otra moneda y «escribí solo el número»', () => {
    expect(amountIssue('US$ 1.500,00', 'es', { ...MONEY, currency: 'ARS' })).toBe('validation.numberCurrencyMismatch');
    expect(amountIssue('US$1,500', 'en', { ...MONEY, currency: 'ARS' })).toBe('validation.numberCurrencyMismatch');
    expect(amountIssue('US$ 1.500,00', 'es', MONEY)).toBe('validation.numberNoSymbol');
    expect(amountIssue('EUR 1.500', 'es', MONEY)).toBe('validation.numberNoSymbol');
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
    expect(readAmount('$\u00a01.500,00', 'es', { ...MONEY, currency: 'ARS' })).toBe('1500.00');
    expect(readAmount('US$\u202f1,500.00', 'en', { ...MONEY, currency: 'USD' })).toBe('1500.00');
    expect(readAmount('1.500,00 $', 'es', MONEY)).toBeNull();
    expect(readAmount('1.500,00\u00a0$', 'es', MONEY)).toBeNull();
    expect(readAmount('1 500', 'es', MONEY)).toBeNull();
    expect(readAmount('1\u00a0500', 'es', MONEY)).toBeNull();
    expect(readAmount('1\u202f500,00', 'es', MONEY)).toBeNull();
    expect(readAmount('$1.5$00', 'es', MONEY)).toBeNull();
  });

  it('el importe negativo que muestra la pantalla también se lee', () => {
    expect(readAmount(formatMoney('-1500', 'ARS', { decimals: 2, locale: 'es' }), 'es', { ...MONEY_SIGNED, currency: 'ARS' })).toBe('-1500.00');
    expect(readAmount(formatMoney('-1500', 'USD', { decimals: 2, locale: 'en' }), 'en', { ...MONEY_SIGNED, currency: 'USD' })).toBe('-1500.00');
  });
  it('CP-3166 — el signo menos tipográfico (U+2212) es un signo menos donde se admiten negativos', () => {
    expect(readAmount('\u22121.500,00', 'es', MONEY_SIGNED)).toBe('-1500.00');
    expect(readAmount('\u22121,500.00', 'en', MONEY_SIGNED)).toBe('-1500.00');
    expect(readAmount('\u2212$ 1.500,00', 'es', { ...MONEY_SIGNED, currency: 'ARS' })).toBe('-1500.00');
  });

  it('CP-3166 — donde no se admiten negativos, el U+2212 da el aviso de negativos y no el del símbolo de moneda', () => {
    expect(amountIssue('\u22121.500,00', 'es', MONEY)).toBe('validation.numberNegative');
    expect(amountIssue('\u22121.500,00', 'es', MONEY_POSITIVE)).toBe('validation.numberNegative');
    expect(amountIssue('\u22121.500,00', 'es', { ...MONEY, currency: 'ARS' })).toBe('validation.numberNegative');
    expect(amountIssue('\u221225', 'es', PERCENT)).toBe('validation.numberNegative');
  });

  it('CP-3166 — «+1.500» no es un símbolo de moneda: se rechaza por formato', () => {
    for (const spec of [MONEY, MONEY_SIGNED, { ...MONEY, currency: 'ARS' }]) {
      const key = amountIssue('+1.500', 'es', spec);
      expect(key).not.toBeNull();
      expect(key).not.toBe('validation.numberNoSymbol');
      expect(key).not.toBe('validation.numberCurrencyMismatch');
    }
    expect(amountIssue('+1.500', 'es', MONEY)).toBe('validation.numberFormat');
  });
});
