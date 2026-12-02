import { API_BASE_URL } from './api-client';
import { ApiRequestError, createApiClient, type BlobResult } from './create-api-client';

/**
 * La sesión del portal vive en cookies `HttpOnly` que pone la API (`portal_access_token` y `portal_refresh_token`): la web
 * no lee ni guarda ningún token. Lo único que guarda es la persona, para pintar la interfaz.
 */
const PORTAL_PERSON_KEY = 'portalPerson';

/** Lo que dejaba la versión anterior, que guardaba los tokens en el navegador: se borra y se migra una vez. Se retira el 2027-03-01. */
const LEGACY_REFRESH_KEY = 'portalRefreshToken';
const LEGACY_KEYS = ['portalAccessToken', LEGACY_REFRESH_KEY];
const LEGACY_COOKIES = ['portalSession', 'portalAccessToken'];

function readStorage(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Guarda la persona de la sesión (solo datos para mostrar, nunca un token). */
export function setPortalPerson(person: unknown): void {
  if (typeof window === 'undefined') return;
  // Quien ingresa ya tiene sus cookies: lo que dejó la versión anterior no se usa más.
  purgeLegacySession();
  try {
    localStorage.setItem(PORTAL_PERSON_KEY, JSON.stringify(person));
  } catch {
    /* sin almacenamiento disponible */
  }
}

export function getPortalPerson<T>(): T | null {
  const stored = readStorage(PORTAL_PERSON_KEY);
  if (!stored) return null;
  try {
    return JSON.parse(stored) as T;
  } catch {
    return null;
  }
}

/** Borra lo que la versión anterior dejó en el navegador (tokens y la marca de sesión que leía el middleware). */
function purgeLegacySession(): void {
  if (typeof window === 'undefined') return;
  try {
    for (const key of LEGACY_KEYS) localStorage.removeItem(key);
  } catch {
    /* sin almacenamiento disponible */
  }
  for (const name of LEGACY_COOKIES) document.cookie = `${name}=; path=/; max-age=0`;
}

/** Cierra la sesión en la web: la persona guardada y los restos de la versión anterior. Las cookies las borra la API. */
export function clearPortalSession(): void {
  purgeLegacySession();
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(PORTAL_PERSON_KEY);
  } catch {
    /* sin almacenamiento disponible */
  }
}

/** El portal usa el mismo error normalizado que el personal. */
export { ApiRequestError as PortalApiRequestError };

export interface PortalApiError {
  error: string;
  message: string;
  statusCode: number;
}

/**
 * Renueva la sesión: la API rota la cookie de renovación y deja las nuevas. Una sesión abierta con la versión anterior
 * tiene su token de renovación en el navegador: se manda en el cuerpo una vez, la API lo canjea por las cookies y se borra
 * de acá, así nadie queda afuera por el cambio. Los intentos concurrentes se unifican en el cliente base.
 */
async function refreshPortalSession(): Promise<boolean> {
  const legacy = readStorage(LEGACY_REFRESH_KEY);
  try {
    const res = await fetch(`${API_BASE_URL}/portal/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      ...(legacy ? { body: JSON.stringify({ refreshToken: legacy }) } : {}),
    });
    if (res.ok && legacy) purgeLegacySession();
    return res.ok;
  } catch {
    return false;
  }
}

const portalClient = createApiClient({
  baseUrl: API_BASE_URL,
  credentials: 'include',
  loginPath: '/portal/auth/login',
  refresh: refreshPortalSession,
  onUnauthorized: clearPortalSession,
});

export function portalApiClient<T = unknown>(path: string, options: RequestInit = {}): Promise<T> {
  return portalClient.request<T>(path, options);
}

/** Descarga binaria autenticada con la sesión del portal. */
export function portalApiBlob(path: string, options: RequestInit = {}): Promise<BlobResult> {
  return portalClient.blob(path, options);
}
