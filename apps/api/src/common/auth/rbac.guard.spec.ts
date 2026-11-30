import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@realfy/shared';
import { RbacGuard } from './rbac.guard';
import { ROLES_KEY } from './roles.decorator';
import { IS_PUBLIC_KEY } from './public.decorator';
import { BILLING_ROLES, MANAGEMENT_ROLES, SALES_ROLES } from './role-groups';

function ctx(user?: object): ExecutionContext {
  const handler = () => undefined;
  class Cls {}
  return {
    getHandler: () => handler,
    getClass: () => Cls,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

function guardFor(meta: Record<string, unknown>) {
  const reflector = new Reflector();
  jest.spyOn(reflector, 'getAllAndOverride').mockImplementation((key) => meta[key as string] as never);
  return new RbacGuard(reflector);
}

const user = (...roles: UserRole[]) => ({ userId: 'u1', tenantId: 't1', roles });

describe('RbacGuard con varios roles (CP-3522)', () => {
  it('CP-3522 — alcanza con que uno de los roles del usuario esté en @Roles', () => {
    const both = user(UserRole.Ventas, UserRole.Liquidaciones);
    expect(guardFor({ [ROLES_KEY]: SALES_ROLES }).canActivate(ctx(both))).toBe(true);
    expect(guardFor({ [ROLES_KEY]: BILLING_ROLES }).canActivate(ctx(both))).toBe(true);
    expect(() => guardFor({ [ROLES_KEY]: MANAGEMENT_ROLES }).canActivate(ctx(both))).toThrow(ForbiddenException);
  });

  it('CP-3522 — Lectura combinado con otro rol no resta nada', () => {
    expect(guardFor({ [ROLES_KEY]: MANAGEMENT_ROLES }).canActivate(ctx(user(UserRole.Lectura, UserRole.Gerente)))).toBe(true);
  });

  it('CP-3522 — sin roles, o con solo el campo `role` de antes, una ruta con @Roles responde 403 FORBIDDEN', () => {
    const guard = guardFor({ [ROLES_KEY]: SALES_ROLES });
    for (const u of [user(), { userId: 'u1', tenantId: 't1', role: UserRole.Admin }, undefined]) {
      let err: unknown;
      try {
        guard.canActivate(ctx(u));
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(ForbiddenException);
      expect((err as ForbiddenException).getResponse()).toMatchObject({ error: 'FORBIDDEN' });
    }
  });

  it('CP-3522 — las rutas públicas y las que no declaran @Roles no miran los roles', () => {
    expect(guardFor({ [IS_PUBLIC_KEY]: true, [ROLES_KEY]: MANAGEMENT_ROLES }).canActivate(ctx())).toBe(true);
    expect(guardFor({}).canActivate(ctx(user(UserRole.Lectura)))).toBe(true);
  });
});
