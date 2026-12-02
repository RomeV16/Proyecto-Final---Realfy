import { ForbiddenException, UnauthorizedException, UnsupportedMediaTypeException } from '@nestjs/common';
import { PortalAuthController } from './portal-auth.controller';

const TOKENS = { accessToken: 'acc', refreshToken: 'ref' };
const PERSON = { id: 'p1', email: 'a@b.test' };

function build() {
  const service: any = {
    login: jest.fn().mockResolvedValue({ person: PERSON, tokens: TOKENS }),
    startSession: jest.fn().mockResolvedValue({ person: PERSON, tokens: TOKENS }),
    refreshToken: jest.fn().mockResolvedValue({ accessToken: 'acc2', refreshToken: 'ref2' }),
    logout: jest.fn().mockResolvedValue(undefined),
  };
  const access: any = { complete: jest.fn().mockResolvedValue({ kind: 'portal', personId: 'p1', tenantId: 't1' }) };
  const controller = new PortalAuthController(service, access, {} as any);
  const res: any = { cookie: jest.fn(), clearCookie: jest.fn() };
  return { controller, service, access, res };
}

const json = (extra: Record<string, unknown> = {}, cookies: Record<string, string> = {}, body: unknown = {}): any => ({
  headers: { 'content-type': 'application/json', ...extra },
  cookies,
  body,
});

describe('PortalAuthController: sesión en cookies HttpOnly (CP-4561, CP-4562)', () => {
  it('CP-4561 — el ingreso deja las dos cookies y no devuelve tokens en el cuerpo', async () => {
    const { controller, res } = build();
    const body = await controller.login({ email: 'a@b.test', password: 'x' }, json(), res);
    expect(body).toEqual({ person: PERSON });
    expect(JSON.stringify(body)).not.toMatch(/acc|ref|token/i);
    expect(res.cookie).toHaveBeenCalledWith('portal_access_token', 'acc', expect.objectContaining({ httpOnly: true, sameSite: 'lax' }));
    expect(res.cookie).toHaveBeenCalledWith('portal_refresh_token', 'ref', expect.objectContaining({ httpOnly: true, sameSite: 'lax' }));
  });

  it('CP-4561 — definir la contraseña con un enlace abre la sesión por cookie, sin tokens en el cuerpo', async () => {
    const { controller, res } = build();
    const body = await controller.setPassword({ token: 't', password: 'Clave1234' }, json(), res);
    expect(body).toEqual({ person: PERSON });
    expect(res.cookie).toHaveBeenCalledTimes(2);
  });

  it('CP-4561 — el ingreso y la renovación rechazan un pedido de otro sitio o que no es JSON, sin tocar el servicio', async () => {
    const { controller, service, res } = build();
    await expect(controller.login({ email: 'a@b.test', password: 'x' }, json({ 'sec-fetch-site': 'cross-site' }), res)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.login({ email: 'a@b.test', password: 'x' }, json({ origin: 'https://otro.example' }), res)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.login({ email: 'a@b.test', password: 'x' }, { headers: { 'content-type': 'text/plain' }, cookies: {} } as any, res)).rejects.toBeInstanceOf(UnsupportedMediaTypeException);
    await expect(controller.refresh(json({ 'sec-fetch-site': 'cross-site' }, { portal_refresh_token: 'r' }), res)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.setPassword({ token: 't', password: 'Clave1234' }, json({ 'sec-fetch-site': 'cross-site' }), res)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.login).not.toHaveBeenCalled();
    expect(service.refreshToken).not.toHaveBeenCalled();
    expect(res.cookie).not.toHaveBeenCalled();
  });

  it('CP-4562 — la renovación toma la cookie, rota las dos y responde sin tokens', async () => {
    const { controller, service, res } = build();
    const body = await controller.refresh(json({}, { portal_refresh_token: 'de-cookie' }, { refreshToken: 'del-cuerpo' }), res);
    expect(service.refreshToken).toHaveBeenCalledWith('de-cookie');
    expect(body).toEqual({ refreshed: true });
    expect(res.cookie).toHaveBeenCalledWith('portal_access_token', 'acc2', expect.any(Object));
    expect(res.cookie).toHaveBeenCalledWith('portal_refresh_token', 'ref2', expect.any(Object));
  });

  it('CP-4562 — sin cookie acepta el token del cuerpo (la web anterior) y lo canjea por cookies', async () => {
    const { controller, service, res } = build();
    await controller.refresh(json({}, {}, { refreshToken: 'viejo' }), res);
    expect(service.refreshToken).toHaveBeenCalledWith('viejo');
    expect(res.cookie).toHaveBeenCalledTimes(2);
  });

  it('CP-4562 — sin ningún token responde 401 y borra las cookies; una renovación rechazada también las borra', async () => {
    const { controller, service, res } = build();
    await expect(controller.refresh(json(), res)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(res.clearCookie).toHaveBeenCalledTimes(2);

    res.clearCookie.mockClear();
    service.refreshToken.mockRejectedValue(new UnauthorizedException({ error: 'TOKEN_REVOKED' }));
    await expect(controller.refresh(json({}, { portal_refresh_token: 'r' }), res)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(res.clearCookie).toHaveBeenCalledTimes(2);
    expect(res.cookie).not.toHaveBeenCalled();
  });

  it('CP-4562 — un error que no es de autenticación no borra la sesión', async () => {
    const { controller, service, res } = build();
    service.refreshToken.mockRejectedValue(new Error('base caída'));
    await expect(controller.refresh(json({}, { portal_refresh_token: 'r' }), res)).rejects.toThrow('base caída');
    expect(res.clearCookie).not.toHaveBeenCalled();
  });

  it('CP-4562 — salir revoca las sesiones de la persona y borra las dos cookies', async () => {
    const { controller, service, res } = build();
    await controller.logout({ user: { personId: 'p1' } } as any, res);
    expect(service.logout).toHaveBeenCalledWith('p1');
    expect(res.clearCookie).toHaveBeenCalledWith('portal_access_token', expect.any(Object));
    expect(res.clearCookie).toHaveBeenCalledWith('portal_refresh_token', expect.any(Object));
  });
});
