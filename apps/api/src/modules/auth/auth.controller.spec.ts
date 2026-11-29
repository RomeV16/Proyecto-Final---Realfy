import { Test, TestingModule } from '@nestjs/testing';
import { UnauthorizedException, ConflictException } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PasswordResetService } from './password-reset.service';

// ─── Fixture helpers ──────────────────────────────────────────────────────────

const MOCK_TOKENS = {
  accessToken: 'access-jwt-token',
  refreshToken: 'refresh-jwt-token',
};

const MOCK_USER = {
  id: 'u0000000-0000-0000-0000-000000000001',
  email: 'test@example.com',
  firstName: 'Test',
  lastName: 'User',
};

function buildMockRes() {
  return {
    cookie: jest.fn(),
    clearCookie: jest.fn(),
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
  } as any;
}

function buildMockReq(overrides: Record<string, any> = {}) {
  return {
    cookies: {},
    body: {},
    user: { userId: MOCK_USER.id },
    ...overrides,
  } as any;
}

function buildMocks() {
  const authService = {
    register: jest.fn().mockResolvedValue({ user: MOCK_USER, tokens: MOCK_TOKENS }),
    login: jest.fn().mockResolvedValue({ user: MOCK_USER, tokens: MOCK_TOKENS }),
    refreshToken: jest.fn().mockResolvedValue(MOCK_TOKENS),
    logout: jest.fn().mockResolvedValue(undefined),
    changePassword: jest.fn().mockResolvedValue(undefined),
  };
  const passwordReset = {
    requestByEmail: jest.fn().mockResolvedValue(undefined),
    confirm: jest.fn().mockResolvedValue(undefined),
  };
  return { authService, passwordReset };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('AuthController', () => {
  let controller: AuthController;
  let mocks: ReturnType<typeof buildMocks>;

  beforeEach(async () => {
    mocks = buildMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: mocks.authService },
        { provide: PasswordResetService, useValue: mocks.passwordReset },
      ],
    }).compile();

    controller = module.get<AuthController>(AuthController);
  });

  // ─── Register ─────────────────────────────────────────────────────────────

  describe('POST /auth/register', () => {
    const VALID_BODY = {
      email: 'new@example.com',
      password: 'secret123',
      firstName: 'Jane',
      lastName: 'Doe',
    };

    it('returns user + tokens on happy path', async () => {
      const res = buildMockRes();
      const result = await controller.register(VALID_BODY as any, res);
      expect(result).toMatchObject({ user: { email: 'test@example.com' }, tokens: MOCK_TOKENS });
      expect(mocks.authService.register).toHaveBeenCalledWith(
        VALID_BODY.email,
        VALID_BODY.password,
        VALID_BODY.firstName,
        VALID_BODY.lastName,
      );
    });

    it('sets httpOnly access_token and refresh_token cookies', async () => {
      const res = buildMockRes();
      await controller.register(VALID_BODY as any, res);
      expect(res.cookie).toHaveBeenCalledWith('access_token', MOCK_TOKENS.accessToken, expect.objectContaining({ httpOnly: true }));
      expect(res.cookie).toHaveBeenCalledWith('refresh_token', MOCK_TOKENS.refreshToken, expect.objectContaining({ httpOnly: true }));
    });

    it('propagates ConflictException from service when email exists', async () => {
      mocks.authService.register.mockRejectedValueOnce(new ConflictException('Email already registered'));
      const res = buildMockRes();
      await expect(controller.register(VALID_BODY as any, res)).rejects.toThrow(ConflictException);
    });
  });

  // ─── Login ────────────────────────────────────────────────────────────────

  describe('POST /auth/login', () => {
    const VALID_BODY = { email: 'test@example.com', password: 'secret123' };

    it('returns user + tokens on valid credentials', async () => {
      const res = buildMockRes();
      const result = await controller.login(VALID_BODY as any, res);
      expect(result).toMatchObject({ tokens: MOCK_TOKENS });
      expect(mocks.authService.login).toHaveBeenCalledWith(VALID_BODY.email, VALID_BODY.password);
    });

    it('sets cookies on successful login', async () => {
      const res = buildMockRes();
      await controller.login(VALID_BODY as any, res);
      expect(res.cookie).toHaveBeenCalledTimes(2);
    });

    it('propagates UnauthorizedException on bad credentials', async () => {
      mocks.authService.login.mockRejectedValueOnce(new UnauthorizedException('Invalid credentials'));
      const res = buildMockRes();
      await expect(controller.login(VALID_BODY as any, res)).rejects.toThrow(UnauthorizedException);
    });
  });

  // ─── Refresh ──────────────────────────────────────────────────────────────

  describe('POST /auth/refresh', () => {
    it('returns new tokens when refresh_token cookie present', async () => {
      const req = buildMockReq({ cookies: { refresh_token: 'old-refresh' } });
      const res = buildMockRes();
      const result = await controller.refresh(req, res);
      expect(result).toMatchObject({ tokens: MOCK_TOKENS });
      expect(mocks.authService.refreshToken).toHaveBeenCalledWith('old-refresh');
    });

    it('returns 401 when no refresh token provided', async () => {
      const req = buildMockReq({ cookies: {}, body: {} });
      const res = buildMockRes();
      const result = await controller.refresh(req, res);
      expect(result).toBeUndefined();
      expect(res.status).toHaveBeenCalledWith(401);
    });

    it('sets new cookies on successful refresh', async () => {
      const req = buildMockReq({ cookies: { refresh_token: 'old-refresh' } });
      const res = buildMockRes();
      await controller.refresh(req, res);
      expect(res.cookie).toHaveBeenCalledWith('access_token', MOCK_TOKENS.accessToken, expect.objectContaining({ httpOnly: true }));
    });
  });

  // ─── Logout ───────────────────────────────────────────────────────────────

  describe('POST /auth/logout', () => {
    it('calls authService.logout with userId and clears cookies', async () => {
      const req = buildMockReq({ user: { userId: MOCK_USER.id } });
      const res = buildMockRes();
      const result = await controller.logout(req, res);
      expect(mocks.authService.logout).toHaveBeenCalledWith(MOCK_USER.id);
      expect(res.clearCookie).toHaveBeenCalledWith('access_token', expect.anything());
      expect(res.clearCookie).toHaveBeenCalledWith('refresh_token', expect.anything());
      expect(result).toMatchObject({ message: 'Logged out successfully' });
    });

    it('CP-2234 — borra las cookies con el mismo domain con que se crearon (COOKIE_DOMAIN)', async () => {
      const previous = process.env.COOKIE_DOMAIN;
      process.env.COOKIE_DOMAIN = '.realfy.test';
      try {
        let ControllerWithDomain: typeof AuthController | undefined;
        jest.isolateModules(() => {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          ControllerWithDomain = require('./auth.controller').AuthController;
        });
        const controllerWithDomain = new ControllerWithDomain!(mocks.authService as never, mocks.passwordReset as never);
        const res = buildMockRes();
        await controllerWithDomain.logout(buildMockReq({ user: { userId: MOCK_USER.id } }), res);
        expect(res.clearCookie).toHaveBeenCalledWith('access_token', { path: '/', domain: '.realfy.test' });
        expect(res.clearCookie).toHaveBeenCalledWith('refresh_token', { path: '/', domain: '.realfy.test' });
      } finally {
        if (previous === undefined) delete process.env.COOKIE_DOMAIN;
        else process.env.COOKIE_DOMAIN = previous;
      }
    });
  });
  // ─── Contraseña ───────────────────────────────────────────────────────────

  describe('POST /auth/change-password', () => {
    it('cambia la contraseña conservando la sesión actual', async () => {
      const req = buildMockReq({ cookies: { refresh_token: 'keep-me' } });
      await controller.changePassword(req, { currentPassword: 'a', newPassword: 'b' });
      expect(mocks.authService.changePassword).toHaveBeenCalledWith(
        MOCK_USER.id,
        { currentPassword: 'a', newPassword: 'b' },
        'keep-me',
      );
    });

    it('sin cookie usa el refresh token del cuerpo si viene', async () => {
      const req = buildMockReq({ body: { refreshToken: 'from-body' } });
      await controller.changePassword(req, {});
      expect(mocks.authService.changePassword).toHaveBeenCalledWith(MOCK_USER.id, {}, 'from-body');
    });
  });

  describe('POST /auth/password-reset', () => {
    it('el pedido responde un mensaje neutro', async () => {
      const result = await controller.requestPasswordReset({ email: 'x@example.com' });
      expect(mocks.passwordReset.requestByEmail).toHaveBeenCalledWith({ email: 'x@example.com' });
      expect(result).toEqual({ message: expect.any(String) });
    });

    it('la confirmación delega en el servicio', async () => {
      await controller.confirmPasswordReset({ token: 't', newPassword: 'p' });
      expect(mocks.passwordReset.confirm).toHaveBeenCalledWith({ token: 't', newPassword: 'p' });
    });
  });
});
