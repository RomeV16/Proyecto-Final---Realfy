import { BadRequestException } from '@nestjs/common';
import { AuthService } from './auth.service';

function build(current: { id: string } | null) {
  const refreshToken = {
    findFirst: jest.fn().mockResolvedValue(current),
    updateMany: jest.fn().mockResolvedValue({ count: 2 }),
  };
  const prisma: any = { baseClient: { refreshToken }, client: {} };
  const audit: any = { record: jest.fn().mockResolvedValue(undefined) };
  const tenantContext: any = { getIpAddress: () => '203.0.113.7' };
  const config: any = { get: (_k: string, d?: string) => d };
  const service = new AuthService(prisma, {} as any, config, tenantContext, {} as any, audit);
  return { service, refreshToken, audit };
}

describe('AuthService.revokeOtherSessions', () => {
  it('CP-4442 — revoca las demás sesiones, conserva la actual y audita la cantidad', async () => {
    const { service, refreshToken, audit } = build({ id: 'rt-actual' });
    expect(await service.revokeOtherSessions('u1', 'tok-actual')).toEqual({ revoked: 2 });
    expect(refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: 'u1', isRevoked: false, id: { not: 'rt-actual' } },
      data: { isRevoked: true },
    });
    expect(audit.record.mock.calls[0][1]).toMatchObject({ entityId: 'u1', metadata: { operation: 'sessions-revoke-others', revoked: 2 } });
  });

  it('CP-4443 — sin la sesión actual identificable no revoca nada', async () => {
    const missing = build(null);
    await expect(missing.service.revokeOtherSessions('u1', 'ajeno')).rejects.toMatchObject({ response: { error: 'CURRENT_SESSION_REQUIRED' } });
    await expect(missing.service.revokeOtherSessions('u1')).rejects.toBeInstanceOf(BadRequestException);
    expect(missing.refreshToken.updateMany).not.toHaveBeenCalled();
  });
});
