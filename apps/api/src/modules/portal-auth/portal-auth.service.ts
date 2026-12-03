import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  Logger,
} from '@nestjs/common';
import { revokePortalSessions } from './portal-sessions';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { PortalJwtPayload } from '../../common/auth/portal-jwt.strategy';
import { normalizeLoginEmail } from '../../common/auth/login-email';
import { TIMING_EQUALIZER_HASH } from '../../common/auth/timing-hash';
import { hashRefreshToken } from '../../common/auth/refresh-token-hash';

/** Tiempo en que un token recién rotado sigue valiendo para una segunda pestaña que todavía tenía el anterior. */
export const PORTAL_REFRESH_GRACE_MS = 10_000;

export interface PortalAuthTokens {
  accessToken: string;
  refreshToken: string;
}

@Injectable()
export class PortalAuthService {
  private readonly logger = new Logger(PortalAuthService.name);
  private readonly bcryptRounds = 12;
  private readonly accessTokenExpiry: string;
  private readonly refreshTokenDays: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly tenantContext: TenantContextService,
  ) {
    this.accessTokenExpiry = this.configService.get('JWT_ACCESS_EXPIRY', '15m');
    this.refreshTokenDays = parseInt(
      this.configService.get('JWT_REFRESH_DAYS', '7'),
      10,
    );
  }

  /**
   * Login with email + password for portal (inquilino) users.
   * Bypasses tenant filter since the user hasn't been authenticated yet.
   */
  async login(
    email: string,
    password: string,
  ): Promise<{ person: any; tokens: PortalAuthTokens }> {
    this.tenantContext.setBypassTenantFilter(true);

    try {
      // La credencial se busca por su correo de acceso (`loginEmail`, único y en minúsculas), no por el de la ficha, que
      // no es único y que el personal puede corregir. La persona es una relación a-uno, que la eliminación lógica no
      // filtra: se exige a mano que no esté eliminada.
      const credential = await this.prisma.baseClient.portalCredential.findFirst({
        where: {
          loginEmail: normalizeLoginEmail(email),
          isActive: true,
          person: { deletedAt: null },
        },
        include: {
          person: true,
        },
      });

      if (!credential) {
        await bcrypt.compare(password, TIMING_EQUALIZER_HASH);
        this.logger.warn('Portal login failed: no active credential for the given email');
        throw new UnauthorizedException({
          error: 'INVALID_CREDENTIALS',
          message: 'Invalid email or password',
        });
      }

      const passwordValid = await bcrypt.compare(password, credential.passwordHash);
      if (!passwordValid) {
        this.logger.warn(
          `Portal login failed: bad password for personId=${credential.personId}`,
        );
        throw new UnauthorizedException({
          error: 'INVALID_CREDENTIALS',
          message: 'Invalid email or password',
        });
      }

      // El acceso se creó con un enlace copiado a mano: no entra hasta que su dueño pruebe que controla el correo.
      if (credential.emailVerificationPending) {
        this.logger.warn(`Portal login refused, email not verified: personId=${credential.personId}`);
        throw new ForbiddenException({
          error: 'EMAIL_NOT_VERIFIED',
          message: 'Verify your email to sign in: open the link we sent to your address',
        });
      }

      // Update last login
      await this.prisma.baseClient.portalCredential.update({
        where: { id: credential.id },
        data: { lastLoginAt: new Date() },
      });

      const tokens = await this.generateTokens(
        credential.personId,
        credential.tenantId,
      );

      this.logger.log(
        `Portal login success: personId=${credential.personId} tenantId=${credential.tenantId}`,
      );

      return {
        person: {
          id: credential.person.id,
          email: credential.person.email,
          firstName: credential.person.firstName,
          lastName: credential.person.lastName,
          tenantId: credential.tenantId,
          locale: credential.locale ?? 'es',
        },
        tokens,
      };
    } finally {
      this.tenantContext.setBypassTenantFilter(false);
    }
  }

  /**
   * Refresh tokens. Rotates the refresh token — old one is revoked.
   */
  async refreshToken(token: string): Promise<PortalAuthTokens> {
    this.tenantContext.setBypassTenantFilter(true);

    try {
      const storedToken = await this.prisma.baseClient.portalRefreshToken.findUnique({
        where: { token: hashRefreshToken(token) },
        include: { person: true },
      });

      if (!storedToken) {
        throw new UnauthorizedException({
          error: 'TOKEN_INVALID',
          message: 'Refresh token not found',
        });
      }

      if (storedToken.isRevoked) return await this.reuseOrRevoke(storedToken);

      if (storedToken.expiresAt < new Date()) {
        throw new UnauthorizedException({
          error: 'TOKEN_EXPIRED',
          message: 'Refresh token has expired',
        });
      }

      await this.assertAccessActive(storedToken);

      // Rotate: revoke the old token and issue the new one in a single transaction. Reclamar el token con
      // `isRevoked: false` hace que, si dos pedidos llegan juntos, solo uno rote; el otro espera el commit.
      const tokens = await this.prisma.baseClient.$transaction(async (tx: any) => {
        const claimed = await tx.portalRefreshToken.updateMany({
          where: { id: storedToken.id, isRevoked: false },
          data: { isRevoked: true, rotatedAt: new Date() },
        });
        if (claimed.count !== 1) return null;
        return this.generateTokens(storedToken.personId, storedToken.tenantId, tx);
      });
      if (!tokens) return await this.reuseOrRevoke(storedToken);

      this.logger.log(
        `Portal token refresh: personId=${storedToken.personId}`,
      );

      return tokens;
    } finally {
      this.tenantContext.setBypassTenantFilter(false);
    }
  }

  /** Una persona eliminada o una credencial dada de baja no renueva la sesión. */
  private async assertAccessActive(stored: { personId: string; tenantId: string; person: { deletedAt: Date | null } }) {
    // `person` es una relación a-uno: llega aunque la persona esté eliminada.
    const credential = !stored.person.deletedAt
      ? await this.prisma.baseClient.portalCredential.findFirst({
          where: { personId: stored.personId, tenantId: stored.tenantId, isActive: true },
          select: { id: true },
        })
      : null;
    if (!credential) {
      throw new UnauthorizedException({
        error: 'PERSON_INACTIVE',
        message: 'Account is deactivated',
      });
    }
  }

  /**
   * Llega un token que ya se rotó. Si se rotó hace unos segundos (la ventana se mide desde la rotación de ESE token) es
   * la misma sesión renovada desde otra pestaña, o dos pedidos a la vez: recibe un par propio, una sola vez por token
   * rotado (el reclamo de `graceUsedAt` es atómico). Una segunda presentación, o una fuera de la ventana, es una
   * reutilización, posible robo: se revocan todos los tokens de la persona.
   */
  private async reuseOrRevoke(stored: {
    id: string;
    personId: string;
    tenantId: string;
    expiresAt: Date;
    person: { deletedAt: Date | null };
  }): Promise<PortalAuthTokens> {
    const now = Date.now();
    // Solo un token rotado (que conserva su vencimiento) tiene gracia. Uno revocado en bloque (contraseña nueva,
    // aceptación de una invitación, baja, acceso desactivado, salida, reutilización) quedó vencido en ese momento: no
    // recibe ninguna sesión y tampoco corta la nueva (puede ser una pestaña vieja de la misma persona).
    if (stored.expiresAt.getTime() <= now) {
      throw new UnauthorizedException({ error: 'TOKEN_REVOKED', message: 'Refresh token has been revoked' });
    }
    // Se vuelve a leer la fila: quien perdió la carrera de la rotación trae una copia anterior a `rotatedAt`.
    const current = await this.prisma.baseClient.portalRefreshToken.findUnique({
      where: { id: stored.id },
      select: { rotatedAt: true },
    });
    const rotatedAt = current?.rotatedAt;
    if (rotatedAt && now - rotatedAt.getTime() <= PORTAL_REFRESH_GRACE_MS) {
      await this.assertAccessActive(stored);
      const claimed = await this.prisma.baseClient.portalRefreshToken.updateMany({
        where: { id: stored.id, graceUsedAt: null },
        data: { graceUsedAt: new Date() },
      });
      if (claimed.count === 1) {
        // El token del sucesor solo se guarda hasheado y no se puede devolver: la segunda pestaña recibe un par propio.
        return this.generateTokens(stored.personId, stored.tenantId);
      }
    }

    this.logger.warn(
      `Portal revoked refresh token reuse detected: personId=${stored.personId} tokenId=${stored.id}`,
    );
    await revokePortalSessions(this.prisma.baseClient, { personId: stored.personId });
    throw new UnauthorizedException({
      error: 'TOKEN_REVOKED',
      message: 'Refresh token has been revoked',
    });
  }

  /**
   * Abre la sesión del portal de una persona que acaba de activar su acceso (invitación o restablecimiento): los mismos
   * tokens y la misma forma que el ingreso. La contraseña ya la verificó el enlace de un solo uso.
   */
  async startSession(personId: string, tenantId: string): Promise<{ person: any; tokens: PortalAuthTokens }> {
    const credential = await this.prisma.baseClient.portalCredential.findFirst({
      where: { personId, tenantId, isActive: true, person: { deletedAt: null } },
      include: { person: true },
    });
    if (!credential) {
      throw new UnauthorizedException({ error: 'PERSON_INACTIVE', message: 'Account is deactivated' });
    }
    await this.prisma.baseClient.portalCredential.update({ where: { id: credential.id }, data: { lastLoginAt: new Date() } });
    const tokens = await this.generateTokens(personId, tenantId);
    this.logger.log(`Portal session started from an access link: personId=${personId} tenantId=${tenantId}`);
    return {
      person: {
        id: credential.person.id,
        email: credential.person.email,
        firstName: credential.person.firstName,
        lastName: credential.person.lastName,
        tenantId,
        locale: credential.locale ?? 'es',
      },
      tokens,
    };
  }

  /**
   * Logout — revokes all refresh tokens for the person.
   */
  /** Guarda el idioma de la interfaz del acceso del inquilino. */
  async setLocale(personId: string, locale: string): Promise<{ locale: string }> {
    await this.prisma.baseClient.portalCredential.update({
      where: { personId },
      data: { locale },
    });
    return { locale };
  }

  async logout(personId: string): Promise<void> {
    await revokePortalSessions(this.prisma.baseClient, { personId });

    this.logger.log(`Portal logout: personId=${personId} — all tokens revoked`);
  }

  /**
   * Generate a JWT access token with type:'portal' + persist a refresh token.
   */
  private async generateTokens(
    personId: string,
    tenantId: string,
    db: any = this.prisma.baseClient,
  ): Promise<PortalAuthTokens> {
    const payload: Omit<PortalJwtPayload, 'iat' | 'exp'> = {
      sub: personId,
      tenantId,
      type: 'portal',
    };

    const accessToken = this.jwtService.sign(payload, {
      expiresIn: this.accessTokenExpiry as any,
    });

    const refreshTokenValue = randomUUID();
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + this.refreshTokenDays);

    await db.portalRefreshToken.create({
      data: {
        token: hashRefreshToken(refreshTokenValue),
        personId,
        tenantId,
        expiresAt,
      },
    });

    return {
      accessToken,
      refreshToken: refreshTokenValue,
    };
  }
}
