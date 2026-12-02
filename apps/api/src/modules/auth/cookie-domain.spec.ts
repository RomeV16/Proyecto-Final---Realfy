import { assertSafeCookieDomain } from './cookie-domain';

describe('assertSafeCookieDomain', () => {
  it('CP-4569 — vacío o un dominio ajeno a los micrositios pasa', () => {
    expect(() => assertSafeCookieDomain({})).not.toThrow();
    expect(() => assertSafeCookieDomain({ COOKIE_DOMAIN: '' })).not.toThrow();
    expect(() => assertSafeCookieDomain({ COOKIE_DOMAIN: 'app.realfy.app' })).not.toThrow();
    expect(() => assertSafeCookieDomain({ COOKIE_DOMAIN: '.otra-empresa.com' })).not.toThrow();
  });

  it('CP-4569 — el dominio padre de los micrositios o el de los micrositios hacen fallar el arranque', () => {
    for (const value of ['.realfy.app', 'realfy.app', ' .REALFY.APP ', '.sitios.realfy.app', 'sitios.realfy.app']) {
      expect(() => assertSafeCookieDomain({ COOKIE_DOMAIN: value })).toThrow(/micrositios/);
    }
  });

  it('CP-4569 — respeta MICROSITE_BASE_DOMAIN configurado', () => {
    expect(() => assertSafeCookieDomain({ COOKIE_DOMAIN: '.cliente.com', MICROSITE_BASE_DOMAIN: 'sitios.cliente.com' })).toThrow(/sitios\.cliente\.com/);
    expect(() => assertSafeCookieDomain({ COOKIE_DOMAIN: 'app.cliente.com', MICROSITE_BASE_DOMAIN: 'sitios.cliente.com' })).not.toThrow();
  });
});
