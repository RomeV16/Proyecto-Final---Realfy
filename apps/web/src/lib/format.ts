/**
 * Formatos de dinero, fechas y porcentajes: un solo lugar para toda la web.
 *
 * Fechas de solo día vs. instantes
 * --------------------------------
 * La API devuelve las fechas de solo día (vencimientos, inicio y fin de
 * contrato, períodos) como ISO a medianoche UTC: `2026-11-01T00:00:00.000Z`.
 * Mostrarlas en la zona horaria del navegador corre el día para quien está al
 * oeste de Greenwich (en Argentina saldría 31/10). Por eso `formatDate` lee el
 * día calendario en UTC. Los instantes reales (`createdAt`, `paidAt`) se
 * muestran con `formatLocalDate` / `formatDateTime`, en la zona del usuario.
 */

const DEFAULT_LOCALE = 'es-AR';

/** Locale de Intl para cada locale de la aplicación. */
const INTL_LOCALES: Record<string, string> = { es: 'es-AR', en: 'en-US' };

/** Idioma de la pantalla (`<html lang>`): lo que rige cuando quien formatea no recibe el locale. Solo en el navegador. */
function documentLocale(): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const lang = document.documentElement.lang;
  return lang in INTL_LOCALES ? lang : undefined;
}

/**
 * Traduce el locale de next-intl (`es`, `en`) al de Intl; acepta uno de Intl tal cual. Sin locale usa el idioma de la
 * pantalla, para que ningún formato quede en español cuando la interfaz está en inglés.
 */
export function intlLocale(locale?: string): string {
  const resolved = locale || documentLocale();
  if (!resolved) return DEFAULT_LOCALE;
  return INTL_LOCALES[resolved] ?? resolved;
}

/**
 * Las fechas en inglés van con el día antes del mes y el mes con letras (`30 Nov 2026`): nunca `11/30/2026` ni
 * `30/11/2026`, que se leen distinto según el país. Los números y las monedas siguen en en-US.
 */
function dateLocale(locale?: string): string {
  const resolved = intlLocale(locale);
  return resolved === 'en-US' ? 'en-GB' : resolved;
}

/** Da formato a una fecha con el locale de fechas; el inglés británico escribe `Sept` y la interfaz usa siempre `Sep`. */
function formatDateParts(date: Date, options: Intl.DateTimeFormatOptions, locale?: string): string {
  const text = new Intl.DateTimeFormat(dateLocale(locale), options).format(date);
  return isEnglishDates(locale) ? text.replace(/\bSept\b/, 'Sep') : text;
}

function isEnglishDates(locale?: string): boolean {
  return dateLocale(locale).startsWith('en');
}

const EMPTY = '—';

/* ──────────── Dinero ──────────── */

export interface MoneyOptions {
  /** `auto`: de 0 a 2 decimales. Un número fija esa cantidad de decimales. */
  decimals?: 'auto' | number;
  /** Texto cuando el valor es null o undefined. Sin él, se muestra como 0. */
  placeholder?: string;
  locale?: string;
}

/** Símbolo con que se escribe una moneda en pesos argentinos y compañía (`$`, `US$`): el mismo en los dos idiomas. */
export function currencySymbol(currency: string): string {
  const part = new Intl.NumberFormat(DEFAULT_LOCALE, { style: 'currency', currency })
    .formatToParts(0)
    .find((p) => p.type === 'currency');
  return part?.value ?? currency;
}

export function formatMoney(
  value: number | string | null | undefined,
  currency: string | null | undefined = 'ARS',
  options: MoneyOptions = {},
): string {
  const { decimals = 'auto', placeholder, locale } = options;
  if (value == null && placeholder !== undefined) return placeholder;
  const raw = typeof value === 'string' ? Number(value) : (value ?? 0);
  const amount = Number.isFinite(raw) ? raw : 0;
  const min = decimals === 'auto' ? 0 : decimals;
  const max = decimals === 'auto' ? 2 : decimals;
  const code = currency || 'ARS';
  const resolved = intlLocale(locale);
  const format = new Intl.NumberFormat(resolved, {
    style: 'currency',
    currency: code,
    minimumFractionDigits: min,
    maximumFractionDigits: max,
  });
  if (resolved !== 'en-US') return format.format(amount);
  // En inglés cambian los separadores (1,234.50), no la moneda: sigue el símbolo de la interfaz en español (`$`, `US$`).
  const symbol = currencySymbol(code);
  return format
    .formatToParts(amount)
    .map((part) => (part.type === 'currency' ? symbol : part.type === 'literal' && !part.value.trim() ? '' : part.value))
    .join('');
}

/** Importe con centavos fijos y guion si falta: listas y detalles de comprobantes, liquidaciones y contratos. */
export function formatMoneyFixed(
  value: number | string | null | undefined,
  currency: string | null | undefined = 'ARS',
  locale?: string,
): string {
  return formatMoney(value, currency, { decimals: 2, placeholder: EMPTY, locale });
}

/** Importe redondeado al peso: tableros y resúmenes. */
export function formatMoneyRounded(
  value: number | string | null | undefined,
  currency: string | null | undefined = 'ARS',
  locale?: string,
): string {
  return formatMoney(value, currency, { decimals: 0, locale });
}

/** `$1,5M`, `$250K`: ejes y etiquetas chicas de los gráficos. Con otra moneda lleva su símbolo (`US$`). */
export function formatMoneyCompact(value: number, locale?: string, currency: string = 'ARS'): string {
  const decimalSeparator = intlLocale(locale) === 'en-US' ? '.' : ',';
  const sign = value < 0 ? '-' : '';
  const symbol = currency === 'ARS' ? '$' : currency === 'USD' ? 'US$' : `${currency} `;
  const abs = Math.abs(value);
  // Desde 999.500 el redondeo a miles daría "$1000K": pasa a millones.
  if (Math.round(abs / 1000) >= 1000) {
    return `${sign}${symbol}${(abs / 1_000_000).toFixed(1).replace('.', decimalSeparator)}M`;
  }
  if (abs >= 1_000) return `${sign}${symbol}${Math.round(abs / 1000)}K`;
  return `${sign}${symbol}${abs}`;
}

/** Número sin símbolo, con miles y decimales del locale. */
export function formatNumber(
  value: number | string | null | undefined,
  options: { decimals?: number; minDecimals?: number; maxDecimals?: number; locale?: string } = {},
): string {
  const raw = typeof value === 'string' ? Number(value) : value;
  if (raw == null || !Number.isFinite(raw)) return EMPTY;
  return new Intl.NumberFormat(intlLocale(options.locale), {
    minimumFractionDigits: options.minDecimals ?? options.decimals,
    maximumFractionDigits: options.maxDecimals ?? options.decimals ?? 3,
  }).format(raw);
}

/** `7 %`, `7,5 %`. */
export function formatPercent(
  value: number | string | null | undefined,
  options: { decimals?: number; locale?: string } = {},
): string {
  const raw = typeof value === 'string' ? Number(value) : value;
  if (raw == null || !Number.isFinite(raw)) return EMPTY;
  const formatted = new Intl.NumberFormat(intlLocale(options.locale), {
    maximumFractionDigits: options.decimals ?? 1,
  }).format(raw);
  return `${formatted} %`;
}

/* ──────────── Fechas ──────────── */

export type DateStyle =
  | 'numeric'
  | 'medium'
  | 'mediumPadded'
  | 'long'
  | 'monthYear'
  | 'dayMonth'
  | Intl.DateTimeFormatOptions;

const DATE_STYLES: Record<Exclude<DateStyle, Intl.DateTimeFormatOptions>, Intl.DateTimeFormatOptions> = {
  /** 01/11/2026 */
  numeric: { day: '2-digit', month: '2-digit', year: 'numeric' },
  /** 1 nov 2026 */
  medium: { year: 'numeric', month: 'short', day: 'numeric' },
  /** 01 nov 2026 */
  mediumPadded: { day: '2-digit', month: 'short', year: 'numeric' },
  /** 1 de noviembre de 2026 */
  long: { year: 'numeric', month: 'long', day: 'numeric' },
  /** nov 2026 */
  monthYear: { year: 'numeric', month: 'short' },
  /** 1 nov */
  dayMonth: { day: 'numeric', month: 'short' },
};

function dateOptions(style: DateStyle, locale?: string): Intl.DateTimeFormatOptions {
  const options = typeof style === 'string' ? DATE_STYLES[style] : style;
  if (!isEnglishDates(locale)) return options;
  // En inglés un mes numérico junto al día es ambiguo: se escribe con letras.
  if (options.day !== undefined && (options.month === 'numeric' || options.month === '2-digit')) {
    return { ...options, month: 'short' };
  }
  return options;
}

/**
 * Colapsa un valor de la API a su día calendario UTC (milisegundos a las 00:00Z).
 * Devuelve null si falta o no se puede leer.
 */
export function toUtcDay(value?: string | Date | null): number | null {
  if (!value) return null;
  if (typeof value === 'string') {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    if (match) return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime())
    ? null
    : Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate());
}

/** Fecha de solo día (vencimiento, inicio de contrato, período): el día que dice la API, en cualquier zona horaria. */
export function formatDate(
  value?: string | Date | null,
  style: DateStyle = 'numeric',
  locale?: string,
): string {
  const day = toUtcDay(value);
  if (day === null) return EMPTY;
  return formatDateParts(new Date(day), { timeZone: 'UTC', ...dateOptions(style, locale) }, locale);
}

function toInstant(value?: string | Date | null): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Un instante (`createdAt`, `paidAt`) mostrado como fecha, en la zona horaria del usuario. */
export function formatLocalDate(
  value?: string | Date | null,
  style: DateStyle = 'medium',
  locale?: string,
): string {
  const date = toInstant(value);
  if (!date) return EMPTY;
  return formatDateParts(date, dateOptions(style, locale), locale);
}

/** Un instante con fecha y hora, en la zona horaria del usuario. */
export function formatDateTime(
  value?: string | Date | null,
  style: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  },
  locale?: string,
): string {
  const date = toInstant(value);
  if (!date) return EMPTY;
  return formatDateParts(date, dateOptions(style, locale), locale);
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Período de facturación: `formatPeriod(2026, 8)` o `formatPeriod('2026-08-01T00:00:00Z')`
 * dan "Agosto 2026".
 */
export function formatPeriod(
  yearOrDate?: number | string | Date | null,
  month?: number,
  locale?: string,
): string {
  if (typeof yearOrDate === 'number') {
    if (month == null) return EMPTY;
    return capitalize(
      formatDateParts(new Date(Date.UTC(yearOrDate, month - 1, 1)), { timeZone: 'UTC', month: 'long', year: 'numeric' }, locale),
    );
  }
  const label = formatDate(yearOrDate, { month: 'long', year: 'numeric' }, locale);
  return label === EMPTY ? label : capitalize(label);
}

/** "10 ago" */
export function formatDayMonth(value?: string | Date | null, locale?: string): string {
  return formatDate(value, 'dayMonth', locale);
}

/** "ago": la chapa del mes en una fila de factura. */
export function formatMonthShort(value?: string | Date | null, locale?: string): string {
  return formatDate(value, { month: 'short' }, locale).replace('.', '');
}

/** "26": el año bajo la chapa del mes. */
export function formatYearShort(value?: string | Date | null, locale?: string): string {
  return formatDate(value, { year: '2-digit' }, locale);
}

/** Número de comprobante con punto de venta: `0001-00000042`. */
export function formatCompNumber(pdv: number, num: number): string {
  return `${String(pdv).padStart(4, '0')}-${String(num).padStart(8, '0')}`;
}

/* ──────────── Duraciones y tiempo relativo ──────────── */

const HOURS_PER_DAY = 24;
const DAYS_PER_MONTH = 30;
const DAYS_PER_YEAR = 365;

function unit(value: number, name: 'hour' | 'day' | 'month' | 'year', locale?: string): string {
  return new Intl.NumberFormat(intlLocale(locale), {
    style: 'unit',
    unit: name,
    unitDisplay: name === 'hour' ? 'short' : 'long',
    maximumFractionDigits: 0,
  }).format(value);
}

/**
 * Una cantidad de horas dicha como la diría una persona: `5` → "5 h",
 * `60` → "2 días", `2520` → "3 meses", `20000` → "2 años". Hasta dos días se
 * cuenta en horas, hasta dos meses en días y hasta dos años en meses; siempre
 * redondea hacia abajo, para no decir "3 meses" antes de que se cumplan.
 */
export function formatDuration(hours: number | null | undefined, locale?: string): string {
  if (hours == null || !Number.isFinite(hours)) return EMPTY;
  const total = Math.abs(hours);
  if (total < 1) return intlLocale(locale) === 'en-US' ? 'under 1 hr' : 'menos de 1 h';
  if (total < 2 * HOURS_PER_DAY) return unit(Math.floor(total), 'hour', locale);
  const days = Math.floor(total / HOURS_PER_DAY);
  if (days < 2 * DAYS_PER_MONTH) return unit(days, 'day', locale);
  if (days < 2 * DAYS_PER_YEAR) return unit(Math.floor(days / DAYS_PER_MONTH), 'month', locale);
  return unit(Math.floor(days / DAYS_PER_YEAR), 'year', locale);
}

/** Lo mismo que `formatDuration`, a partir de días: `105` → "3 meses". */
export function formatDurationDays(days: number | null | undefined, locale?: string): string {
  if (days == null || !Number.isFinite(days)) return EMPTY;
  return formatDuration(days * HOURS_PER_DAY, locale);
}

/**
 * Cuánto hace (o cuánto falta) desde un instante: "hace 3 meses", "ayer",
 * "hace 5 minutos", "dentro de 2 días". `now` se puede fijar en las pruebas.
 */
export function formatRelativeTime(
  value?: string | Date | null,
  options: { now?: Date; locale?: string } = {},
): string {
  const date = toInstant(value);
  if (!date) return EMPTY;
  const rtf = new Intl.RelativeTimeFormat(intlLocale(options.locale), { numeric: 'auto' });
  const seconds = (date.getTime() - (options.now ?? new Date()).getTime()) / 1000;
  const abs = Math.abs(seconds);
  const sign = seconds < 0 ? -1 : 1;
  const amount = (size: number) => sign * Math.floor(abs / size);
  if (abs < 60) return rtf.format(0, 'second');
  if (abs < 3600) return rtf.format(amount(60), 'minute');
  if (abs < 86_400) return rtf.format(amount(3600), 'hour');
  if (abs < DAYS_PER_MONTH * 86_400) return rtf.format(amount(86_400), 'day');
  if (abs < DAYS_PER_YEAR * 86_400) return rtf.format(amount(DAYS_PER_MONTH * 86_400), 'month');
  return rtf.format(amount(DAYS_PER_YEAR * 86_400), 'year');
}
