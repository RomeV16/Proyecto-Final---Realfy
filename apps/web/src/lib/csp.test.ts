import { describe, expect, it } from 'vitest';
import { buildCsp, cspHeaderName, cspMode, generateNonce, originOf } from './csp';

describe('csp', () => {
  it('CP-4320 arma la política con el nonce, el origen de la API y el del medio público', () => {
    const csp = buildCsp('abc', {
      NEXT_PUBLIC_API_URL: 'https://api.realfy.app/api',
      PUBLIC_MEDIA_BASE_URL: 'https://media.realfy.app/bucket',
    });
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'nonce-abc' 'strict-dynamic'");
    expect(csp).toContain("img-src 'self' data: blob: https://media.realfy.app");
    expect(csp).toContain("connect-src 'self' https://api.realfy.app https://media.realfy.app");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain('report-uri /csp-report');
    expect(csp).not.toContain('unsafe-eval');
  });

  it('CP-4321 sin variables no deja huecos y en desarrollo permite eval y websocket', () => {
    const prod = buildCsp('n', {});
    expect(prod).toContain("img-src 'self' data: blob:;");
    expect(prod).toContain("connect-src 'self';");
    const dev = buildCsp('n', { NODE_ENV: 'development', NEXT_PUBLIC_API_URL: '/api' });
    expect(dev).toContain("'unsafe-eval'");
    expect(dev).toContain('ws:');
  });

  it('CP-4322 los orígenes extra se limpian y lo inválido se descarta', () => {
    const csp = buildCsp('n', { CSP_EXTRA_IMG_SRC: 'https://a.com/x, ftp://b.com, nada', CSP_EXTRA_CONNECT_SRC: 'http://localhost:9000' });
    expect(csp).toContain('https://a.com');
    expect(csp).not.toContain('ftp');
    expect(csp).toContain('http://localhost:9000');
    expect(originOf(undefined)).toBe('');
    expect(originOf('/api')).toBe('');
  });

  it('CP-4323 el modo decide el encabezado y por defecto es solo reporte', () => {
    expect(cspMode({})).toBe('report-only');
    expect(cspMode({ CSP_MODE: ' ENFORCE ' })).toBe('enforce');
    expect(cspMode({ CSP_MODE: 'off' })).toBe('off');
    expect(cspMode({ CSP_MODE: 'raro' })).toBe('report-only');
    expect(cspHeaderName('report-only')).toBe('Content-Security-Policy-Report-Only');
    expect(cspHeaderName('enforce')).toBe('Content-Security-Policy');
    expect(cspHeaderName('off')).toBeNull();
  });

  it('CP-4324 cada nonce es distinto y en base64', () => {
    const a = generateNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(generateNonce()).not.toBe(a);
  });
});
