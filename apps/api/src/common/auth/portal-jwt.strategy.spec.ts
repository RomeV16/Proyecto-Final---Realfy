import { UnauthorizedException } from '@nestjs/common';
import { PortalJwtStrategy, extractPortalJwt } from './portal-jwt.strategy';

function build(credential: unknown) {
  const findFirst = jest.fn().mockResolvedValue(credential);
  const prisma: any = { baseClient: { portalCredential: { findFirst } } };
  const tenantContext: any = { setTenantId: jest.fn(), setPersonId: jest.fn(), setIsPortalRequest: jest.fn() };
  const config: any = { get: (k: string) => (k === 'JWT_SECRET' ? 'secret-for-tests' : undefined) };
  return { strategy: new PortalJwtStrategy(config, tenantContext, prisma), findFirst, tenantContext };
}

const payload = { sub: 'person-1', tenantId: 'tenant-1', type: 'portal' as const };

describe('PortalJwtStrategy.validate (CP-1664)', () => {
  it('vuelve a leer que la credencial esté activa y la persona no eliminada', async () => {
    const { strategy, findFirst, tenantContext } = build({ id: 'cred-1' });
    await expect(strategy.validate(payload)).resolves.toEqual({ personId: 'person-1', tenantId: 'tenant-1', type: 'portal' });
    expect(findFirst).toHaveBeenCalledWith({
      where: { personId: 'person-1', tenantId: 'tenant-1', isActive: true, person: { deletedAt: null } },
      select: { id: true },
    });
    expect(tenantContext.setPersonId).toHaveBeenCalledWith('person-1');
  });

  it('rechaza el token si la credencial ya no está activa, sin dejar contexto', async () => {
    const { strategy, tenantContext } = build(null);
    await expect(strategy.validate(payload)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(tenantContext.setTenantId).not.toHaveBeenCalled();
    expect(tenantContext.setPersonId).not.toHaveBeenCalled();
  });

  it('rechaza un token que no es del portal sin consultar la base', async () => {
    const { strategy, findFirst } = build({ id: 'x' });
    await expect(strategy.validate({ ...payload, type: 'staff' as any })).rejects.toBeInstanceOf(UnauthorizedException);
    expect(findFirst).not.toHaveBeenCalled();
  });
});

describe('extractPortalJwt (CP-4560)', () => {
  it('lee primero la cookie HttpOnly y, sin ella, el encabezado Bearer', () => {
    expect(extractPortalJwt({ cookies: { portal_access_token: 'de-cookie' }, headers: { authorization: 'Bearer de-header' } } as any)).toBe('de-cookie');
    expect(extractPortalJwt({ cookies: {}, headers: { authorization: 'Bearer de-header' } } as any)).toBe('de-header');
    expect(extractPortalJwt({ cookies: {}, headers: {} } as any)).toBeNull();
  });

  it('no toma la cookie del personal: son sesiones distintas', () => {
    expect(extractPortalJwt({ cookies: { access_token: 'del-personal' }, headers: {} } as any)).toBeNull();
  });
});
