import { UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PortalAuthService } from './portal-auth.service';

jest.mock('bcrypt');

describe('PortalAuthService', () => {
  let service: PortalAuthService;
  let prisma: any;
  let jwtService: any;
  let configService: any;
  let tenantContext: any;

  beforeEach(() => {
    prisma = {
      baseClient: {
        inquilinoCredential: {
          findFirst: jest.fn(),
          update: jest.fn(),
        },
        portalRefreshToken: {
          create: jest.fn().mockResolvedValue({}),
          update: jest.fn(),
          updateMany: jest.fn(),
          findUnique: jest.fn(),
        },
        portalInvitation: {
          findUnique: jest.fn(),
          update: jest.fn(),
        },
      },
    };

    jwtService = { sign: jest.fn().mockReturnValue('signed.jwt.token') };

    configService = {
      get: jest.fn((key: string, fallback?: string) => fallback),
    };

    tenantContext = {
      setBypassTenantFilter: jest.fn(),
    };

    service = new PortalAuthService(
      prisma,
      jwtService,
      configService,
      tenantContext,
    );
  });

  describe('login', () => {
    it('throws UnauthorizedException when no active credential exists', async () => {
      prisma.baseClient.inquilinoCredential.findFirst.mockResolvedValue(null);

      await expect(
        service.login('nobody@example.com', 'secret'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(tenantContext.setBypassTenantFilter).toHaveBeenCalledWith(false);
    });

    it('throws UnauthorizedException when the password does not match', async () => {
      prisma.baseClient.inquilinoCredential.findFirst.mockResolvedValue({
        id: 'cred-1',
        personId: 'person-1',
        tenantId: 'tenant-1',
        passwordHash: 'hash',
        person: { id: 'person-1', email: 'a@b.com', isActive: true },
      });
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);

      await expect(
        service.login('a@b.com', 'wrong'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('returns person + tokens on valid credentials', async () => {
      prisma.baseClient.inquilinoCredential.findFirst.mockResolvedValue({
        id: 'cred-1',
        personId: 'person-1',
        tenantId: 'tenant-1',
        passwordHash: 'hash',
        person: {
          id: 'person-1',
          email: 'a@b.com',
          firstName: 'Ada',
          lastName: 'Lovelace',
          isActive: true,
        },
      });
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      const result = await service.login('a@b.com', 'right');

      expect(result.person.id).toBe('person-1');
      expect(result.tokens.accessToken).toBe('signed.jwt.token');
      expect(typeof result.tokens.refreshToken).toBe('string');
      expect(prisma.baseClient.inquilinoCredential.update).toHaveBeenCalled();
      expect(prisma.baseClient.portalRefreshToken.create).toHaveBeenCalled();
    });
  });

  describe('correo del ingreso (CP-1665)', () => {
    it('compara sin distinguir mayúsculas ni espacios de los extremos', async () => {
      prisma.baseClient.inquilinoCredential.findFirst.mockResolvedValue(null);
      await service.login('  ANA@Test.COM ', 'x').catch(() => undefined);
      expect(prisma.baseClient.inquilinoCredential.findFirst.mock.calls[0][0].where.person.email).toEqual({
        equals: 'ana@test.com',
        mode: 'insensitive',
      });
    });
  });

  describe('refreshToken (CP-1660)', () => {
    const stored = (over: Record<string, unknown> = {}) => ({
      id: 'rt-1',
      token: 'tok',
      personId: 'person-1',
      tenantId: 'tenant-1',
      isRevoked: false,
      expiresAt: new Date(Date.now() + 60_000),
      person: { id: 'person-1', isActive: true },
      ...over,
    });

    it('rota el par cuando la credencial sigue activa', async () => {
      prisma.baseClient.portalRefreshToken.findUnique.mockResolvedValue(stored());
      prisma.baseClient.inquilinoCredential.findFirst.mockResolvedValue({ id: 'cred-1' });
      const tokens = await service.refreshToken('tok');
      expect(Object.keys(tokens).sort()).toEqual(['accessToken', 'refreshToken']);
      expect(prisma.baseClient.portalRefreshToken.update).toHaveBeenCalledWith({
        where: { id: 'rt-1' },
        data: { isRevoked: true },
      });
    });

    it('no renueva si la credencial se dio de baja o la persona está eliminada', async () => {
      prisma.baseClient.portalRefreshToken.findUnique.mockResolvedValue(stored());
      prisma.baseClient.inquilinoCredential.findFirst.mockResolvedValue(null);
      await expect(service.refreshToken('tok')).rejects.toMatchObject({ response: { error: 'PERSON_INACTIVE' } });
      expect(prisma.baseClient.portalRefreshToken.update).not.toHaveBeenCalled();

      prisma.baseClient.portalRefreshToken.findUnique.mockResolvedValue(stored({ person: { id: 'person-1', isActive: false } }));
      await expect(service.refreshToken('tok')).rejects.toMatchObject({ response: { error: 'PERSON_INACTIVE' } });
    });
  });

  describe('logout', () => {
    it('revokes all refresh tokens for the person', async () => {
      await service.logout('person-1');
      expect(
        prisma.baseClient.portalRefreshToken.updateMany,
      ).toHaveBeenCalledWith({
        where: { personId: 'person-1' },
        data: { isRevoked: true },
      });
    });
  });
});
