import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { revokePortalSessions } from './portal-sessions';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { PortalJwtPayload } from '../../common/auth/portal-jwt.strategy';
import { pickOldestAccount, sameEmail } from '../../common/auth/login-email';
import { TIMING_EQUALIZER_HASH } from '../../common/auth/timing-hash';
import { assertPersonsActive } from '../../common/errors/assert-active';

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
      // Find person by email with active portal credential. La persona es una relación
      // a-uno, que la eliminación lógica no filtra: se exige a mano que no esté eliminada.
      const matches = await this.prisma.baseClient.inquilinoCredential.findMany({
        where: {
          isActive: true,
          person: {
            email: sameEmail(email),
            deletedAt: null,
          },
        },
        include: {
          person: true,
        },
        take: 5,
      });
      // Un mismo correo puede estar en más de una ficha: gana siempre la credencial más antigua.
      const credential = pickOldestAccount(matches, this.logger, 'Portal login');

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

      // Update last login
      await this.prisma.baseClient.inquilinoCredential.update({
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
        where: { token },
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
          data: { isRevoked: true },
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
      ? await this.prisma.baseClient.inquilinoCredential.findFirst({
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
   * Llega un token que ya se rotó. Si el token que lo reemplazó es de hace unos segundos es la misma
   * sesión renovada desde otra pestaña (o dos pedidos a la vez): se devuelve ese par, sin rotar de nuevo.
   * Fuera de esa ventana es una reutilización, posible robo: se revocan todos los de la persona.
   */
  private async reuseOrRevoke(stored: {
    id: string;
    personId: string;
    tenantId: string;
    createdAt: Date;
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
    const successor = await this.prisma.baseClient.portalRefreshToken.findFirst({
      where: { personId: stored.personId, isRevoked: false, createdAt: { gt: stored.createdAt } },
      orderBy: { createdAt: 'asc' },
    });
    if (successor && successor.expiresAt.getTime() > now && now - successor.createdAt.getTime() <= PORTAL_REFRESH_GRACE_MS) {
      await this.assertAccessActive(stored);
      const accessToken = this.jwtService.sign(
        { sub: stored.personId, tenantId: stored.tenantId, type: 'portal' } satisfies Omit<PortalJwtPayload, 'iat' | 'exp'>,
        { expiresIn: this.accessTokenExpiry as any },
      );
      return { accessToken, refreshToken: successor.token };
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
   * Set password from invitation token.
   * Validates the invitation token, creates InquilinoCredential, and marks invitation as accepted.
   */
  async setPassword(
    invitationToken: string,
    password: string,
  ): Promise<{ person: any; tokens: PortalAuthTokens }> {
    this.tenantContext.setBypassTenantFilter(true);

    try {
      const invitation = await this.prisma.baseClient.portalInvitation.findUnique({
        where: { token: invitationToken },
        include: { person: true },
      });

      if (!invitation) {
        throw new BadRequestException({
          error: 'INVITATION_INVALID',
          message: 'Invalid invitation token',
        });
      }

      if (invitation.acceptedAt) {
        throw new BadRequestException({
          error: 'INVITATION_ALREADY_ACCEPTED',
          message: 'This invitation has already been used',
        });
      }

      if (invitation.expiresAt < new Date()) {
        throw new BadRequestException({
          error: 'INVITATION_EXPIRED',
          message: 'This invitation has expired',
        });
      }

      // La invitación de una persona eliminada después de invitarla ya no vale.
      if (invitation.person.deletedAt) {
        throw new BadRequestException({
          error: 'INVITATION_INVALID',
          message: 'Invalid invitation token',
        });
      }

      const passwordHash = await bcrypt.hash(password, this.bcryptRounds);

      // Create or update credential + accept invitation in a transaction
      const result = await this.prisma.baseClient.$transaction(async (tx: any) => {
        // La persona se bloquea (exclusivo) antes de tocar ninguna invitación: dos aceptaciones a la vez de
        // invitaciones distintas de la misma persona se turnan en vez de interbloquearse. Y se mira acá adentro: una
        // baja que corre a la vez espera o se ve, y nunca queda una credencial activa de una persona eliminada.
        await tx.$queryRaw(Prisma.sql`
          -- incluye eliminados: bloqueo por id; si está eliminada lo rechaza assertPersonsActive a continuación.
          SELECT id FROM persons WHERE id = ${invitation.personId} FOR UPDATE`);
        await assertPersonsActive(tx, [invitation.personId]);

        // Se reclama la invitación primero y de forma condicional: dos pedidos a la vez no la aceptan los dos, y una que
        // venció mientras tanto (porque se emitió o se aceptó otra) ya no se acepta.
        const now = new Date();
        const claimed = await tx.portalInvitation.updateMany({
          where: { id: invitation.id, acceptedAt: null, expiresAt: { gt: now } },
          data: { acceptedAt: now },
        });
        if (claimed.count === 0) {
          const current = await tx.portalInvitation.findUnique({ where: { id: invitation.id }, select: { acceptedAt: true } });
          throw new BadRequestException(
            current?.acceptedAt
              ? { error: 'INVITATION_ALREADY_ACCEPTED', message: 'This invitation has already been used' }
              : { error: 'INVITATION_EXPIRED', message: 'This invitation has expired' },
          );
        }
        // Aceptar una invitación vence todas las demás pendientes de la persona y cierra las sesiones anteriores: la
        // contraseña nueva es la única que vale.
        await tx.portalInvitation.updateMany({
          where: { personId: invitation.personId, acceptedAt: null, expiresAt: { gt: now }, id: { not: invitation.id } },
          data: { expiresAt: now },
        });
        await revokePortalSessions(tx, { personId: invitation.personId });

        // Upsert credential — person may already have one from a previous invitation
        const credential = await tx.inquilinoCredential.upsert({
          where: { personId: invitation.personId },
          create: {
            personId: invitation.personId,
            tenantId: invitation.tenantId,
            passwordHash,
            isActive: true,
          },
          update: {
            passwordHash,
            isActive: true,
          },
        });

        return credential;
      });

      const tokens = await this.generateTokens(
        invitation.personId,
        invitation.tenantId,
      );

      this.logger.log(
        `Portal password set: personId=${invitation.personId} invitationId=${invitation.id}`,
      );

      return {
        person: {
          id: invitation.person.id,
          email: invitation.person.email,
          firstName: invitation.person.firstName,
          lastName: invitation.person.lastName,
          tenantId: invitation.tenantId,
        },
        tokens,
      };
    } finally {
      this.tenantContext.setBypassTenantFilter(false);
    }
  }

  /**
   * Logout — revokes all refresh tokens for the person.
   */
  /** Guarda el idioma de la interfaz del acceso del inquilino. */
  async setLocale(personId: string, locale: string): Promise<{ locale: string }> {
    await this.prisma.baseClient.inquilinoCredential.update({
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
        token: refreshTokenValue,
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
