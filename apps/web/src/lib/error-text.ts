import { formatDate, formatMoneyFixed, formatNumber, formatPercent } from './format';

/**
 * Traducción de un error de la API por su código, con los datos que el servidor manda aparte.
 *
 * La API responde `{ error: CODE, message, params?, detail? }`:
 *  - `params`: los datos variables del mensaje (un mes, un importe, una lista) en campos estructurados. La traducción
 *    del código los interpola (`{period}`, `{count}`); según el sufijo del nombre (sin distinguir mayúsculas) se les da el formato del idioma:
 *    `…money` (con `currency`, pesos si falta), `…date`, `…period` (`AAAA-MM`), `…pct` y `…number`; `count` (para los plurales) y los demás van tal cual. Una lista
 *    de meses (`AAAA-MM`) se escribe con los nombres de los meses.
 *    Un valor que es una lista se une con comas.
 *  - `detail`: texto libre de un tercero (el motivo que informa ARCA, la fuente del índice). Va tal cual, debajo del
 *    texto traducido.
 */
export interface ErrorsTranslator {
  (key: string, values?: Record<string, string | number>): string;
  has(key: string): boolean;
  raw(key: string): unknown;
}

type Params = Record<string, unknown>;

const asText = (value: unknown): string => (typeof value === 'string' ? value : String(value ?? ''));

const MONTH = /^\d{4}-\d{2}$/;
const monthName = (text: string, locale: string): string =>
  MONTH.test(text) ? formatDate(`${text}-01`, { month: 'long', year: 'numeric' }, locale) : text;

function formatParam(name: string, value: unknown, params: Params, locale: string): string | number {
  if (Array.isArray(value)) return value.map((item) => monthName(asText(item), locale)).join(', ');
  if (/money$/i.test(name)) return formatMoneyFixed(asText(value), asText(params.currency) || 'ARS', locale);
  if (/date$/i.test(name)) return formatDate(asText(value), 'numeric', locale);
  if (/period$/i.test(name)) return monthName(asText(value), locale);
  if (/pct$/i.test(name)) return formatPercent(asText(value), { locale });
  if (/number$/i.test(name)) return formatNumber(asText(value), { locale });
  return typeof value === 'number' ? value : asText(value);
}

/** Los datos del error con el formato del idioma. */
export function formatErrorParams(params: Params, locale: string): Record<string, string | number> {
  return Object.fromEntries(Object.entries(params).map(([name, value]) => [name, formatParam(name, value, params, locale)]));
}

/** Los datos que pide una traducción: `{name}` y `{name, select, …}` (no las opciones de un select). */
function requiredParams(template: string): string[] {
  const names = new Set<string>();
  for (const m of template.matchAll(/\{(\w+)(?:\}|\s*,)/g)) names.add(m[1]);
  return [...names];
}

/**
 * El texto traducido del código, o `null` si no hay traducción o la respuesta no trae los datos que la traducción
 * necesita (una API más vieja): en ese caso quien llama usa el mensaje del servidor.
 */
export function translateApiError(
  t: ErrorsTranslator,
  locale: string,
  code: string | undefined,
  body: Record<string, unknown> | undefined,
): string | null {
  if (!code) return null;
  const key = `codes.${code}`;
  if (!t.has(key)) return null;
  const rawParams = body?.params;
  const params = rawParams && typeof rawParams === 'object' && !Array.isArray(rawParams) ? (rawParams as Params) : {};
  const values = formatErrorParams(params, locale);
  const template = typeof t.raw(key) === 'string' ? (t.raw(key) as string) : '';
  if (requiredParams(template).some((name) => !(name in values))) {
    // La respuesta no trae los datos (otro lugar de la API lanza el mismo código sin ellos): el texto sin datos, si hay.
    const plain = `codesFallback.${code}`;
    return t.has(plain) ? t(plain) : null;
  }
  const text = t(key, values);
  const detail = typeof body?.detail === 'string' ? body.detail.trim() : '';
  return detail ? `${text}\n${detail}` : text;
}
