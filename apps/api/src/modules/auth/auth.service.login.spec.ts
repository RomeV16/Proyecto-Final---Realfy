import { UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { hashRefreshToken } from '../../common/auth/refresh-token-hash';

jest.mock('bcrypt');

function build(users: unknown[]) {
  const findMany = jest.fn().mockResolvedValue(users);
  const prisma: any = {
    client: { user: { findMany } },
    baseClient: { user: { update: jest.fn() }, refreshToken: { create: jest.fn().mockResolvedValue({}) } },
  };
  const jwt: any = { sign: jest.fn().mockReturnValue('jwt') };
  const config: any = { get: jest.fn((_k: string, d?: string) => d) };
  const tenantContext: any = { setBypassTenantFilter: jest.fn() };
  return { service: new AuthService(prisma, jwt, config, tenantContext, {} as any, {} as any, {} as any, {} as any), findMany, prisma };
}

const user = (id: string, createdAt: string) => ({
  id,
  createdAt: new Date(createdAt),
  email: 'dup@x.test',
  passwordHash: `hash-${id}`,
  tenantId: `t-${id}`,
  role: 'Admin',
  roles: ['Admin'],
  firstName: 'A',
  lastName: 'B',
});

describe('AuthService.login (CP-1671, CP-1673, CP-1679)', () => {
  beforeEach(() => (bcrypt.compare as jest.Mock).mockReset());

  it('CP-1671: compara el correo escapando los comodines', async () => {
    const { service, findMany } = build([]);
    await service.login('%@x.test', 'x').catch(() => undefined);
    expect(findMany.mock.calls[0][0].where.email).toEqual({ equals: '\\%@x.test', mode: 'insensitive' });
  });

  it('CP-1673: con dos cuentas con el mismo correo entra a la más antigua', async () => {
    const { service } = build([user('nueva', '2026-01-01'), user('vieja', '2025-01-01')]);
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);
    const res = await service.login('dup@x.test', 'x');
    expect(res.user.id).toBe('vieja');
    expect((bcrypt.compare as jest.Mock).mock.calls[0][1]).toBe('hash-vieja');
  });

  it('CP-1679: si la cuenta no existe igual compara la contraseña, contra un hash fijo', async () => {
    const { service } = build([]);
    (bcrypt.compare as jest.Mock).mockResolvedValue(false);
    await expect(service.login('nadie@x.test', 'secreto')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(bcrypt.compare).toHaveBeenCalledTimes(1);
    expect((bcrypt.compare as jest.Mock).mock.calls[0][0]).toBe('secreto');
    expect((bcrypt.compare as jest.Mock).mock.calls[0][1]).toMatch(/^\$2b\$12\$/);
  });

  it('CP-4555 — el token de renovación se guarda hasheado: la base nunca ve el valor que recibe el cliente', async () => {
    const { service, prisma } = build([user('vieja', '2025-01-01')]);
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);
    const res = await service.login('dup@x.test', 'x');
    const saved = prisma.baseClient.refreshToken.create.mock.calls[0][0].data.token;
    expect(saved).toMatch(/^[0-9a-f]{64}$/);
    expect(saved).toBe(hashRefreshToken(res.tokens.refreshToken));
    expect(saved).not.toBe(res.tokens.refreshToken);
  });
});
