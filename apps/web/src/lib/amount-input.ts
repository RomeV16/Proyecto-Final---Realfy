import {
  MAX_MONEY_INTEGER_DIGITS,
  formatEditableNumber,
  readUserNumber,
  type NumberLocale,
  type NumberReadOptions,
  type NumberReadResult,
} from '@realfy/shared';

/**
 * Lectura de los importes, porcentajes, índices y cantidades que escribe una persona.
 *
 * Es la única puerta de la web para esos campos: usa `readUserNumber` (el punto separa los miles y la coma el decimal en
 * español; al revés en inglés) y devuelve siempre el texto decimal con punto que pide la API, sin coma flotante.
 */
export type { NumberLocale };

/** Tipo de campo: decide el texto del aviso cuando el valor es demasiado grande. */
export type AmountKind = 'money' | 'percent' | 'percentOpen' | 'quantity';

/** Lo que admite un campo numérico. */
export type AmountSpec = NumberReadOptions & {
  /** El importe viaja siempre con sus 2 decimales (`1500.00`). */
  pad?: boolean;
  /** Moneda del campo cuando la conoce (`ARS`, `USD`, `EUR`): decide qué símbolo de moneda se acepta al pegar un importe. */
  currency?: string;
  /** Valor máximo (decimal en texto, inclusive). */
  max?: string;
  kind?: AmountKind;
};

/** Motivo de rechazo: los del lector compartido más el símbolo de otra moneda. */
export type AmountReadError = Extract<NumberReadResult, { ok: false }>['reason'] | 'currencyMismatch';
export type AmountReadResult = { ok: true; value: string } | { ok: false; reason: AmountReadError } | { ok: 'empty' };

/** Dinero: sin signo, hasta 2 decimales y lo que entra en `Decimal(15, 2)`. */
export const MONEY: AmountSpec = { maxDecimals: 2, maxIntegerDigits: MAX_MONEY_INTEGER_DIGITS, pad: true, kind: 'money' };
/** Dinero mayor que cero. */
export const MONEY_POSITIVE: AmountSpec = { ...MONEY, positive: true };
/** Dinero que admite signo (ajustes, notas, saldos). */
export const MONEY_SIGNED: AmountSpec = { ...MONEY, allowNegative: true };
/** Porcentaje de 0 a 100 con hasta 2 decimales (`percentageString` de la comisión). */
export const PERCENT: AmountSpec = { maxDecimals: 2, maxIntegerDigits: 3, max: '100', strictGroup: true, kind: 'percent' };
/** Porcentaje de 0 a 100 con hasta 4 decimales (participaciones y honorarios). */
export const PERCENT_4: AmountSpec = { maxDecimals: 4, maxIntegerDigits: 3, max: '100', strictGroup: true, kind: 'percent' };
/** Porcentaje que puede pasar de 100 (ajuste de un contrato), hasta 2 decimales. */
export const PERCENT_OPEN: AmountSpec = { maxDecimals: 2, maxIntegerDigits: 4, strictGroup: true, kind: 'percentOpen' };
/** Tipo de cambio de caja y depósito (`rate` del esquema de caja), mayor que cero, hasta 6 decimales. */
export const RATE: AmountSpec = { maxDecimals: 6, maxIntegerDigits: 9, positive: true, strictGroup: true, kind: 'quantity' };
/** Cotización de una factura (`RATE_RE` del DTO de facturas: 6 enteros y 6 decimales), mayor que cero. */
export const EXCHANGE_RATE_SPEC: AmountSpec = { maxDecimals: 6, maxIntegerDigits: 6, positive: true, strictGroup: true, kind: 'quantity' };
/** Cantidad de un renglón de factura (`DECIMAL_RE` del DTO: 9 enteros y 4 decimales), mayor que cero. */
export const INVOICE_QUANTITY: AmountSpec = { maxDecimals: 4, maxIntegerDigits: 9, positive: true, strictGroup: true, kind: 'quantity' };
/** Precio unitario de un renglón de factura (`DECIMAL_RE` del DTO: 9 enteros y 4 decimales). */
export const INVOICE_UNIT_PRICE: AmountSpec = { maxDecimals: 4, maxIntegerDigits: 9, strictGroup: true, kind: 'quantity' };
/** Cantidad con hasta 3 decimales (consumos). */
export const QUANTITY_3: AmountSpec = { maxDecimals: 3, maxIntegerDigits: 12, strictGroup: true, kind: 'quantity' };
/** Entero sin signo. */
export const WHOLE: AmountSpec = { integer: true, maxIntegerDigits: 9, kind: 'quantity' };
/** Cantidad de cosas (cuotas, días): entero mayor que cero. */
export const COUNT: AmountSpec = { integer: true, positive: true, maxIntegerDigits: 9, kind: 'quantity' };
/** Índices y variaciones, con signo y hasta 6 decimales (`CreateIndexDataSchema`). */
export const INDEX_VALUE: AmountSpec = { maxDecimals: 6, allowNegative: true, maxIntegerDigits: 9, strictGroup: true, kind: 'quantity' };

/** Compara dos decimales en texto sin pasar por coma flotante: -1, 0 o 1. */
export function compareDecimals(a: string, b: string): number {
  const split = (v: string) => {
    const [int, frac = ''] = v.replace(/^-/, '').split('.');
    return [int.replace(/^0+(?=\d)/, ''), frac.replace(/0+$/, '')] as const;
  };
  const [ai, af] = split(a);
  const [bi, bf] = split(b);
  if (ai.length !== bi.length) return ai.length < bi.length ? -1 : 1;
  if (ai !== bi) return ai < bi ? -1 : 1;
  const len = Math.max(af.length, bf.length);
  const [x, y] = [af.padEnd(len, '0'), bf.padEnd(len, '0')];
  return x === y ? 0 : x < y ? -1 : 1;
}

/** Símbolos y códigos de moneda que se aceptan al pegar un importe, por moneda. */
const SYMBOLS: Record<string, string[]> = { ARS: ['$', 'ARS'], USD: ['US$', 'USD', 'U$S'], EUR: ['€', 'EUR'] };
/** Lo que produce el formateador de la app para cada idioma (cuando el campo no conoce su moneda). */
const FORMATTER_SYMBOLS: Record<NumberLocale, string[]> = { es: ['$', 'US$', 'EUR'], en: ['ARS', '$', '€'] };
const CURRENCY_PREFIX = /^\s*(-?)\s*(US\$|U\$S|USD|ARS|EUR|\$|€)[\s\u00a0\u202f]*(?=\d)/;

/**
 * Quita el símbolo de moneda que está ANTES del número (con el espacio normal, U+00A0 o U+202F que lo separa), solo en
 * campos de dinero. Con la moneda del campo conocida solo vale el símbolo de esa moneda; sin ella, el que produce el
 * formateador de la app en ese idioma. Cualquier otro texto, y cualquier símbolo en un campo que no es dinero, queda
 * y se rechaza.
 */
function withoutCurrency(raw: string, locale: NumberLocale, spec: AmountSpec): { text: string } | { mismatch: true } {
  if (spec.kind !== 'money') return { text: raw };
  const match = CURRENCY_PREFIX.exec(raw);
  if (!match) return { text: raw };
  const token = match[2];
  const own = spec.currency ? [...(SYMBOLS[spec.currency] ?? []), ...(spec.currency === 'USD' && locale === 'en' ? ['$'] : [])] : FORMATTER_SYMBOLS[locale];
  if (!own.includes(token)) return { mismatch: true };
  return { text: raw.replace(CURRENCY_PREFIX, '$1') };
}

/**
 * Lee lo escrito con el lector compartido más las reglas propias del perfil (`max` y la moneda). El separador de miles
 * de un campo `strictGroup` se rechaza cuando es ambiguo.
 */
export function readAmountResult(raw: string | null | undefined, locale: NumberLocale, spec: AmountSpec): AmountReadResult {
  const stripped = withoutCurrency(raw ?? '', locale, spec);
  if ('mismatch' in stripped) return { ok: false, reason: 'currencyMismatch' };
  const result = readUserNumber(stripped.text, locale, spec) as AmountReadResult;
  if (result.ok !== true) return result;
  if (spec.max !== undefined && compareDecimals(result.value, spec.max) > 0) return { ok: false, reason: 'tooLarge' };
  return result;
}

/** Clave de `validation.*` que explica por qué no se pudo leer (o `null` si se leyó o está vacío). */
export function amountMessageKey(result: AmountReadResult, spec?: AmountSpec): string | null {
  if (result.ok !== false) return null;
  switch (result.reason) {
    case 'decimalSeparator':
      return 'validation.numberSeparator';
    case 'ambiguousGroup':
      return 'validation.numberGroupAmbiguous';
    case 'currencyMismatch':
      return 'validation.numberCurrencyMismatch';
    case 'tooManyDecimals':
      return 'validation.numberTooManyDecimals';
    case 'tooLarge':
      return spec?.kind === 'percent'
        ? 'validation.numberTooLargePercent'
        : spec?.kind === 'percentOpen'
          ? 'validation.numberTooLargePercentOpen'
          : spec?.kind === 'quantity'
          ? 'validation.numberTooLargeQuantity'
          : 'validation.numberTooLarge';
    case 'integer':
      return 'validation.integerOnly';
    case 'positive':
      return 'validation.mustBePositive';
    case 'negative':
      return 'validation.numberNegative';
    default:
      return 'validation.numberFormat';
  }
}

/** Lee el texto escrito: `null` si está vacío o no se entiende. Devuelve el decimal con punto. */
export function readAmount(raw: string | null | undefined, locale: NumberLocale, spec: AmountSpec): string | null {
  const result = readAmountResult(raw, locale, spec);
  if (result.ok !== true) return null;
  return spec.pad ? padDecimals(result.value, spec.maxDecimals ?? 2) : result.value;
}

/** `1500` -> `1500.00`; `-0.5` -> `-0.50`. */
export function padDecimals(value: string, decimals: number): string {
  const [int, fraction = ''] = value.split('.');
  return decimals > 0 ? `${int}.${fraction.padEnd(decimals, '0')}` : int;
}

/** Clave del mensaje de un campo no vacío que no se entiende; `null` si es válido o está vacío. */
export function amountIssue(raw: string | null | undefined, locale: NumberLocale, spec: AmountSpec): string | null {
  return amountMessageKey(readAmountResult(raw, locale, spec), spec);
}

/** Un valor guardado, tal como se escribe en el idioma de la interfaz (se lee igual). */
export function editableAmount(stored: string | number | null | undefined, locale: NumberLocale): string {
  return formatEditableNumber(stored, locale);
}

/** El texto decimal canónico es cero (`0`, `-0.00`). */
export function isZeroAmount(value: string): boolean {
  return /^-?0+(\.0*)?$/.test(value);
}

/** El idioma que `useZodForm` le pasa a un esquema de formulario (`es` si quien lo llama no lo informa). */
export function localeOfContext(context: object | undefined): NumberLocale {
  return (context as { locale?: NumberLocale } | undefined)?.locale === 'en' ? 'en' : 'es';
}

/**
 * Un número escrito antes, para un idioma distinto o sin idioma (borrador del formato anterior). NUNCA se reinterpreta:
 * - con idioma de origen, se lee con ese idioma y, si se lee sin error ni ambigüedad, se reescribe en el de destino con
 *   el mismo valor exacto;
 * - sin idioma de origen (`legacy`) no hay forma de saber qué quiso decir la persona: lo que tiene punto o coma se
 *   descarta y lo que es solo dígitos se conserva;
 * - lo que no se puede convertir se vacía (`dropped`) para que se vuelva a escribir.
 */
export function convertTyped(text: string | undefined, from: NumberLocale | 'legacy', to: NumberLocale, spec: AmountSpec): { text: string; dropped: boolean } {
  const typed = text ?? '';
  if (!typed.trim()) return { text: typed, dropped: false };
  if (from === 'legacy') return /^\d+$/.test(typed.trim()) ? { text: typed, dropped: false } : { text: '', dropped: true };
  const canonical = readAmount(typed, from, { ...spec, pad: false });
  if (canonical === null) return { text: '', dropped: true };
  // Mismo idioma: lo que se lee queda como lo escribió la persona; en otro idioma se reescribe con el mismo valor exacto.
  return { text: from === to ? typed : editableAmount(canonical, to), dropped: false };
}
