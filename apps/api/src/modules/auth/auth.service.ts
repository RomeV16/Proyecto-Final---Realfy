import { lockEmail } from '../../common/auth/email-lock';
import { releaseStaleUnverifiedRegistrations, UNVERIFIED_RESERVATION_DAYS } from '../../common/auth/unverified-registration';
import { AccessLinksService } from '../../common/access/access-links.service';
import { CommonEmailService } from '../../common/email/common-email.service';
import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  ConflictException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { parseOrThrow } from '../../common/validation/zod';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import { cancelEmailChangeMessages, revokeOpenEmailChangesTx } from '../../common/access/email-change-revocation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { ChangePasswordSchema, UserRole, primaryUserRole, sortUserRoles } from '@realfy/shared';
import { JwtPayload } from '../../common/auth/jwt.strategy';
import { AuditService } from '../../common/audit/audit.service';
import { PipelinesService } from '../pipelines/pipelines.service';
import { normalizeLoginEmail, pickOldestAccount, sameEmail } from '../../common/auth/login-email';
import { TIMING_EQUALIZER_HASH } from '../../common/auth/timing-hash';
import { hashRefreshToken } from '../../common/auth/refresh-token-hash';
import { claimSlugOrConflict, isSlugUniqueViolation, registrationSlug } from '../tenants/tenant-slug';
import { seedDefaultContractTemplates } from '../contract-templates/seed-default-templates';

/** Nombre con que nace la inmobiliaria registrada. */
const DEFAULT_TENANT_NAME = 'Mi inmobiliaria';
/** Intentos de generar un identificador libre al registrar. */
const SLUG_ATTEMPTS = 5;

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

/** Los roles de un usuario como los devuelven el login y `/auth/me`: todos en orden de prioridad y el principal. */
function staffRoles(roles: readonly string[]): { roles: UserRole[]; role: UserRole } {
  const sorted = sortUserRoles(roles);
  return { roles: sorted, role: primaryUserRole(sorted) ?? UserRole.Lectura };
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly bcryptRounds = 12;
  private readonly accessTokenExpiry: string;
  private readonly refreshTokenDays: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly tenantContext: TenantContextService,
    private readonly pipelinesService: PipelinesService,
    private readonly audit: AuditService,
    private readonly access: AccessLinksService,
    private readonly mail: CommonEmailService,
  ) {
    this.accessTokenExpiry = this.configService.get('JWT_ACCESS_EXPIRY', '15m');
    this.refreshTokenDays = parseInt(
      this.configService.get('JWT_REFRESH_DAYS', '7'),
      10,
    );
  }

  /**
   * Register a new user + auto-provision a tenant.
   * Bypasses tenant filter since no tenant exists yet.
   */
  async register(
    email: string,
    password: string,
    firstName: string,
    lastName: string,
  ): Promise<{ user: any; tokens?: AuthTokens; emailVerificationPending?: boolean; emailQueued?: boolean }> {
    // Bypass tenant filter — we're creating a new tenant
    this.tenantContext.setBypassTenantFilter(true);

    try {
      // Check if email already exists globally (not tenant-scoped for registration). Un registro sin verificar de hace
      // más de `UNVERIFIED_RESERVATION_DAYS` días no reserva la dirección: se libera dentro de la transacción.
      const staleBefore = new Date(Date.now() - UNVERIFIED_RESERVATION_DAYS * 24 * 60 * 60 * 1000);
      const existingUser = await this.prisma.client.user.findFirst({
        where: { email: sameEmail(email), OR: [{ emailVerificationPending: false }, { createdAt: { gte: staleBefore } }] },
      });

      if (existingUser) {
        throw new ConflictException({
          error: 'EMAIL_EXISTS',
          message: 'An account with this email already exists',
        });
      }

      const passwordHash = await bcrypt.hash(password, this.bcryptRounds);

      // El nombre arranca neutro: lo edita la inmobiliaria en Configuración y no expone a quien se registró.
      const tenantName = DEFAULT_TENANT_NAME;

      // Create tenant + admin user + default pipelines in a transaction. El identificador del micrositio lleva un
      // sufijo aleatorio (no se puede adivinar) y, si choca con uno usado, se vuelve a intentar con otro.
      let result: { tenant: any; user: any } | null = null;
      const preVerified = this.skipsVerification();
      for (let attempt = 0; attempt < SLUG_ATTEMPTS && !result; attempt++) {
        try {
          result = await this.prisma.baseClient.$transaction(async (tx: any) => {
            // Mismo cerrojo que la activación de una invitación: dos altas del mismo correo se turnan.
            await lockEmail(tx, normalizeLoginEmail(email));
            await releaseStaleUnverifiedRegistrations(tx, normalizeLoginEmail(email));
            const taken = await tx.user.findFirst({ where: { email: sameEmail(email) }, select: { id: true } });
            if (taken) {
              throw new ConflictException({
                error: 'EMAIL_EXISTS',
                message: 'An account with this email already exists',
              });
            }
            const slug = registrationSlug(tenantName);
            const tenant = await tx.tenant.create({
              data: {
                name: tenantName,
                slug,
                // Sin CUIT hasta que la inmobiliaria lo carga en Configuración: no se inventa uno.
                province: 'CABA',
              },
            });
            await claimSlugOrConflict(tx, tenant.id, slug);

            const user = await tx.user.create({
              data: {
                email: normalizeLoginEmail(email),
                passwordHash,
                firstName,
                lastName,
                roles: [UserRole.Admin],
                tenantId: tenant.id,
                // El registro es público: nadie probó que el correo es de quien lo escribió. La cuenta no ingresa hasta que
                // su dueño abra el enlace que le llega (solo en desarrollo y pruebas, sin servicio de correo, nace verificada).
                emailVerificationPending: !preVerified,
                emailVerifiedAt: preVerified ? new Date() : null,
              },
            });

            // Seed default pipelines (Alquiler + Venta) for the new tenant
            await this.pipelinesService.seedDefaults(tenant.id, tx);
            // Y las plantillas de contrato predeterminadas, para generar contratos desde el primer día.
            await seedDefaultContractTemplates(tx, tenant.id);

            return { tenant, user };
          });
        } catch (err) {
          const slugCollision =
            isSlugUniqueViolation(err) ||
            (err instanceof ConflictException && (err.getResponse() as { error?: string }).error === 'SLUG_ALREADY_TAKEN');
          if (!slugCollision) throw err;
        }
      }
      if (!result) {
        throw new ConflictException({ error: 'SLUG_ALREADY_TAKEN', message: 'Could not generate a free slug' });
      }

      this.logger.log(
        `User registered: userId=${result.user.id} tenantId=${result.tenant.id} verificationPending=${!preVerified}`,
      );

      if (!preVerified) {
        // La cuenta ya quedó creada: si el correo no sale, se puede reenviar desde la pantalla de ingreso. Usa el presupuesto
        // de los pedidos públicos (no el de las invitaciones): un registro anónimo no deja sin cupo a ninguna inmobiliaria.
        let emailQueued = false;
        // La bandeja de salida es de la inmobiliaria nueva: el envío corre con su contexto, sin el atajo del registro.
        this.tenantContext.setBypassTenantFilter(false);
        try {
          emailQueued = await this.access.startVerification(
            { tenantId: result.tenant.id, userId: result.user.id, email: result.user.email, actorId: null },
            { sendKind: 'reset' },
          );
        } catch (err) {
          this.logger.warn(`Registration verification link not sent: userId=${result.user.id} error=${(err as Error).message}`);
        }
        return {
          user: {
            id: result.user.id,
            email: result.user.email,
            firstName: result.user.firstName,
            lastName: result.user.lastName,
            ...staffRoles(result.user.roles),
            tenantId: result.tenant.id,
            locale: result.user.locale ?? 'es',
          },
          emailVerificationPending: true,
          emailQueued,
        };
      }

      const tokens = await this.generateTokens(result.user.id, result.tenant.id, result.user.roles);

      return {
        user: {
          id: result.user.id,
          email: result.user.email,
          firstName: result.user.firstName,
          lastName: result.user.lastName,
          ...staffRoles(result.user.roles),
          tenantId: result.tenant.id,
          locale: result.user.locale ?? 'es',
        },
        tokens,
      };
    } finally {
      this.tenantContext.setBypassTenantFilter(false);
    }
  }

  /**
   * Solo en desarrollo, pruebas y staging, y solo sin servicio de correo, una cuenta registrada nace verificada: no hay
   * dónde mandar el enlace. En producción (o con el valor sin fijar) la verificación se exige siempre.
   */
  private skipsVerification(): boolean {
    return ['test', 'development', 'staging'].includes(process.env.NODE_ENV ?? '') && !this.mail.isConfigured();
  }

  /**
   * Login with email + password.
   * Bypasses tenant filter since user hasn't been authenticated yet.
   */
  async login(
    email: string,
    password: string,
  ): Promise<{ user: any; tokens: AuthTokens }> {
    this.tenantContext.setBypassTenantFilter(true);

    try {
      const matches = await this.prisma.client.user.findMany({
        where: { email: sameEmail(email), isActive: true },
        take: 5,
      });
      const user = pickOldestAccount(matches, this.logger, 'Login');

      if (!user) {
        // Misma cantidad de trabajo que con una cuenta real: el tiempo no revela si el correo existe.
        await bcrypt.compare(password, TIMING_EQUALIZER_HASH);
        this.logger.warn('Login failed: no active user for the given email');
        throw new UnauthorizedException({
          error: 'INVALID_CREDENTIALS',
          message: 'Invalid email or password',
        });
      }

      const passwordValid = await bcrypt.compare(password, user.passwordHash);
      if (!passwordValid) {
        this.logger.warn(
          `Login failed: bad password for userId=${user.id}`,
        );
        throw new UnauthorizedException({
          error: 'INVALID_CREDENTIALS',
          message: 'Invalid email or password',
        });
      }

      // La cuenta se creó con un enlace copiado a mano: no entra hasta que su dueño pruebe que controla el correo. Se dice
      // recién con la contraseña correcta, así el mensaje no revela qué correos tienen cuenta.
      if (user.emailVerificationPending) {
        this.logger.warn(`Login refused, email not verified: userId=${user.id}`);
        throw new ForbiddenException({
          error: 'EMAIL_NOT_VERIFIED',
          message: 'Verify your email to sign in: open the link we sent to your address',
        });
      }

      // Update last login
      await this.prisma.baseClient.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
      });

      const tokens = await this.generateTokens(user.id, user.tenantId, user.roles);

      this.logger.log(
        `Login success: userId=${user.id} tenantId=${user.tenantId}`,
      );

      return {
        user: {
          id: user.id,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          ...staffRoles(user.roles),
          tenantId: user.tenantId,
          locale: user.locale ?? 'es',
        },
        tokens,
      };
    } finally {
      this.tenantContext.setBypassTenantFilter(false);
    }
  }

  /**
   * Abre la sesión de un usuario recién activado (el enlace de acceso lo identificó: no hay contraseña que comparar).
   */
  async startSession(userId: string): Promise<{ user: any; tokens: AuthTokens }> {
    const user = await this.prisma.baseClient.user.update({
      where: { id: userId },
      data: { lastLoginAt: new Date() },
    });
    const tokens = await this.generateTokens(user.id, user.tenantId, user.roles);
    this.logger.log(`Session started from an access link: userId=${user.id} tenantId=${user.tenantId}`);
    return {
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        ...staffRoles(user.roles),
        tenantId: user.tenantId,
      },
      tokens,
    };
  }

  /**
   * Refresh tokens. Rotates the refresh token — old one is revoked.
   */
  async refreshToken(token: string): Promise<AuthTokens> {
    this.tenantContext.setBypassTenantFilter(true);

    try {
      const storedToken = await this.prisma.baseClient.refreshToken.findUnique({
        where: { token: hashRefreshToken(token) },
        include: { user: true },
      });

      if (!storedToken) {
        throw new UnauthorizedException({
          error: 'TOKEN_INVALID',
          message: 'Refresh token not found',
        });
      }

      if (storedToken.isRevoked) {
        // Potential token theft — revoke ALL tokens for this user
        this.logger.warn(
          `Revoked refresh token reuse detected: userId=${storedToken.userId} tokenId=${storedToken.id}`,
        );
        await this.prisma.baseClient.refreshToken.updateMany({
          where: { userId: storedToken.userId },
          data: { isRevoked: true },
        });
        throw new UnauthorizedException({
          error: 'TOKEN_REVOKED',
          message: 'Refresh token has been revoked',
        });
      }

      if (storedToken.expiresAt < new Date()) {
        throw new UnauthorizedException({
          error: 'TOKEN_EXPIRED',
          message: 'Refresh token has expired',
        });
      }

      if (!storedToken.user.isActive) {
        throw new UnauthorizedException({
          error: 'USER_INACTIVE',
          message: 'User account is deactivated',
        });
      }

      // Rotate: revoke old, issue new
      await this.prisma.baseClient.refreshToken.update({
        where: { id: storedToken.id },
        data: { isRevoked: true },
      });

      const tokens = await this.generateTokens(storedToken.user.id, storedToken.user.tenantId, storedToken.user.roles);

      this.logger.log(
        `Token refresh: userId=${storedToken.userId}`,
      );

      return tokens;
    } finally {
      this.tenantContext.setBypassTenantFilter(false);
    }
  }

  /**
   * El usuario de la sesión con sus roles vigentes (los que deciden los permisos en cada pedido), para que la web
   * actualice lo que muestra sin volver a iniciar sesión.
   */
  async me(userId: string) {
    const user = await this.prisma.baseClient.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, firstName: true, lastName: true, roles: true, tenantId: true, locale: true },
    });
    if (!user) {
      throw new UnauthorizedException({ error: 'UNAUTHORIZED', message: 'User not found' });
    }
    const { roles, ...rest } = user;
    return { ...rest, ...staffRoles(roles) };
  }

  /**
   * Logout — revokes all refresh tokens for the user.
   */
  /** Guarda el idioma de la interfaz de la propia cuenta. */
  async setLocale(userId: string, locale: string): Promise<{ locale: string }> {
    const updated = await this.prisma.baseClient.user.update({
      where: { id: userId },
      data: { locale },
      select: { locale: true },
    });
    return updated;
  }

  async logout(userId: string): Promise<void> {
    await this.prisma.baseClient.refreshToken.updateMany({
      where: { userId },
      data: { isRevoked: true },
    });

    this.logger.log(`Logout: userId=${userId} — all tokens revoked`);
  }

  /**
   * Cierra las demás sesiones de la propia cuenta y conserva esta: revoca los tokens de renovación salvo el de la sesión
   * actual, que tiene que existir, ser del usuario y seguir vigente (si no, no se sabría cuál conservar). Queda auditado.
   */
  async revokeOtherSessions(userId: string, keepRefreshToken?: string): Promise<{ revoked: number }> {
    const current = keepRefreshToken
      ? await this.prisma.baseClient.refreshToken.findFirst({
          where: { token: hashRefreshToken(keepRefreshToken), userId, isRevoked: false, expiresAt: { gt: new Date() } },
          select: { id: true },
        })
      : null;
    if (!current) {
      throw new BadRequestException({
        error: 'CURRENT_SESSION_REQUIRED',
        message: 'The current session could not be identified: sign in again',
      });
    }
    // Quien cierra las demás sesiones sospecha de ellas: un cambio de correo que alguien dejó abierto desde una también cae.
    const { count, links } = await this.prisma.baseClient.$transaction(async (tx: any) => {
      const updated = await tx.refreshToken.updateMany({
        where: { userId, isRevoked: false, id: { not: current.id } },
        data: { isRevoked: true },
      });
      return { count: updated.count as number, links: await revokeOpenEmailChangesTx(tx, userId, userId) };
    });
    await cancelEmailChangeMessages(this.prisma.baseClient, links);
    await this.audit.record(this.prisma.baseClient, {
      action: 'UPDATE',
      entity: 'User',
      entityId: userId,
      metadata: { operation: 'sessions-revoke-others', revoked: count },
      ipAddress: this.tenantContext.getIpAddress(),
    });
    this.logger.log(`Other sessions closed: userId=${userId} revoked=${count}`);
    return { revoked: count };
  }

  /**
   * Cambio de contraseña de la propia cuenta. Pide la actual y revoca los
   * refresh tokens de las demás sesiones; la sesión desde la que se cambia
   * (`keepRefreshToken`) sigue abierta.
   */
  async changePassword(
    userId: string,
    data: unknown,
    keepRefreshToken?: string,
  ): Promise<void> {
    const { currentPassword, newPassword } = parseOrThrow(
      ChangePasswordSchema,
      data,
      'Invalid password data',
    );

    const user = await this.prisma.baseClient.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true },
    });
    const valid = user ? await bcrypt.compare(currentPassword, user.passwordHash) : false;
    if (!user || !valid) {
      throw new BadRequestException({
        error: 'INVALID_CURRENT_PASSWORD',
        message: 'The current password is not correct',
      });
    }

    const passwordHash = await bcrypt.hash(newPassword, this.bcryptRounds);
    // Un cambio de correo abierto se cae con la contraseña: quien lo pidió con una sesión ajena no puede confirmarlo después.
    const links = await this.prisma.baseClient.$transaction(async (tx: any) => {
      await tx.user.update({ where: { id: userId }, data: { passwordHash } });
      await tx.refreshToken.updateMany({
        where: {
          userId,
          ...(keepRefreshToken ? { token: { not: hashRefreshToken(keepRefreshToken) } } : {}),
        },
        data: { isRevoked: true },
      });
      return revokeOpenEmailChangesTx(tx, userId, userId);
    });
    await cancelEmailChangeMessages(this.prisma.baseClient, links);

    this.logger.log(`Password changed: userId=${userId}`);
  }

  /**
   * Generate a JWT access token + persist a refresh token.
   */
  private async generateTokens(
    userId: string,
    tenantId: string,
    roles: readonly string[],
  ): Promise<AuthTokens> {
    // `type` separa este token del portal; `role` (el principal) es para el código anterior a los roles múltiples.
    const payload: Omit<JwtPayload, 'iat' | 'exp'> = {
      sub: userId,
      tenantId,
      type: 'staff',
      ...staffRoles(roles),
    };

    const accessToken = this.jwtService.sign(payload, {
      expiresIn: this.accessTokenExpiry as any,
    });

    const refreshTokenValue = randomUUID();
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + this.refreshTokenDays);

    await this.prisma.baseClient.refreshToken.create({
      data: {
        token: hashRefreshToken(refreshTokenValue),
        userId,
        expiresAt,
      },
    });

    return {
      accessToken,
      refreshToken: refreshTokenValue,
    };
  }
}
