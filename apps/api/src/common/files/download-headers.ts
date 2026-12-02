import { sanitizeDisplayFileName } from '../media/file-signature';
import type { FileDataClass } from './file-purposes';
import { XLSX_MIME } from './sniff';

/**
 * Cabeceras y nombres de lo que sirve `GET /files/:id` (plan de documentos, §4.2; ADR-0024).
 */

/** Si un PDF o una imagen se abren en una pestaña, no corren guiones ni cargan nada de afuera. */
export const FILE_RESPONSE_CSP = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox";

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  [XLSX_MIME]: 'xlsx',
};

/**
 * Nombre para la descarga: el original saneado (sin ruta, sin caracteres invisibles ni de dirección), con la
 * extensión del tipo detectado en lugar de la que traía. Sin nombre, `archivo.<ext>`.
 */
export function downloadName(original: string | null | undefined, mimeType: string): string {
  const extension = EXTENSIONS[mimeType] ?? 'bin';
  if (!original) return `archivo.${extension}`;
  const base = sanitizeDisplayFileName(original).replace(/\.[A-Za-z0-9]{1,5}$/, '');
  return `${base || 'archivo'}.${extension}`;
}

/** RFC 5987: además de lo que codifica `encodeURIComponent`, los caracteres que no admite `attr-char`. */
const encodeExtValue = (value: string): string =>
  encodeURIComponent(value).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** `Content-Disposition` con un nombre ASCII de respaldo y el nombre completo en `filename*` (RFC 6266). */
export function contentDisposition(type: 'attachment' | 'inline', name: string): string {
  const safe = wellFormed(name);
  const fallback = safe.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `${type}; filename="${fallback}"; filename*=UTF-8''${encodeExtValue(safe)}`;
}

/** Un sustituto UTF-16 suelto pasa a U+FFFD: `encodeURIComponent` lanza con uno. */
function wellFormed(value: string): string {
  return value.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');
}

/**
 * `no-store` para la clase A y para todo lo que no es una imagen; las imágenes de clase B se pueden guardar en la
 * caché privada del navegador una hora (el contenido de un archivo nunca cambia: un cambio es un archivo nuevo).
 */
export function cacheControlFor(dataClass: FileDataClass, mimeType: string): string {
  return dataClass === 'Interno' && mimeType.startsWith('image/') ? 'private, max-age=3600, immutable' : 'no-store';
}

/** Orígenes de la web (los mismos que admite CORS en `main.ts`): `CORS_ORIGINS` o `http://localhost:3000`. */
export function allowedWebOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  return env.CORS_ORIGINS ? env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean) : ['http://localhost:3000'];
}

/**
 * Si un pedido de archivo puede venir de donde viene (B8 de la revisión del PR #284). `Cross-Origin-Resource-Policy:
 * same-site` deja que la web (otro subdominio del mismo sitio) muestre las imágenes, pero también los micrositios
 * (`*.sitios.realfy.app`), que a estos efectos son de terceros. Se rechaza:
 * - un pedido que el navegador marca `Sec-Fetch-Site: cross-site`;
 * - un pedido con `Referer` de una página que no es la web (un micrositio, por ejemplo) o que no se puede leer.
 * Sin `Referer` se acepta (abrir el enlace a mano, un navegador que no lo manda): una página que lo suprime a
 * propósito no queda bloqueada por esto, y eso queda dicho en el ADR-0024.
 */
export function requestOriginAllowed(fetchSite: string | null | undefined, referer: string | null | undefined, allowed: readonly string[]): boolean {
  if (fetchSite === 'cross-site') return false;
  if (!referer) return true;
  try {
    return allowed.includes(new URL(referer).origin);
  } catch {
    return false;
  }
}

export interface VolumeLimits {
  /** Más archivos distintos de clase A que esto en una hora avisa a los Admin. */
  hourlyAlert: number;
  /** Más archivos distintos de clase A que esto en 24 horas responde 429. */
  dailyLimit: number;
}

const positiveInt = (value: string | undefined, fallback: number): number =>
  value !== undefined && /^[1-9]\d{0,6}$/.test(value) ? Number(value) : fallback;

/** `FILES_A_HOURLY_ALERT` (30) y `FILES_A_DAILY_LIMIT` (150); un valor inválido usa el de por defecto. */
export function volumeLimits(env: NodeJS.ProcessEnv = process.env): VolumeLimits {
  return {
    hourlyAlert: positiveInt(env.FILES_A_HOURLY_ALERT, 30),
    dailyLimit: positiveInt(env.FILES_A_DAILY_LIMIT, 150),
  };
}
