import { afterEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import middleware from './middleware';

const req = (url: string, headers: Record<string, string> = {}) => new NextRequest(url, { headers });

describe('middleware: política de contenido', () => {
  afterEach(() => {
    delete process.env.CSP_MODE;
    delete process.env.MICROSITE_BASE_DOMAIN;
  });

  it('CP-4325 las páginas públicas llevan la política en modo de reporte y pasan el nonce a la aplicación', () => {
    const res = middleware(req('http://localhost:3000/es/producto'));
    const policy = res.headers.get('content-security-policy-report-only') ?? '';
    const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
    expect(nonce).toBeTruthy();
    expect(res.headers.get('content-security-policy')).toBeNull();
    expect(res.headers.get('x-middleware-override-headers')).toContain('x-nonce');
    expect(res.headers.get('x-middleware-request-x-nonce')).toBe(nonce);
    expect(res.headers.get('x-middleware-request-content-security-policy-report-only')).toBe(policy);
  });

  it('CP-4326 cada pedido recibe un nonce nuevo y los encabezados del pedido se conservan', () => {
    const one = middleware(req('http://localhost:3000/es/producto', { 'x-prueba': '1' }));
    const two = middleware(req('http://localhost:3000/es/producto'));
    expect(one.headers.get('x-middleware-request-x-nonce')).not.toBe(two.headers.get('x-middleware-request-x-nonce'));
    expect(one.headers.get('x-middleware-override-headers')).toContain('x-prueba');
  });

  it('CP-4327 con CSP_MODE=enforce usa el encabezado que bloquea y con off no pone ninguno', () => {
    process.env.CSP_MODE = 'enforce';
    const enforced = middleware(req('http://localhost:3000/es/producto'));
    expect(enforced.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(enforced.headers.get('content-security-policy-report-only')).toBeNull();
    process.env.CSP_MODE = 'off';
    const off = middleware(req('http://localhost:3000/es/producto'));
    expect(off.headers.get('content-security-policy')).toBeNull();
    expect(off.headers.get('content-security-policy-report-only')).toBeNull();
  });

  it('CP-4328 el micrositio también lleva la política y la redirección al ingreso no pasa el nonce', () => {
    process.env.MICROSITE_BASE_DOMAIN = 'sitios.realfy.app';
    const site = middleware(req('https://demo.sitios.realfy.app/', { host: 'demo.sitios.realfy.app' }));
    expect(site.headers.get('content-security-policy-report-only')).toContain('nonce-');
    expect(site.headers.get('x-middleware-rewrite')).toContain('/p/demo');
    expect(site.headers.get('x-middleware-request-x-nonce')).toBeTruthy();
    delete process.env.MICROSITE_BASE_DOMAIN;

    const redirect = middleware(req('http://localhost:3000/es/properties'));
    expect(redirect.headers.get('location')).toContain('/auth/login');
    expect(redirect.headers.get('content-security-policy-report-only')).toContain("frame-ancestors 'none'");
    expect(redirect.headers.get('x-middleware-request-x-nonce')).toBeNull();
  });
});
