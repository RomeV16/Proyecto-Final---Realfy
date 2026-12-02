import { PORTAL_ACCESS_COOKIE, PORTAL_REFRESH_COOKIE, clearPortalSessionCookies, portalCookie, setPortalSessionCookies } from './portal-cookies';
import { COOKIE_OPTS_ACCESS, COOKIE_OPTS_REFRESH } from '../../modules/auth/auth-cookies';

describe('cookies de la sesión del portal (CP-4558)', () => {
  it('usan nombres propios y las mismas opciones que las del personal: HttpOnly, SameSite=Lax, ruta raíz', () => {
    const res: any = { cookie: jest.fn(), clearCookie: jest.fn() };
    setPortalSessionCookies(res, { accessToken: 'acc', refreshToken: 'ref' });
    expect(res.cookie).toHaveBeenCalledWith('portal_access_token', 'acc', COOKIE_OPTS_ACCESS);
    expect(res.cookie).toHaveBeenCalledWith('portal_refresh_token', 'ref', COOKIE_OPTS_REFRESH);
    for (const opts of [COOKIE_OPTS_ACCESS, COOKIE_OPTS_REFRESH]) {
      expect(opts).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/' });
    }
    expect([PORTAL_ACCESS_COOKIE, PORTAL_REFRESH_COOKIE]).not.toContain('access_token');
  });

  it('se borran con el mismo dominio y ruta con que se crearon', () => {
    const res: any = { cookie: jest.fn(), clearCookie: jest.fn() };
    clearPortalSessionCookies(res);
    expect(res.clearCookie).toHaveBeenCalledWith('portal_access_token', { path: '/', domain: COOKIE_OPTS_ACCESS.domain });
    expect(res.clearCookie).toHaveBeenCalledWith('portal_refresh_token', { path: '/', domain: COOKIE_OPTS_REFRESH.domain });
  });

  it('portalCookie lee solo valores de texto no vacíos', () => {
    expect(portalCookie({ cookies: { a: 'x', b: '', c: 5 } } as any, 'a')).toBe('x');
    expect(portalCookie({ cookies: { b: '' } } as any, 'b')).toBeUndefined();
    expect(portalCookie({ cookies: { c: 5 } } as any, 'c')).toBeUndefined();
    expect(portalCookie({} as any, 'a')).toBeUndefined();
  });
});
