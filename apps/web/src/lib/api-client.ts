import { isUiLocale, type UiLocale } from '@realfy/shared';
import { WIZARD_DRAFT_PREFIX } from './wizard-draft';
import { createApiClient, ApiRequestError, type BlobResult } from './create-api-client';

export { ApiRequestError };
export type { ApiClientConfig, BlobResult } from './create-api-client';

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api';

export interface ApiError {
  error: string;
  message: string;
  statusCode: number;
}

// ── Auth helpers for UI state (user info only, no tokens) ──

/** El usuario del personal que la web guarda para pintar la interfaz (sin tokens). */
export interface StoredUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  /** Rol principal, para mostrar. */
  role: string;
  /** Todos los roles: los permisos son la unión. */
  roles: string[];
  tenantId: string;
  /** Idioma de la interfaz guardado en la cuenta. */
  locale?: UiLocale;
}

/**
 * Los roles guardados. Un usuario guardado antes de los roles múltiples trae solo `role`, que vale como lista de uno;
 * sin roles de texto no hay usuario.
 */
function storedRoles(u: Record<string, unknown>): string[] | null {
  if (Array.isArray(u.roles)) {
    const roles = u.roles.filter((r): r is string => typeof r === 'string' && r !== '');
    return roles.length ? roles : null;
  }
  return typeof u.role === 'string' && u.role !== '' ? [u.role] : null;
}

export function getStoredUser(): StoredUser | null {
  if (typeof window === 'undefined') return null;
  try {
    const stored = localStorage.getItem('user');
    const parsed: unknown = stored ? JSON.parse(stored) : null;
    if (!parsed || typeof parsed !== 'object') return null;
    const u = parsed as Record<string, unknown>;
    // Un valor a medias (otra versión, edición manual) se trata como si no hubiera usuario.
    const roles = storedRoles(u);
    if (typeof u.id !== 'string' || !roles) return null;
    const text = (value: unknown) => (typeof value === 'string' ? value : '');
    return {
      id: u.id,
      role: typeof u.role === 'string' && u.role !== '' ? u.role : roles[0],
      roles,
      email: text(u.email),
      firstName: text(u.firstName),
      lastName: text(u.lastName),
      tenantId: text(u.tenantId),
      ...(isUiLocale(u.locale) ? { locale: u.locale } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Destino interno al que volver después de ingresar, tomado de `?redirect=`.
 * Solo acepta rutas propias de la web y nunca las de autenticación.
 */
export function safeRedirectTarget(search: string): string | null {
  const target = new URLSearchParams(search).get('redirect');
  if (!target || !target.startsWith('/') || target.startsWith('//') || target.includes('\\')) return null;
  // El navegador descarta tabulaciones y saltos de línea al resolver la dirección: `/<tab>/otro.sitio` es `//otro.sitio`.
  if (/\s/.test(target)) return null;
  try {
    if (new URL(target, 'https://realfy.invalid').origin !== 'https://realfy.invalid') return null;
  } catch {
    return null;
  }
  // Ni al ingreso del panel ni al del portal: volver ahí dejaría a la persona en la pantalla de ingreso.
  if (/^\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?(?:portal\/)?auth(?:\/|$)/.test(target)) return null;
  return target;
}

export function setStoredUser(user: StoredUser) {
  if (typeof window !== 'undefined') {
    localStorage.setItem('user', JSON.stringify(user));
  }
}

export function clearStoredUser() {
  if (typeof window !== 'undefined') {
    localStorage.removeItem('user');
    // Lo que el usuario dejó a medias (borrador del asistente de contratos) no lo ve quien entra después.
    try {
      for (const key of Object.keys(sessionStorage)) {
        if (key.startsWith(WIZARD_DRAFT_PREFIX)) sessionStorage.removeItem(key);
      }
    } catch {
      /* sin almacenamiento disponible */
    }
  }
}

// ── Cliente del personal: sesión por cookies httpOnly + renovación automática ──

/** Evento de la ventana que avisa de un 403 de la API del personal: la sesión vuelve a leer los roles. */
export const STAFF_FORBIDDEN_EVENT = 'realfy:staff-forbidden';

function notifyForbidden(error: ApiRequestError) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(STAFF_FORBIDDEN_EVENT, { detail: { code: error.errorCode } }));
}

const staffClient = createApiClient({
  baseUrl: API_BASE_URL,
  credentials: 'include',
  loginPath: '/auth/login',
  refresh: async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include', // envía la cookie refresh_token
      });
      return res.ok;
    } catch {
      return false;
    }
  },
  onUnauthorized: clearStoredUser,
  onForbidden: notifyForbidden,
});

export function apiClient<T = unknown>(path: string, options: RequestInit = {}): Promise<T> {
  return staffClient.request<T>(path, options);
}

/** Descarga binaria (PDF, planillas) con la misma sesión que `apiClient`. */
export function apiBlob(path: string, options: RequestInit = {}): Promise<BlobResult> {
  return staffClient.blob(path, options);
}
