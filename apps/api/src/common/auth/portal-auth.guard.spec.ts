import { ForbiddenException } from '@nestjs/common';
import { PortalAuthGuard } from './portal-auth.guard';

function context(req: Record<string, unknown>): any {
  return { switchToHttp: () => ({ getRequest: () => req }), getHandler: () => undefined, getClass: () => undefined };
}

describe('PortalAuthGuard: CSRF con la sesión en cookie (CP-4559)', () => {
  const guard = new PortalAuthGuard({} as any);
  let next: jest.SpyInstance;
  beforeEach(() => {
    next = jest.spyOn(Object.getPrototypeOf(PortalAuthGuard.prototype), 'canActivate').mockReturnValue(true as any);
  });
  afterEach(() => next.mockRestore());

  const cookie = { portal_access_token: 'acc' };

  it('rechaza un pedido que cambia datos y llega de otro sitio con la cookie, sin llegar a autenticar', () => {
    const req = { method: 'POST', cookies: cookie, headers: { 'sec-fetch-site': 'cross-site' } };
    expect(() => guard.canActivate(context(req))).toThrow(ForbiddenException);
    expect(next).not.toHaveBeenCalled();
  });

  it('rechaza el origen fuera de la lista en PATCH y DELETE', () => {
    for (const method of ['PATCH', 'DELETE', 'PUT']) {
      const req = { method, cookies: cookie, headers: { origin: 'https://otro.example' } };
      expect(() => guard.canActivate(context(req))).toThrow(ForbiddenException);
    }
  });

  it('deja pasar el pedido del propio sitio y las lecturas (GET) aunque vengan de otro sitio', () => {
    expect(guard.canActivate(context({ method: 'POST', cookies: cookie, headers: { origin: 'http://localhost:3000', 'sec-fetch-site': 'same-origin' } }))).toBe(true);
    expect(guard.canActivate(context({ method: 'GET', cookies: cookie, headers: { 'sec-fetch-site': 'cross-site' } }))).toBe(true);
  });

  it('CP-4569 — con la cookie, una escritura sin Origin ni Sec-Fetch-Site no es de un navegador y se rechaza; basta uno de los dos', () => {
    expect(() => guard.canActivate(context({ method: 'POST', cookies: cookie, headers: {} }))).toThrow(ForbiddenException);
    expect(guard.canActivate(context({ method: 'POST', cookies: cookie, headers: { 'sec-fetch-site': 'same-origin' } }))).toBe(true);
    expect(guard.canActivate(context({ method: 'POST', cookies: cookie, headers: { origin: 'http://localhost:3000' } }))).toBe(true);
    // Las lecturas y el Bearer sin cookie no cambian.
    expect(guard.canActivate(context({ method: 'GET', cookies: cookie, headers: {} }))).toBe(true);
    expect(guard.canActivate(context({ method: 'POST', cookies: {}, headers: { authorization: 'Bearer x' } }))).toBe(true);
  });

  it('un token Bearer sin cookie no se somete al control: el navegador no lo manda solo', () => {
    const req = { method: 'POST', cookies: {}, headers: { 'sec-fetch-site': 'cross-site', authorization: 'Bearer x' } };
    expect(guard.canActivate(context(req))).toBe(true);
  });
});
