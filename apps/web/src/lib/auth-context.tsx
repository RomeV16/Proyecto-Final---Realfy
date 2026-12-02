'use client';

import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
  type ReactNode,
} from 'react';
import {
  apiClient,
  getStoredUser,
  setStoredUser,
  clearStoredUser,
  ApiRequestError,
  STAFF_FORBIDDEN_EVENT,
  type StoredUser,
} from './api-client';
import { localizedPath } from '@/i18n/locale-path';
import { assignLocation, replaceLocation } from './hard-navigation';
import { SessionExitCover } from '@/components/transition/session-exit-cover';
import type { AuthResponse, SessionUser } from '@realfy/shared';
import { localeToApplyAfterLogin, pathInLocale, savedLocaleOf } from './locale-preference';

/** El usuario de la sesión: `roles` decide los permisos (unión) y `role` es el principal, para mostrar. */
type User = StoredUser;

/** Al volver el foco a la pestaña, los roles se vuelven a leer como mucho una vez en este plazo. */
export const FOCUS_REFRESH_INTERVAL_MS = 30_000;

/** El usuario como lo devuelve la API, o `null` si la respuesta no tiene la forma esperada. */
function toUser(value: unknown): User | null {
  if (!value || typeof value !== 'object') return null;
  const u = value as Partial<SessionUser>;
  if (typeof u.id !== 'string' || !Array.isArray(u.roles)) return null;
  const roles = u.roles.filter((r): r is string => typeof r === 'string' && r !== '');
  if (roles.length === 0) return null;
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  return {
    id: u.id,
    email: text(u.email),
    firstName: text(u.firstName),
    lastName: text(u.lastName),
    role: typeof u.role === 'string' && u.role !== '' ? u.role : roles[0],
    roles,
    tenantId: text(u.tenantId),
    ...(savedLocaleOf(u) ? { locale: savedLocaleOf(u)! } : {}),
  };
}

const sameUser = (a: User | null, b: User) => !!a && JSON.stringify(a) === JSON.stringify(b);

/** Respuesta de una API anterior a los roles múltiples (solo `role`): su rol vale como lista de uno. */
function legacyUser(u: AuthResponse['user']): User {
  return { id: u.id, email: u.email, firstName: u.firstName, lastName: u.lastName, role: u.role, roles: [u.role], tenantId: u.tenantId, ...(savedLocaleOf(u) ? { locale: savedLocaleOf(u)! } : {}) };
}

interface AuthContextValue {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (data: {
    email: string;
    password: string;
    firstName: string;
    lastName: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  updateUser: (partial: Partial<User>) => void;
  /** Vuelve a leer el usuario de la sesión (`GET /auth/me`): por ejemplo, tras cambiar sus propios roles. */
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Sesión del staff sin exigir el proveedor: devuelve null fuera de él. Lo usan el
 * menú y los permisos, que también se montan en piezas compartidas por toda la web
 * (por ejemplo la transición de ingreso, que vive en el layout de idioma).
 */
export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const loggingOut = useRef(false);
  const refreshing = useRef<Promise<void> | null>(null);
  const lastRefresh = useRef(0);

  /**
   * Vuelve a leer el usuario de la sesión (`GET /auth/me`): sus roles pueden haber cambiado desde que ingresó. La API
   * ya decide con los roles vigentes en cada pedido; esto actualiza lo que la web muestra. Un pedido en curso se
   * comparte, y una respuesta fallida o con otra forma deja el usuario como estaba (un 401 lo resuelve el cliente).
   */
  const refreshUser = useCallback((): Promise<void> => {
    if (loggingOut.current) return Promise.resolve();
    if (!refreshing.current) {
      lastRefresh.current = Date.now();
      refreshing.current = Promise.resolve()
        .then(() => apiClient<unknown>('/auth/me'))
        .then((res) => {
          const next = toUser(res);
          if (!next || loggingOut.current) return;
          // Si el idioma guardado cambió desde otro dispositivo, esta pantalla pasa a él; solo cuando difiere del actual.
          const prevLocale = getStoredUser()?.locale;
          const switchTo = next.locale && next.locale !== prevLocale ? localeToApplyAfterLogin(next) : null;
          setUser((prev) => {
            if (!prev || prev.id !== next.id || sameUser(prev, next)) return prev;
            setStoredUser(next);
            return next;
          });
          if (switchTo) {
            replaceLocation(pathInLocale(window.location.pathname, switchTo) + window.location.search + window.location.hash);
          }
        })
        .catch(() => undefined)
        .finally(() => {
          refreshing.current = null;
        });
    }
    return refreshing.current;
  }, []);

  // Hydrate user info from localStorage on mount (user data only, not tokens)
  useEffect(() => {
    const persisted = getStoredUser();
    if (persisted) {
      setUser(persisted);
      setIsLoading(false);
      void refreshUser();
      return;
    }
    // Hay cookie de sesión (el middleware dejó pasar) pero este navegador no
    // guarda quién es el usuario: en vez de dejar el panel sin nombre y
    // cargando, se pide el ingreso de nuevo y se vuelve a la pantalla en la que
    // estaba (`/auth/me` solo refresca a un usuario ya conocido).
    clearStoredUser();
    const back = encodeURIComponent(window.location.pathname + window.location.search);
    replaceLocation(`${localizedPath('/auth/login')}?redirect=${back}`);
  }, [refreshUser]);

  // Al volver a la pestaña (con un plazo mínimo entre consultas) y después de un 403 de la API (enseguida: puede ser
  // que le hayan quitado un rol), se vuelven a leer los roles.
  useEffect(() => {
    if (!user) return;
    const onFocus = () => {
      if (Date.now() - lastRefresh.current >= FOCUS_REFRESH_INTERVAL_MS) void refreshUser();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') onFocus();
    };
    const onForbidden = () => void refreshUser();
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(STAFF_FORBIDDEN_EVENT, onForbidden);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(STAFF_FORBIDDEN_EVENT, onForbidden);
    };
  }, [user, refreshUser]);

  const login = useCallback(async (email: string, password: string) => {
    // API sets httpOnly cookies automatically
    const res = await apiClient<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });

    const userData: User = toUser(res.user) ?? legacyUser(res.user);
    setStoredUser(userData);
    setUser(userData);
  }, []);

  const register = useCallback(
    async (data: {
      email: string;
      password: string;
      firstName: string;
      lastName: string;
    }) => {
      const res = await apiClient<AuthResponse & { emailVerificationPending?: boolean }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      // La cuenta nace sin verificar: no abre sesión hasta que su dueño abra el enlace que le llega por correo.
      if (res.emailVerificationPending) return;

      const userData: User = toUser(res.user) ?? legacyUser(res.user);
      setStoredUser(userData);
      setUser(userData);
    },
    [],
  );

  const updateUser = useCallback((partial: Partial<User>) => {
    setUser((prev) => {
      if (!prev) return prev;
      const next = { ...prev, ...partial };
      setStoredUser(next);
      return next;
    });
  }, []);

  // La salida no vacía el usuario en pantalla: el panel queda como estaba, tapado, hasta que el
  // navegador carga el ingreso. Vaciarlo antes mostraba un instante el panel sin nombre ni menú.
  const logout = useCallback(async () => {
    if (loggingOut.current) return;
    loggingOut.current = true;
    setIsLoggingOut(true);
    try {
      await apiClient('/auth/logout', { method: 'POST' });
    } catch {
      // Ignore errors — we're logging out anyway
    }
    clearStoredUser();
    assignLocation(localizedPath('/auth/login'));
  }, []);

  // Al volver con "atrás" después de salir, el navegador puede restaurar esta página tal como
  // quedó (tapada y sin sesión): en ese caso se vuelve a pedir el ingreso.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted && loggingOut.current) {
        replaceLocation(localizedPath('/auth/login'));
      }
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: !!user,
        isLoading,
        login,
        register,
        logout,
        updateUser,
        refreshUser,
      }}
    >
      {children}
      {isLoggingOut && <SessionExitCover />}
    </AuthContext.Provider>
  );
}
