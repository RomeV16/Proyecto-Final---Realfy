import { API_BASE_URL } from './api-client';
import { ApiRequestError, createApiClient, type BlobResult } from './create-api-client';

let portalAccessTokenMem: string | null = null;

/** Cookie indicadora de que hay una sesión del portal: el middleware solo mira que exista. */
const PORTAL_SESSION_COOKIE = 'portalSession';

/** Vida de la marca de sesión del portal: la de la renovación (7 días). */
const PORTAL_SESSION_MARK_SECONDS = 7 * 24 * 60 * 60;

// Token management — stored in memory + localStorage for persistence
export function getPortalAccessToken(): string | null {
  // Lo guardado manda sobre la memoria: otra pestaña pudo renovar la sesión y el token de ésta quedó viejo.
  if (typeof window !== 'undefined') {
    portalAccessTokenMem = localStorage.getItem('portalAccessToken');
  }
  return portalAccessTokenMem;
}

function getPortalRefreshToken(): string | null {
  if (typeof window !== 'undefined') {
    return localStorage.getItem('portalRefreshToken');
  }
  return null;
}

export function setPortalTokens(access: string, refresh: string) {
  portalAccessTokenMem = access;
  if (typeof window !== 'undefined') {
    localStorage.setItem('portalAccessToken', access);
    localStorage.setItem('portalRefreshToken', refresh);
    // Marca de sesión para el middleware: un indicador sin valor (nunca el token) que dura lo que la renovación
    // (7 días), para que una pantalla inactiva no se redirija al ingreso mientras el cliente todavía puede renovar.
    document.cookie = `${PORTAL_SESSION_COOKIE}=1; path=/; max-age=${PORTAL_SESSION_MARK_SECONDS}; SameSite=Lax`;
    // La versión anterior guardaba una copia del token en esta cookie: se borra.
    document.cookie = 'portalAccessToken=; path=/; max-age=0';
  }
}

export function clearPortalTokens() {
  portalAccessTokenMem = null;
  if (typeof window !== 'undefined') {
    localStorage.removeItem('portalAccessToken');
    localStorage.removeItem('portalRefreshToken');
    localStorage.removeItem('portalPerson');
    document.cookie = `${PORTAL_SESSION_COOKIE}=; path=/; max-age=0`;
    document.cookie = 'portalAccessToken=; path=/; max-age=0';
  }
}

/** Par de tokens que devuelve `POST /portal/auth/refresh`. */
interface PortalTokenPair {
  accessToken: string;
  refreshToken: string;
}

/** El portal usa el mismo error normalizado que el personal. */
export { ApiRequestError as PortalApiRequestError };

export interface PortalApiError {
  error: string;
  message: string;
  statusCode: number;
}

// Renovación con el refresh token guardado; los intentos concurrentes se unifican en el cliente base.
async function refreshPortalSession(): Promise<boolean> {
  const refreshToken = getPortalRefreshToken();
  if (!refreshToken) return false;
  try {
    const res = await fetch(`${API_BASE_URL}/portal/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    if (!res.ok) return false;
    // POST /portal/auth/refresh devuelve el par sin envoltorio (a diferencia del ingreso, que lo trae en `tokens`).
    const data: Partial<PortalTokenPair> = await res.json();
    if (typeof data.accessToken !== 'string' || typeof data.refreshToken !== 'string') return false;
    setPortalTokens(data.accessToken, data.refreshToken);
    return true;
  } catch {
    return false;
  }
}

const portalClient = createApiClient({
  baseUrl: API_BASE_URL,
  getToken: getPortalAccessToken,
  loginPath: '/portal/auth/login',
  refresh: refreshPortalSession,
  onUnauthorized: clearPortalTokens,
});

export function portalApiClient<T = unknown>(path: string, options: RequestInit = {}): Promise<T> {
  return portalClient.request<T>(path, options);
}

/** Descarga binaria autenticada con el token del portal. */
export function portalApiBlob(path: string, options: RequestInit = {}): Promise<BlobResult> {
  return portalClient.blob(path, options);
}
