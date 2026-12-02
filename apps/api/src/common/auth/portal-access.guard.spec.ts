import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PortalAccessGuard } from './portal-access.guard';

function ctx(user: unknown) {
  return {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as any;
}

function build(kind: string | undefined, access = { inquilino: true, titular: false }) {
  const reflector = { getAllAndOverride: jest.fn().mockReturnValue(kind) } as unknown as Reflector;
  const accessFor = jest.fn().mockResolvedValue(access);
  return { guard: new PortalAccessGuard(reflector, { accessFor } as any), accessFor };
}

describe('PortalAccessGuard', () => {
  it('CP-4464 — deja pasar a quien accede a ese portal, mirando la persona y la inmobiliaria del token', async () => {
    const { guard, accessFor } = build('inquilino');
    await expect(guard.canActivate(ctx({ personId: 'p', tenantId: 't' }))).resolves.toBe(true);
    expect(accessFor).toHaveBeenCalledWith('p', 't');
  });

  it('CP-4464 — a quien no accede a ese portal le responde 403 PORTAL_ACCESS_DENIED', async () => {
    const { guard } = build('titular');
    const err = await guard.canActivate(ctx({ personId: 'p', tenantId: 't' })).catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(err.getResponse()).toMatchObject({ error: 'PORTAL_ACCESS_DENIED' });
  });

  it('CP-4464 — sin sesión del portal responde 401, y una ruta sin portal declarado no pide nada', async () => {
    const { guard, accessFor } = build('inquilino');
    await expect(guard.canActivate(ctx(undefined))).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(guard.canActivate(ctx({ personId: 'p' }))).rejects.toBeInstanceOf(UnauthorizedException);
    const open = build(undefined);
    await expect(open.guard.canActivate(ctx(undefined))).resolves.toBe(true);
    expect(accessFor).not.toHaveBeenCalled();
    expect(open.accessFor).not.toHaveBeenCalled();
  });
});
