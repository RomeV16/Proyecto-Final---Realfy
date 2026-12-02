import { UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PortalAuthService, PORTAL_REFRESH_GRACE_MS } from './portal-auth.service';
import { hashRefreshToken } from '../../common/auth/refresh-token-hash';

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
        portalCredential: {
          findFirst: jest.fn(),
          update: jest.fn(),
        },
        portalRefreshToken: {
          create: jest.fn().mockResolvedValue({}),
          update: jest.fn(),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findUnique: jest.fn(),
          findFirst: jest.fn().mockResolvedValue(null),
        },
        $transaction: jest.fn(async (fn: any) => fn(prisma.baseClient)),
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
      prisma.baseClient.portalCredential.findFirst.mockResolvedValue(null);

      await expect(
        service.login('nobody@example.com', 'secret'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(tenantContext.setBypassTenantFilter).toHaveBeenCalledWith(false);
    });

    it('throws UnauthorizedException when the password does not match', async () => {
      prisma.baseClient.portalCredential.findFirst.mockResolvedValue({
        id: 'cred-1',
        createdAt: new Date(),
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
      prisma.baseClient.portalCredential.findFirst.mockResolvedValue({
        id: 'cred-1',
        createdAt: new Date(),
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
      expect(prisma.baseClient.portalCredential.update).toHaveBeenCalled();
      expect(prisma.baseClient.portalRefreshToken.create).toHaveBeenCalled();
    });
  });

  describe('persona eliminada (CP-1737)', () => {
    it('el ingreso solo busca credenciales de personas no eliminadas', async () => {
      await service.login('a@b.com', 'x').catch(() => undefined);
      expect(prisma.baseClient.portalCredential.findFirst.mock.calls[0][0].where.person.deletedAt).toBeNull();
    });
  });

  describe('correo del ingreso (CP-1665, CP-4451)', () => {
    it('CP-4451 — busca por el correo de acceso de la credencial (`loginEmail`, en minúsculas y sin espacios), no por el de la ficha', async () => {
      await service.login('  ANA@Test.COM ', 'x').catch(() => undefined);
      const where = prisma.baseClient.portalCredential.findFirst.mock.calls[0][0].where;
      expect(where.loginEmail).toBe('ana@test.com');
      expect(where.isActive).toBe(true);
      expect(where.person.email).toBeUndefined();
    });

    it('CP-1671 — `_` y `%` del correo son literales: la comparación es exacta, sin comodines', async () => {
      await service.login('%@x.test', 'x').catch(() => undefined);
      await service.login('a_b@x.test', 'x').catch(() => undefined);
      const emails = prisma.baseClient.portalCredential.findFirst.mock.calls.map((c: any) => c[0].where.loginEmail);
      expect(emails).toEqual(['%@x.test', 'a_b@x.test']);
    });

    it('CP-1679: sin credencial compara contra un hash fijo para no revelar por el tiempo si el correo existe', async () => {
      (bcrypt.compare as jest.Mock).mockClear();
      await service.login('nadie@x.test', 'secreto').catch(() => undefined);
      expect(bcrypt.compare).toHaveBeenCalledTimes(1);
      expect((bcrypt.compare as jest.Mock).mock.calls[0][0]).toBe('secreto');
      expect((bcrypt.compare as jest.Mock).mock.calls[0][1]).toMatch(/^\$2b\$12\$/);
    });
  });

  describe('refreshToken (CP-1660, CP-1676)', () => {
    const stored = (over: Record<string, unknown> = {}) => ({
      id: 'rt-1',
      token: 'tok',
      personId: 'person-1',
      tenantId: 'tenant-1',
      isRevoked: false,
      createdAt: new Date(Date.now() - 3600_000),
      expiresAt: new Date(Date.now() + 60_000),
      person: { id: 'person-1', isActive: true },
      ...over,
    });
    const rotatedAgo = (ageMs: number) => ({ isRevoked: true, rotatedAt: new Date(Date.now() - ageMs) });

    it('rota el par, en una transacción, cuando la credencial sigue activa', async () => {
      prisma.baseClient.portalRefreshToken.findUnique.mockResolvedValue(stored());
      prisma.baseClient.portalCredential.findFirst.mockResolvedValue({ id: 'cred-1' });
      const tokens = await service.refreshToken('tok');
      expect(Object.keys(tokens).sort()).toEqual(['accessToken', 'refreshToken']);
      expect(prisma.baseClient.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.baseClient.portalRefreshToken.updateMany).toHaveBeenCalledWith({
        where: { id: 'rt-1', isRevoked: false },
        data: { isRevoked: true, rotatedAt: expect.any(Date) },
      });
      expect(prisma.baseClient.portalRefreshToken.create).toHaveBeenCalledTimes(1);
    });

    it('no renueva si la credencial se dio de baja o la persona está eliminada', async () => {
      prisma.baseClient.portalRefreshToken.findUnique.mockResolvedValue(stored());
      prisma.baseClient.portalCredential.findFirst.mockResolvedValue(null);
      await expect(service.refreshToken('tok')).rejects.toMatchObject({ response: { error: 'PERSON_INACTIVE' } });
      expect(prisma.baseClient.$transaction).not.toHaveBeenCalled();

      prisma.baseClient.portalRefreshToken.findUnique.mockResolvedValue(stored({ person: { id: 'person-1', isActive: false, deletedAt: new Date('2026-11-01') } }));
      await expect(service.refreshToken('tok')).rejects.toMatchObject({ response: { error: 'PERSON_INACTIVE' } });
    });

    it('CP-4554 — busca el token por su hash y guarda solo el hash del que emite (el valor en claro no se persiste)', async () => {
      prisma.baseClient.portalRefreshToken.findUnique.mockResolvedValue(stored());
      prisma.baseClient.portalCredential.findFirst.mockResolvedValue({ id: 'cred-1' });
      const tokens = await service.refreshToken('tok');
      expect(prisma.baseClient.portalRefreshToken.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { token: hashRefreshToken('tok') } }),
      );
      const saved = prisma.baseClient.portalRefreshToken.create.mock.calls[0][0].data.token;
      expect(saved).toMatch(/^[0-9a-f]{64}$/);
      expect(saved).toBe(hashRefreshToken(tokens.refreshToken));
      expect(saved).not.toBe(tokens.refreshToken);
    });

    it('un token que otro pedido acaba de rotar (carrera) devuelve un par propio en vez de revocar todo', async () => {
      // La copia del perdedor es anterior a la rotación; al releer la fila ya trae `rotatedAt`.
      prisma.baseClient.portalRefreshToken.findUnique
        .mockResolvedValueOnce(stored())
        .mockResolvedValueOnce({ rotatedAt: new Date(Date.now() - 500) });
      prisma.baseClient.portalCredential.findFirst.mockResolvedValue({ id: 'cred-1' });
      prisma.baseClient.portalRefreshToken.updateMany
        .mockResolvedValueOnce({ count: 0 }) // pierde el reclamo de la rotación
        .mockResolvedValueOnce({ count: 1 }); // gana el reclamo de la gracia
      const tokens = await service.refreshToken('tok');
      expect(tokens.refreshToken).toMatch(/^[0-9a-f-]{36}$/);
      expect(tokens.accessToken).toBe('signed.jwt.token');
      expect(prisma.baseClient.portalRefreshToken.create.mock.calls[0][0].data.token).toBe(hashRefreshToken(tokens.refreshToken));
      expect(prisma.baseClient.portalRefreshToken.updateMany).toHaveBeenLastCalledWith({
        where: { id: 'rt-1', graceUsedAt: null },
        data: { graceUsedAt: expect.any(Date) },
      });
    });

    it('CP-4556 — un token rotado hace menos de la ventana recibe un par nuevo una sola vez, sin revocar nada', async () => {
      prisma.baseClient.portalRefreshToken.findUnique.mockResolvedValue(stored(rotatedAgo(PORTAL_REFRESH_GRACE_MS - 1_000)));
      prisma.baseClient.portalCredential.findFirst.mockResolvedValue({ id: 'cred-1' });
      const tokens = await service.refreshToken('tok');
      expect(prisma.baseClient.portalRefreshToken.create.mock.calls[0][0].data.token).toBe(hashRefreshToken(tokens.refreshToken));
      expect(prisma.baseClient.portalRefreshToken.updateMany).toHaveBeenCalledTimes(1);
      expect(prisma.baseClient.portalRefreshToken.updateMany).toHaveBeenCalledWith({
        where: { id: 'rt-1', graceUsedAt: null },
        data: { graceUsedAt: expect.any(Date) },
      });
    });

    it('CP-4557 — la gracia ya usada de ese token no se repite: la segunda presentación revoca la familia', async () => {
      prisma.baseClient.portalRefreshToken.findUnique.mockResolvedValue(stored(rotatedAgo(1_000)));
      prisma.baseClient.portalCredential.findFirst.mockResolvedValue({ id: 'cred-1' });
      prisma.baseClient.portalRefreshToken.updateMany.mockResolvedValueOnce({ count: 0 }); // graceUsedAt ya no es null
      await expect(service.refreshToken('tok')).rejects.toMatchObject({ response: { error: 'TOKEN_REVOKED' } });
      expect(prisma.baseClient.portalRefreshToken.create).not.toHaveBeenCalled();
      expect(prisma.baseClient.portalRefreshToken.updateMany).toHaveBeenCalledWith({
        where: { personId: 'person-1', isRevoked: false },
        data: { isRevoked: true, expiresAt: expect.any(Date) },
      });
    });

    it('CP-4557 — fuera de la ventana de ese token, o sin `rotatedAt`, la reutilización revoca todos los tokens de la persona', async () => {
      prisma.baseClient.portalRefreshToken.findUnique.mockResolvedValue(stored(rotatedAgo(PORTAL_REFRESH_GRACE_MS + 5_000)));
      await expect(service.refreshToken('tok')).rejects.toMatchObject({ response: { error: 'TOKEN_REVOKED' } });
      expect(prisma.baseClient.portalRefreshToken.updateMany).toHaveBeenCalledWith({
        where: { personId: 'person-1', isRevoked: false },
        data: { isRevoked: true, expiresAt: expect.any(Date) },
      });
      expect(prisma.baseClient.portalRefreshToken.updateMany).not.toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'rt-1', graceUsedAt: null } }),
      );

      prisma.baseClient.portalRefreshToken.updateMany.mockClear();
      prisma.baseClient.portalRefreshToken.findUnique.mockResolvedValue(stored({ isRevoked: true, rotatedAt: null }));
      await expect(service.refreshToken('tok')).rejects.toMatchObject({ response: { error: 'TOKEN_REVOKED' } });
      // Las vivas se revocan y todas vencen: dos escrituras.
      expect(prisma.baseClient.portalRefreshToken.updateMany).toHaveBeenCalledTimes(2);
    });

    it('CP-3005 — un token revocado en bloque (vencido) no tiene gracia: 401 sin cortar la sesión nueva', async () => {
      prisma.baseClient.portalRefreshToken.findUnique.mockResolvedValue(stored({ isRevoked: true, rotatedAt: new Date(), expiresAt: new Date(Date.now() - 1_000) }));
      prisma.baseClient.portalRefreshToken.updateMany.mockClear();
      await expect(service.refreshToken('tok')).rejects.toMatchObject({ response: { error: 'TOKEN_REVOKED' } });
      expect(prisma.baseClient.portalRefreshToken.updateMany).not.toHaveBeenCalled();
    });

    it('dentro de la ventana, una credencial dada de baja tampoco recibe el par', async () => {
      prisma.baseClient.portalRefreshToken.findUnique.mockResolvedValue(stored(rotatedAgo(1_000)));
      prisma.baseClient.portalCredential.findFirst.mockResolvedValue(null);
      await expect(service.refreshToken('tok')).rejects.toMatchObject({ response: { error: 'PERSON_INACTIVE' } });
    });
  });

  describe('logout', () => {
    it('revokes all refresh tokens for the person', async () => {
      await service.logout('person-1');
      expect(
        prisma.baseClient.portalRefreshToken.updateMany,
      ).toHaveBeenCalledWith({
        where: { personId: 'person-1', isRevoked: false },
        data: { isRevoked: true, expiresAt: expect.any(Date) },
      });
    });
  });
});
