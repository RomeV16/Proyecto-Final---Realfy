import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

// El middleware de idioma no es lo que se prueba acá.
vi.mock('next-intl/middleware', () => ({ default: () => () => NextResponse.next() }));

import middleware from '../middleware';
import { clearPortalSession, setPortalPerson } from './portal-api-client';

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

describe('sesión del portal: las cookies HttpOnly de la API deciden a dónde se entra', () => {
  beforeEach(() => {
    installCookieJar();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('CP-4552 — sin cookies de sesión el portal manda al ingreso; con la de acceso o la de renovación entra', () => {
    const before = browserRequest('/es/portal');
    expect(before.status).toBe(307);
    expect(before.headers.get('location')).toContain('/es/portal/auth/login');

    // La API puso las cookies al ingresar (el navegador las manda, la web no las ve).
    document.cookie = 'portal_access_token=acc; path=/';
    expect(browserRequest('/es/portal').status).toBe(200);
    expect(browserRequest('/es/portal/liquidaciones').status).toBe(200);

    // Vencida la de acceso (15 minutos), la de renovación (7 días) alcanza: el cliente renueva en su primer pedido.
    document.cookie = 'portal_access_token=; path=/; max-age=0';
    expect(browserRequest('/es/portal').status).toBe(307);
    document.cookie = 'portal_refresh_token=ref; path=/';
    expect(browserRequest('/es/portal').status).toBe(200);
  });

  it('CP-4552 — las cookies del personal no abren el portal', () => {
    document.cookie = 'access_token=a; path=/';
    document.cookie = 'refresh_token=r; path=/';
    expect(browserRequest('/es/portal').status).toBe(307);
  });

  it('CP-4552 — la marca de la versión anterior abre el portal hasta que el cliente la canjea; ingresar la borra', () => {
    document.cookie = 'portalSession=1; path=/';
    expect(browserRequest('/es/portal').status).toBe(200);
    setPortalPerson({ id: 'p1' });
    expect(document.cookie).not.toContain('portalSession');
    expect(browserRequest('/es/portal').status).toBe(307);
  });

  it('CP-4552 — cerrar la sesión en la web no deja marca vieja ni persona guardada', () => {
    document.cookie = 'portalSession=1; path=/';
    localStorage.setItem('portalPerson', '{}');
    clearPortalSession();
    expect(document.cookie).toBe('');
    expect(localStorage.getItem('portalPerson')).toBeNull();
  });

  it('CP-4553 — un dominio de micrositio no usa la sesión del portal: reescribe al sitio público aunque lleve las cookies', () => {
    const res = middleware(
      new NextRequest('http://sur.sitios.realfy.app/es/portal', {
        headers: { host: 'sur.sitios.realfy.app', cookie: 'portal_access_token=acc' },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
  });
});
