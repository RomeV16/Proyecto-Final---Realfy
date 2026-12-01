/**
 * Política de seguridad de contenido de la web. Hoy se envía solo en modo de reporte
 * (`Content-Security-Policy-Report-Only`); pasar a `Content-Security-Policy` es cambiar `CSP_MODE`.
 */

export const CSP_NONCE_HEADER = 'x-nonce';
export const CSP_REPORT_PATH = '/csp-report';

export type CspMode = 'report-only' | 'enforce' | 'off';

export interface CspEnv {
  NODE_ENV?: string;
  CSP_MODE?: string;
  NEXT_PUBLIC_API_URL?: string;
  PUBLIC_MEDIA_BASE_URL?: string;
  CSP_EXTRA_IMG_SRC?: string;
  CSP_EXTRA_CONNECT_SRC?: string;
}

/** Solo el origen (`https://host:puerto`) de una dirección; vacío si es relativa o no es válida. */
export function originOf(value: string | undefined): string {
  if (!value) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : '';
  } catch {
    return '';
  }
}

function origins(list: string | undefined): string[] {
  return (list ?? '').split(',').map((item) => originOf(item.trim())).filter(Boolean);
}

export function cspMode(env: CspEnv): CspMode {
  const mode = (env.CSP_MODE ?? '').trim().toLowerCase();
  if (mode === 'enforce' || mode === 'off') return mode;
  return 'report-only';
}

export function generateNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

/** Arma el valor del encabezado para un nonce dado. */
export function buildCsp(nonce: string, env: CspEnv): string {
  const dev = env.NODE_ENV === 'development';
  const api = originOf(env.NEXT_PUBLIC_API_URL);
  const media = originOf(env.PUBLIC_MEDIA_BASE_URL);
  const unique = (items: string[]) => [...new Set(items.filter(Boolean))];

  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(dev ? ["'unsafe-eval'"] : [])],
    // Next y las animaciones escriben estilos en línea; las tipografías vienen de Google Fonts.
    'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
    'font-src': ["'self'", 'data:', 'https://fonts.gstatic.com'],
    'img-src': unique(["'self'", 'data:', 'blob:', media, ...origins(env.CSP_EXTRA_IMG_SRC)]),
    'connect-src': unique(["'self'", api, media, ...origins(env.CSP_EXTRA_CONNECT_SRC), ...(dev ? ['ws:'] : [])]),
    'frame-src': ["'self'", 'blob:', media].filter(Boolean),
    'frame-ancestors': ["'none'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'report-uri': [CSP_REPORT_PATH],
  };
  return Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(' ')}`)
    .join('; ');
}

/** Nombre del encabezado según el modo; `null` con la política apagada. */
export function cspHeaderName(mode: CspMode): string | null {
  if (mode === 'off') return null;
  return mode === 'enforce' ? 'Content-Security-Policy' : 'Content-Security-Policy-Report-Only';
}
