import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { TenantContextService } from '../tenant/tenant-context.service';
import { resolveJwtSecret } from './jwt-secret';
import { PrismaService } from '../prisma/prisma.service';

export interface PortalJwtPayload {
  sub: string;       // personId
  tenantId: string;
  type: 'portal';
  iat?: number;
  exp?: number;
}

@Injectable()
export class PortalJwtStrategy extends PassportStrategy(Strategy, 'portal-jwt') {
  constructor(
    configService: ConfigService,
    private readonly tenantContext: TenantContextService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: resolveJwtSecret(configService),
    });
  }

  /**
   * Called after token signature is verified.
   * Rejects tokens that don't have type:'portal' to prevent staff token cross-use.
   * Vuelve a leer la credencial en cada pedido (una consulta por la clave única de
   * la persona): dar de baja el acceso o eliminar a la persona rige desde el pedido
   * siguiente y no cuando vence un token de hasta 15 minutos, como ya pasa con el personal.
   * Stores portal context in CLS for downstream use.
   */
  async validate(payload: PortalJwtPayload) {
    if (payload.type !== 'portal') {
      throw new UnauthorizedException({
        error: 'INVALID_TOKEN_TYPE',
        message: 'Token is not a portal token',
      });
    }

    const credential = await this.prisma.baseClient.inquilinoCredential.findFirst({
      where: {
        personId: payload.sub,
        tenantId: payload.tenantId,
        isActive: true,
        // `person` es una relación a-uno, que la eliminación lógica no filtra.
        person: { deletedAt: null },
      },
      select: { id: true },
    });
    if (!credential) {
      throw new UnauthorizedException({
        error: 'PORTAL_ACCESS_REVOKED',
        message: 'Portal access is no longer active',
      });
    }

    this.tenantContext.setTenantId(payload.tenantId);
    this.tenantContext.setPersonId(payload.sub);
    this.tenantContext.setIsPortalRequest(true);

    return {
      personId: payload.sub,
      tenantId: payload.tenantId,
      type: 'portal',
    };
  }
}
