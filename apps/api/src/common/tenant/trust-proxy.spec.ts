import { trustProxyHops } from './trust-proxy';

describe('CP-3416 — saltos de proxy de confianza configurables (nota de M3)', () => {
  it('sin la variable, 1 (el proxy de la plataforma), como hasta ahora', () => {
    expect(trustProxyHops({})).toBe(1);
    expect(trustProxyHops({ TRUST_PROXY_HOPS: '' })).toBe(1);
  });

  it('acepta un entero de 0 a 5 (por ejemplo, 2 con una CDN delante del proxy de la plataforma)', () => {
    expect(trustProxyHops({ TRUST_PROXY_HOPS: '0' })).toBe(0);
    expect(trustProxyHops({ TRUST_PROXY_HOPS: '2' })).toBe(2);
    expect(trustProxyHops({ TRUST_PROXY_HOPS: ' 5 ' })).toBe(5);
  });

  it('un valor inválido no arranca: confiar de más deja falsear la IP del registro y del limitador', () => {
    for (const value of ['true', '-1', '6', '1.5', 'loopback', '1,2']) {
      expect(() => trustProxyHops({ TRUST_PROXY_HOPS: value })).toThrow(/TRUST_PROXY_HOPS/);
    }
  });
});
