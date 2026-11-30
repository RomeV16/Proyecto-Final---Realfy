/**
 * Lector único de los números que escribe una persona (superficie, precios, tasaciones...).
 *
 * - Español: la coma es el decimal y el punto separa los miles («1.500» = mil quinientos,
 *   «1.500,25», «65,5»). «65.5» se rechaza con un aviso porque es ambiguo.
 * - Inglés: al revés (`1,500.25`, `65.5`); «65,5» se rechaza.
 * - Los miles solo se aceptan bien formados (grupos de tres, el primero de 1 a 3 cifras sin cero adelante).
 * - Nunca usa coma flotante: devuelve el texto decimal canónico (`1500.25`) que se manda a la API.
 */

export type NumberLocale = 'es' | 'en';

export type NumberReadError =
  /** Texto que no es un número. */
  | 'invalid'
  /** Un separador en la posición que no corresponde al idioma (por ejemplo «65.5» en español): ambiguo. */
  | 'decimalSeparator'
  /** Más decimales de los que admite el campo. */
  | 'tooManyDecimals'
  /** El campo es entero y se escribió un decimal. */
  | 'integer'
  /** El campo exige un valor mayor que cero. */
  | 'positive'
  /** El campo no admite negativos. */
  | 'negative'
  /** Más cifras enteras de las que entran en la columna. */
  | 'tooLarge'
  /** Un solo separador de miles seguido de tres cifras en un campo `strictGroup` («25.123» en español): ¿25,123 o 25123? */
  | 'ambiguousGroup';

export type NumberReadResult =
  | { ok: true; value: string }
  | { ok: false; reason: NumberReadError }
  /** Campo vacío (o solo espacios). */
  | { ok: 'empty' };

export interface NumberReadOptions {
  /** Cantidad máxima de decimales (por defecto 6). */
  maxDecimals?: number;
  /** El campo es entero: «2,5» se rechaza. */
  integer?: boolean;
  /** El valor tiene que ser mayor que cero. */
  positive?: boolean;
  /** Admite negativos (por defecto no). */
  allowNegative?: boolean;
  /** Cantidad máxima de cifras enteras (sin ceros a la izquierda): lo que entra en la columna. */
  maxIntegerDigits?: number;
  /**
   * Campo que no es dinero (superficie, consumo, índice, porcentaje): un texto con UN solo separador del idioma seguido de
   * exactamente tres cifras y sin parte decimal («25.123» en español, «25,123» en inglés) es ambiguo y se rechaza.
   */
  strictGroup?: boolean;
}

/** Importe máximo que entra en una columna `Decimal(15, 2)`: 13 enteros y 2 decimales. */
export const MAX_MONEY_INTEGER_DIGITS = 13;
export const MAX_MONEY_AMOUNT = 9999999999999.99;

const SEPARATORS: Record<NumberLocale, { decimal: string; group: string }> = {
  es: { decimal: ',', group: '.' },
  en: { decimal: '.', group: ',' },
};

const escape = (c: string) => `\\${c}`;

/** Lee lo que escribió la persona según el idioma de la interfaz. */
export function readUserNumber(
  raw: string | null | undefined,
  locale: NumberLocale,
  options: NumberReadOptions = {},
): NumberReadResult {
  const text = (raw ?? '').trim();
  if (!text) return { ok: 'empty' };
  const { decimal, group } = SEPARATORS[locale];
  const maxDecimals = options.maxDecimals ?? 6;

  const sign = text.startsWith('-') ? '-' : '';
  const body = sign ? text.slice(1) : text;
  const g = escape(group);
  const d = escape(decimal);
  if (options.strictGroup && new RegExp(`^\\d{1,3}${g}\\d{3}$`).test(body)) return { ok: false, reason: 'ambiguousGroup' };
  const grouped = new RegExp(`^[1-9]\\d{0,2}(${g}\\d{3})+(${d}\\d+)?$`);
  const plain = new RegExp(`^\\d+(${d}\\d+)?$`);

  let canonical: string;
  if (grouped.test(body) || plain.test(body)) {
    canonical = body.split(group).join('').replace(decimal, '.');
  } else if (/^\d+([.,]\d+)+$/.test(body)) {
    // Tiene separadores, pero no como los lee este idioma: «65.5» en español, «65,5» en inglés,
    // «1,500.25» en español, «1.500,25» en inglés o miles mal formados.
    return { ok: false, reason: 'decimalSeparator' };
  } else {
    return { ok: false, reason: 'invalid' };
  }

  const [intPart, fraction = ''] = canonical.split('.');
  if (fraction.length > maxDecimals) return { ok: false, reason: 'tooManyDecimals' };
  if (options.integer && fraction.length > 0) return { ok: false, reason: 'integer' };

  const isZero = /^0*$/.test(intPart) && /^0*$/.test(fraction);
  if (sign && !options.allowNegative && !isZero) return { ok: false, reason: 'negative' };
  if (options.positive && isZero) return { ok: false, reason: 'positive' };

  const normalizedInt = intPart.replace(/^0+(?=\d)/, '');
  if (options.maxIntegerDigits !== undefined && normalizedInt.length > options.maxIntegerDigits) {
    return { ok: false, reason: 'tooLarge' };
  }
  const value = `${isZero ? '' : sign}${normalizedInt}${fraction ? `.${fraction}` : ''}`;
  return { ok: true, value };
}

/** Latitud o longitud: el punto es siempre el decimal (en los dos idiomas) y se admiten los decimales que traiga el dato. */
export function readCoordinate(
  raw: string | null | undefined,
  limit: 90 | 180,
): NumberReadResult {
  const text = (raw ?? '').trim();
  if (!text) return { ok: 'empty' };
  if (/^-?\d+,\d+$/.test(text)) return { ok: false, reason: 'decimalSeparator' };
  if (!/^-?\d+(\.\d+)?$/.test(text)) return { ok: false, reason: 'invalid' };
  if (Math.abs(Number(text)) > limit) return { ok: false, reason: 'invalid' };
  return { ok: true, value: text };
}

/**
 * Un valor guardado (`65.5`, `90000.00`) como se escribe en un campo editable del idioma: sin ceros
 * de más ni separador de miles, con el decimal del idioma. Un texto que no es un número queda igual.
 */
export function formatEditableNumber(stored: string | number | null | undefined, locale: NumberLocale): string {
  if (stored === null || stored === undefined || stored === '') return '';
  const text = String(stored).trim();
  if (!/^-?\d+(\.\d+)?$/.test(text)) return text;
  const trimmed = text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text;
  return locale === 'es' ? trimmed.replace('.', ',') : trimmed;
}
