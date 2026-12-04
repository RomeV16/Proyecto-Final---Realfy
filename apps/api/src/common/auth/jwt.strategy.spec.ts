import { UserRole } from '@realfy/shared';
import { JwtStrategy } from './jwt.strategy';

function build(current: unknown) {
  const findUnique = jest.fn().mockResolvedValue(current);
  const prisma: any = { baseClient: { user: { findUnique } } };
  const tenantContext: any = { setTenantId: jest.fn(), setUserId: jest.fn(), setUserRoles: jest.fn() };
  const config: any = { get: (k: string) => (k === 'JWT_SECRET' ? 'secret-for-tests' : undefined) };
  return { strategy: new JwtStrategy(config, tenantContext, prisma), findUnique, tenantContext };
}

const ACTIVE = { isActive: true, roles: [UserRole.Ventas, UserRole.Liquidaciones], tenantId: 'tenant-1' };

describe('JwtStrategy.validate: roles múltiples y tipo de token (CP-3523)', () => {
  it('CP-3523 — un token del personal deja los roles vigentes de la base, no los del token', async () => {
    const { strategy, findUnique, tenantContext } = build(ACTIVE);
    const user = await strategy.validate({ sub: 'u1', tenantId: 'tenant-1', type: 'staff', roles: [UserRole.Admin] });
    expect(user).toEqual({ userId: 'u1', tenantId: 'tenant-1', roles: [UserRole.Liquidaciones, UserRole.Ventas] });
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 'u1' },
      select: { isActive: true, roles: true, tenantId: true },
    });
    expect(tenantContext.setUserRoles).toHaveBeenCalledWith([UserRole.Liquidaciones, UserRole.Ventas]);
    expect(tenantContext.setTenantId).toHaveBeenCalledWith('tenant-1');
  });

  it('CP-3523 — un token anterior a los roles múltiples (solo `role`, sin `type`) ya no entra: los tokens duran 15 minutos y todos llevan `type`', async () => {
    const { strategy, findUnique } = build(ACTIVE);
    await expect(strategy.validate({ sub: 'u1', tenantId: 'tenant-1', role: UserRole.Ventas } as never)).resolves.toBeNull();
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('CP-3523 — un token del portal, o uno sin `type` ni `role`, no entra a las rutas del personal y no consulta la base', async () => {
    const { strategy, findUnique, tenantContext } = build(ACTIVE);
    await expect(strategy.validate({ sub: 'p1', tenantId: 'tenant-1', type: 'portal' } as never)).resolves.toBeNull();
    await expect(strategy.validate({ sub: 'p1', tenantId: 'tenant-1', type: 'portal', role: 'Admin' } as never)).resolves.toBeNull();
    await expect(strategy.validate({ sub: 'u1', tenantId: 'tenant-1' } as never)).resolves.toBeNull();
    await expect(strategy.validate({ sub: 'u1', tenantId: 'tenant-1', type: 'otro', roles: ['Admin'] } as never)).resolves.toBeNull();
    expect(findUnique).not.toHaveBeenCalled();
    expect(tenantContext.setUserRoles).not.toHaveBeenCalled();
  });

  it('CP-3523 — un usuario desactivado, de otra inmobiliaria o sin ningún rol queda afuera', async () => {
    for (const current of [
      null,
      { ...ACTIVE, isActive: false },
      { ...ACTIVE, tenantId: 'tenant-2' },
      { ...ACTIVE, roles: [] },
    ]) {
      const { strategy, tenantContext } = build(current);
      await expect(strategy.validate({ sub: 'u1', tenantId: 'tenant-1', type: 'staff', roles: [UserRole.Admin] })).resolves.toBeNull();
      expect(tenantContext.setUserRoles).not.toHaveBeenCalled();
    }
  });
});
