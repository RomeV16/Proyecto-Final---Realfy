/**
 * Qué direcciones admite un enlace de un PDF (`/URI` de una anotación de enlace o de un marcador). Lo comparten la
 * revisión de la estructura y la opinión de pdf.js para que las dos decidan igual.
 *
 * - `http:` y `https:`: siempre que el propósito admita enlaces web.
 * - `mailto:`: solo si el propósito lo pide (las boletas, cuyos pies traen la casilla de atención al cliente) y solo
 *   en un enlace, nunca al abrir ni con un evento (eso lo decide quien llama). El lector pide confirmación y, en la
 *   forma estándar, no adjunta archivos; igual se admiten únicamente los parámetros `subject`, `body`, `cc` y
 *   `bcc` (algunos clientes de correo aceptaron `attach` o `attachment`) y ningún salto de línea ni carácter de control.
 * - Cualquier otro esquema (`file:`, `javascript:`, relativos) se rechaza.
 */
const WEB = /^\s*https?:\/\//i;
const MAILTO = /^\s*mailto:/i;
const MAILTO_PARAMS = new Set(['subject', 'body', 'cc', 'bcc']);
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const ENCODED_CONTROL = /%(?:0[0-9a-f]|1[0-9a-f]|7f)/i;

function isWebLink(uri: string): boolean {
  return WEB.test(uri);
}

const MAIL_ADDRESS = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$/;

/** Cero o más direcciones simples separadas por coma (con `%` escrito): nada de comillas, espacios ni `;`. */
function isSafeMailAddressList(list: string): boolean {
  if (list === '') return true;
  return list.split(',').every((address) => MAIL_ADDRESS.test(address));
}

/** `mailto:` con a lo sumo los parámetros permitidos, sin saltos de línea ni controles (ni escritos ni codificados). */
export function isSafeMailto(uri: string): boolean {
  if (!MAILTO.test(uri) || CONTROL.test(uri) || ENCODED_CONTROL.test(uri)) return false;
  const rest = uri.replace(MAILTO, '');
  const at = rest.indexOf('?');
  if (!isSafeMailAddressList(at < 0 ? rest : rest.slice(0, at))) return false;
  if (at < 0) return true;
  const query = rest.slice(at + 1);
  if (query.includes(';')) return false;
  if (query === '') return true;
  return query.split('&').every((pair) => {
    const name = pair.split('=')[0];
    try {
      return MAILTO_PARAMS.has(decodeURIComponent(name).toLowerCase());
    } catch {
      return false;
    }
  });
}

/** Si un enlace con esta dirección se admite con las reglas del propósito. */
export function isAllowedLink(uri: string, rules: { allowWebLinks: boolean; allowMailto?: boolean }): boolean {
  if (isWebLink(uri)) return rules.allowWebLinks;
  return rules.allowMailto === true && isSafeMailto(uri);
}
