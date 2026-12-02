import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

// El middleware de idioma no es lo que se prueba acá.
vi.mock('next-intl/middleware', () => ({ default: () => () => NextResponse.next() }));

import middleware from './middleware';

function request(path: string, host: string, headers: Record<string, string> = {}) {
  return new NextRequest(`http://${host}${path}`, { headers: { host, ...headers } });
}

describe('middleware: sesión del panel y del portal', () => {
  const withCookies = (path: string, cookie: string) => request(path, 'app.realfy.test', { cookie });

  it('CP-2203 — con la cookie de acceso vencida pero la de renovación vigente deja pasar al panel (el cliente renueva)', () => {
    const res = middleware(withCookies('/es/dashboard', 'refresh_token=abc'));
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
  });

  it('con la cookie de acceso vigente deja pasar, y sin ninguna de las dos redirige al ingreso conservando el destino', () => {
    expect(middleware(withCookies('/es/dashboard', 'access_token=abc')).status).toBe(200);
    const res = middleware(request('/es/pagos', 'app.realfy.test'));
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get('location')!);
    expect(location.pathname).toBe('/es/auth/login');
    expect(location.searchParams.get('redirect')).toBe('/es/pagos');
  });

  it('una cookie de renovación vacía no cuenta como sesión', () => {
    expect(middleware(withCookies('/es/dashboard', 'refresh_token=')).status).toBe(307);
  });

  it('el portal sigue pidiendo su propia sesión', () => {
    expect(middleware(withCookies('/es/portal', 'portal_access_token=abc')).status).toBe(200);
    expect(middleware(withCookies('/es/portal', 'portal_refresh_token=abc')).status).toBe(200);
    const res = middleware(withCookies('/es/portal/liquidaciones', 'refresh_token=abc'));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toContain('/es/portal/auth/login');
  });
});

describe('middleware: ruta pedida del portal público', () => {
  it('CP-2236 — en /p/ pasa la ruta y los parámetros pedidos en un encabezado para la redirección del identificador anterior', () => {
    const res = middleware(request('/es/p/anterior/propiedades/123?foto=2', 'app.realfy.test'));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-middleware-override-headers')).toContain('x-realfy-path');
    expect(res.headers.get('x-middleware-request-x-realfy-path')).toBe('/es/p/anterior/propiedades/123?foto=2');
  });

  it('fuera de /p/ no agrega nada', () => {
    const res = middleware(request('/es/producto', 'app.realfy.test'));
    expect(res.headers.get('x-middleware-request-x-realfy-path')).toBeNull();
  });
});

describe('middleware: dominio propio del micrositio', () => {
  beforeEach(() => {
    vi.stubEnv('MICROSITE_HOST_MAP', JSON.stringify({ 'www.inmobiliariademo.com.ar': 'inmobiliaria-demo' }));
  });
  afterEach(() => vi.unstubAllEnvs());

  it('reescribe la raíz y las fichas hacia el portal de esa inmobiliaria sin cambiar la dirección', () => {
    const home = middleware(request('/', 'www.inmobiliariademo.com.ar'));
    expect(home.headers.get('x-middleware-rewrite')).toBe('http://www.inmobiliariademo.com.ar/es/p/inmobiliaria-demo');

    const detail = middleware(request('/propiedades/abc', 'www.inmobiliariademo.com.ar'));
    expect(detail.headers.get('x-middleware-rewrite')).toContain('/es/p/inmobiliaria-demo/propiedades/abc');
  });

  it('respeta el host que manda el proxy', () => {
    const res = middleware(request('/', 'interno:3000', { 'x-forwarded-host': 'www.inmobiliariademo.com.ar' }));
    expect(res.headers.get('x-middleware-rewrite')).toContain('/es/p/inmobiliaria-demo');
  });

  it('deja pasar sin reescribir las rutas del portal ya resueltas', () => {
    const res = middleware(request('/es/p/inmobiliaria-demo/propiedades/abc', 'www.inmobiliariademo.com.ar'));
    expect(res.headers.get('x-middleware-rewrite')).toBeNull();
    expect(res.status).toBe(200);
  });

  it('el panel no se alcanza por el dominio del micrositio', () => {
    const res = middleware(request('/es/dashboard', 'www.inmobiliariademo.com.ar'));
    expect(res.headers.get('x-middleware-rewrite')).toContain('/es/p/inmobiliaria-demo/es/dashboard');
  });

  it('en el dominio de la aplicación se sigue pidiendo sesión para el panel y no para el portal', () => {
    const panel = middleware(request('/es/dashboard', 'app.realfy.test'));
    expect(panel.status).toBe(307);
    expect(panel.headers.get('location')).toContain('/es/auth/login');

    const portal = middleware(request('/es/p/inmobiliaria-demo', 'app.realfy.test'));
    expect(portal.status).toBe(200);
    expect(portal.headers.get('x-middleware-rewrite')).toBeNull();
  });
});
