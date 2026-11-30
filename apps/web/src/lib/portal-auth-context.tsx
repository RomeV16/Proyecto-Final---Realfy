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
  portalApiClient,
  setPortalTokens,
  clearPortalTokens,
  getPortalAccessToken,
} from './portal-api-client';
import { localizedPath } from '@/i18n/locale-path';
import { assignLocation, replaceLocation } from './hard-navigation';
import { SessionExitCover } from '@/components/transition/session-exit-cover';
import type { PortalAuthResponse, UiLocale } from '@realfy/shared';

interface PortalPerson {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  tenantId: string;
  locale?: UiLocale;
}

interface PortalAuthContextValue {
  person: PortalPerson | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<PortalPerson>;
  logout: () => Promise<void>;
}

const PortalAuthContext = createContext<PortalAuthContextValue | null>(null);

export function usePortalAuth(): PortalAuthContextValue {
  const ctx = useContext(PortalAuthContext);
  if (!ctx) {
    throw new Error('usePortalAuth must be used within a PortalAuthProvider');
  }
  return ctx;
}

function persistPortalPerson(person: PortalPerson) {
  localStorage.setItem('portalPerson', JSON.stringify(person));
}

function loadPersistedPortalPerson(): PortalPerson | null {
  if (typeof window === 'undefined') return null;
  const stored = localStorage.getItem('portalPerson');
  if (!stored) return null;
  try {
    return JSON.parse(stored) as PortalPerson;
  } catch {
    return null;
  }
}

export function PortalAuthProvider({ children }: { children: ReactNode }) {
  const [person, setPerson] = useState<PortalPerson | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const loggingOut = useRef(false);

  // Hydrate from localStorage on mount
  useEffect(() => {
    const token = getPortalAccessToken();
    const persisted = loadPersistedPortalPerson();

    if (token && persisted) {
      setPerson(persisted);
    } else if (token) {
      // Token exists but no person — clear stale state
      clearPortalTokens();
    }
    setIsLoading(false);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await portalApiClient<PortalAuthResponse>(
      '/portal/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      },
    );

    setPortalTokens(res.tokens.accessToken, res.tokens.refreshToken);
    const personData: PortalPerson = {
      id: res.person.id,
      email: res.person.email,
      firstName: res.person.firstName,
      lastName: res.person.lastName,
      tenantId: res.person.tenantId,
      locale: res.person.locale,
    };
    persistPortalPerson(personData);
    setPerson(personData);
    return personData;
  }, []);

  // Igual que en el panel: la pantalla queda como estaba, tapada, hasta que carga el ingreso.
  const logout = useCallback(async () => {
    if (loggingOut.current) return;
    loggingOut.current = true;
    setIsLoggingOut(true);
    try {
      await portalApiClient('/portal/auth/logout', { method: 'POST' });
    } catch {
      // Ignore errors — we're logging out anyway
    }
    clearPortalTokens();
    assignLocation(localizedPath('/portal/auth/login'));
  }, []);

  // Página restaurada con "atrás" después de salir: vuelve al ingreso.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted && loggingOut.current) {
        replaceLocation(localizedPath('/portal/auth/login'));
      }
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  return (
    <PortalAuthContext.Provider
      value={{
        person,
        isAuthenticated: !!person,
        isLoading,
        login,
        logout,
      }}
    >
      {children}
      {isLoggingOut && <SessionExitCover />}
    </PortalAuthContext.Provider>
  );
}
