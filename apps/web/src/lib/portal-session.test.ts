import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

// El middleware de idioma no es lo que se prueba acá.
vi.mock('next-intl/middleware', () => ({ default: () => () => NextResponse.next() }));

import middleware from '../middleware';
import { clearPortalTokens, setPortalTokens } from './portal-api-client';

/** Almacén de cookies mínimo: aplica `max-age` y la expiración como lo hace el navegador. */
function installCookieJar() {
  const jar = new Map<string, string>();
  const storage = new Map<string, string>();
  vi.stubGlobal('window', {});
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  });
  vi.stubGlobal('document', {
    get cookie() {
      return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    },
    set cookie(raw: string) {
      const [pair, ...attrs] = raw.split(';').map((s) => s.trim());
      const eq = pair.indexOf('=');
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      const maxAge = attrs.find((a) => a.toLowerCase().startsWith('max-age='));
      if (maxAge && Number(maxAge.split('=')[1]) <= 0) jar.delete(name);
      else jar.set(name, value);
    },
  });
  return jar;
}

/** Lo que el navegador mandaría al pedir `path` con las cookies que hay ahora. */
function browserRequest(path: string) {
  return middleware(
    new NextRequest(`http://app.realfy.test${path}`, {
      headers: { host: 'app.realfy.test', cookie: document.cookie },
    }),
  );
}

describe('sesión del portal: el estado final de las cookies decide a dónde se entra', () => {
  beforeEach(() => {
    installCookieJar();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('CP-2204, CP-2250 — ingresar deja la marca y navegar a /portal entra; cerrar la sesión vuelve al ingreso', () => {
    // Sin sesión: el portal manda al ingreso.
    const before = browserRequest('/es/portal');
    expect(before.status).toBe(307);
    expect(before.headers.get('location')).toContain('/es/portal/auth/login');

    // Ingreso (o definir la contraseña): el cliente guarda los tokens y navega a /portal.
    setPortalTokens('acc', 'ref');
    expect(document.cookie).toContain('portalSession=1');
    expect(document.cookie).not.toContain('acc');
    const after = browserRequest('/es/portal');
    expect(after.status).toBe(200);
    expect(after.headers.get('location')).toBeNull();
    expect(browserRequest('/es/portal/liquidaciones').status).toBe(200);

    // Renovar la sesión (otro par de tokens) no la pierde.
    setPortalTokens('acc2', 'ref2');
    expect(browserRequest('/es/portal').status).toBe(200);

    // Cierre de sesión: no queda ninguna cookie de sesión y el portal vuelve al ingreso.
    clearPortalTokens();
    expect(document.cookie).toBe('');
    const closed = browserRequest('/es/portal');
    expect(closed.status).toBe(307);
    expect(closed.headers.get('location')).toContain('/es/portal/auth/login');
  });

  it('una cookie vieja con el token (versión anterior) se borra al ingresar y no abre el portal por sí sola', () => {
    document.cookie = 'portalAccessToken=viejo; path=/';
    expect(browserRequest('/es/portal').status).toBe(307);
    setPortalTokens('acc', 'ref');
    expect(document.cookie).not.toContain('portalAccessToken');
    expect(document.cookie).toContain('portalSession=1');
  });
});
