import { formatDate, formatMoneyFixed, formatNumber, formatPercent } from './format';

/**
 * Traducción de un error de la API por su código, con los datos que el servidor manda aparte.
 *
 * La API responde `{ error: CODE, message, params?, detail? }`:
 *  - `params`: los datos variables del mensaje (un mes, un importe, una lista) en campos estructurados. La traducción
 *    del código los interpola (`{period}`, `{count}`); según el sufijo del nombre (sin distinguir mayúsculas) se les da el formato del idioma:
 *    `…money` (con `currency`, pesos si falta), `…date`, `…period` (`AAAA-MM`), `…pct` y `…number`; `count` (para los plurales) y los demás van tal cual. Una lista
 *    de meses (`AAAA-MM`) se escribe con los nombres de los meses.
 *    Un valor que es una lista se une con comas. Los datos `status`, `state`, `role`, `type`, `kind`, `from`, `to`, `condition` y
 *    `operationType` llevan el valor de un enum y se muestran con su nombre en el idioma (`errors.enumValues`).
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

/** Datos que viajan con el valor de un enum (un estado, un rol, un tipo): se muestran con su nombre en el idioma de la pantalla (`errors.enumValues`). */
const ENUM_PARAM = /^(status|state|role|type|kind|from|to|condition|operationType)$/;

function formatParam(name: string, value: unknown, params: Params, locale: string, t?: ErrorsTranslator): string | number {
  if (t && typeof value === 'string' && ENUM_PARAM.test(name) && t.has(`enumValues.${value}`)) return t(`enumValues.${value}`);
  if (Array.isArray(value)) return value.map((item) => monthName(asText(item), locale)).join(', ');
  if (/money$/i.test(name)) return formatMoneyFixed(asText(value), asText(params.currency) || 'ARS', locale);
  if (/date$/i.test(name)) return formatDate(asText(value), 'numeric', locale);
  if (/period$/i.test(name)) return monthName(asText(value), locale);
  if (/pct$/i.test(name)) return formatPercent(asText(value), { locale });
  if (/number$/i.test(name)) return formatNumber(asText(value), { locale });
  return typeof value === 'number' ? value : asText(value);
}

/** Los datos del error con el formato del idioma. */
export function formatErrorParams(params: Params, locale: string, t?: ErrorsTranslator): Record<string, string | number> {
  return Object.fromEntries(Object.entries(params).map(([name, value]) => [name, formatParam(name, value, params, locale, t)]));
}

/** Cierre de la llave que abre en `from` (que apunta a un `{`), o -1. */
function closeOf(text: string, from: number): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Los datos que pide una traducción para este caso: `{name}`, el dato de un `select` o de un `plural` y, de un
 * `select`, solo lo que pide la opción que le toca según el valor (las demás no se usan).
 */
function requiredParams(template: string, values: Record<string, unknown> = {}): string[] {
  const names = new Set<string>();
  let i = 0;
  while (i < template.length) {
    if (template[i] !== '{') {
      i += 1;
      continue;
    }
    const end = closeOf(template, i);
    if (end < 0) break;
    const body = template.slice(i + 1, end);
    const head = /^(\w+)\s*,\s*(select|plural)\s*,/.exec(body);
    if (head) {
      names.add(head[1]);
      const arms: Record<string, string> = {};
      let k = head[0].length;
      while (k < body.length) {
        const arm = /^\s*([=\w]+)\s*\{/.exec(body.slice(k));
        if (!arm) break;
        const open = k + arm[0].length - 1;
        const close = closeOf(body, open);
        if (close < 0) break;
        arms[arm[1]] = body.slice(open + 1, close);
        k = close + 1;
      }
      const chosen = head[2] === 'select' ? (arms[String(values[head[1]])] ?? arms.other) : arms.other;
      if (chosen) for (const name of requiredParams(chosen, values)) names.add(name);
    } else if (/^\w+$/.test(body)) {
      names.add(body);
    }
    i = end + 1;
  }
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
  section: 'codes' | 'rowCodes' = 'codes',
): string | null {
  if (!code) return null;
  const key = `${section}.${code}`;
  if (!t.has(key)) return null;
  const rawParams = body?.params;
  const params = rawParams && typeof rawParams === 'object' && !Array.isArray(rawParams) ? (rawParams as Params) : {};
  const values = formatErrorParams(params, locale, t);
  const template = typeof t.raw(key) === 'string' ? (t.raw(key) as string) : '';
  if (requiredParams(template, values).some((name) => !(name in values))) {
    // La respuesta no trae los datos (otro lugar de la API lanza el mismo código sin ellos): el texto sin datos, si hay.
    const plain = `codesFallback.${code}`;
    return section === 'codes' && t.has(plain) ? t(plain) : null;
  }
  const text = t(key, values);
  const detail = typeof body?.detail === 'string' ? body.detail.trim() : '';
  return detail ? `${text}\n${detail}` : text;
}

/** El error de una fila de una importación por lote (`code`, `message`, `field` y `params` con la situación y sus datos). */
export interface RowError {
  code: string;
  message: string;
  params?: Record<string, unknown>;
}

/**
 * El texto traducido de un error de fila (`errors.rowCodes.<código>`), o `null` si el código no tiene traducción. Una
 * fila sin situación (un error de esquema, o una guardada antes de que se mandaran los datos) toma la opción general de
 * la traducción y muestra debajo el mensaje original, que no se pierde.
 */
export function translateRowError(t: ErrorsTranslator, locale: string, error: RowError): string | null {
  const key = `rowCodes.${error.code}`;
  if (!t.has(key)) return null;
  const kind = typeof error.params?.kind === 'string' ? error.params.kind : 'other';
  const template = typeof t.raw(key) === 'string' ? (t.raw(key) as string) : '';
  const asksKind = /\{kind\s*,/.test(template);
  const body = { params: { ...error.params, kind }, ...(asksKind && kind === 'other' && error.message ? { detail: error.message } : {}) };
  return translateApiError(t, locale, error.code, body, 'rowCodes');
}
