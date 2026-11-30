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

/** Lo que admite un campo numérico. `pad`: el importe viaja siempre con sus 2 decimales (`1500.00`). */
export type AmountSpec = NumberReadOptions & { pad?: boolean };

/** Dinero: sin signo, hasta 2 decimales y lo que entra en `Decimal(15, 2)`. */
export const MONEY: AmountSpec = { maxDecimals: 2, maxIntegerDigits: MAX_MONEY_INTEGER_DIGITS, pad: true };
/** Dinero mayor que cero. */
export const MONEY_POSITIVE: AmountSpec = { ...MONEY, positive: true };
/** Dinero que admite signo (ajustes, notas, saldos). */
export const MONEY_SIGNED: AmountSpec = { ...MONEY, allowNegative: true };
/** Porcentaje sin signo con hasta 2 decimales. */
export const PERCENT: AmountSpec = { maxDecimals: 2, maxIntegerDigits: 3 };
/** Porcentaje sin signo con hasta 4 decimales (participaciones). */
export const PERCENT_4: AmountSpec = { maxDecimals: 4, maxIntegerDigits: 3 };
/** Tipo de cambio, mayor que cero, hasta 6 decimales. */
export const RATE: AmountSpec = { maxDecimals: 6, maxIntegerDigits: 9, positive: true };
/** Cantidad con hasta 3 decimales (consumos). */
export const QUANTITY_3: AmountSpec = { maxDecimals: 3, maxIntegerDigits: 12 };
/** Cantidad de cosas (cuotas, días): entero mayor que cero. */
export const COUNT: AmountSpec = { integer: true, positive: true, maxIntegerDigits: 9 };
/** Entero sin signo. */
export const WHOLE: AmountSpec = { integer: true, maxIntegerDigits: 9 };
/** Índices y variaciones, con signo y hasta 6 decimales. */
export const INDEX_VALUE: AmountSpec = { maxDecimals: 6, allowNegative: true, maxIntegerDigits: 9 };

/** Clave de `validation.*` que explica por qué no se pudo leer (o `null` si se leyó o está vacío). */
export function amountMessageKey(result: NumberReadResult): string | null {
  if (result.ok !== false) return null;
  switch (result.reason) {
    case 'decimalSeparator':
      return 'validation.numberSeparator';
    case 'tooManyDecimals':
      return 'validation.numberTooManyDecimals';
    case 'tooLarge':
      return 'validation.numberTooLarge';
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
  const result = readUserNumber(raw, locale, spec);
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
  return amountMessageKey(readUserNumber(raw, locale, spec));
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
