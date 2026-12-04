import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { Request } from 'express';
import { TenantContextService } from '../tenant/tenant-context.service';
import { UserRole, userRolesOf } from '@realfy/shared';
import { resolveJwtSecret } from './jwt-secret';
import { PrismaService } from '../prisma/prisma.service';

export interface JwtPayload {
  sub: string;       // userId
  tenantId: string;
  /** Separa los tokens del personal de los del portal (`type: 'portal'`). */
  type: 'staff';
  /** Roles al emitirse: solo informan a la interfaz; los permisos se leen de la base en cada pedido. */
  roles: UserRole[];
  /** Rol principal, calculado desde `roles` (ya no hay columna `users.role`): lo leen clientes y tokens anteriores. */
  role?: UserRole;
  iat?: number;
  exp?: number;
}

/** Lo que la estrategia deja en `request.user` para un pedido del personal. */
export interface StaffRequestUser {
  userId: string;
  tenantId: string;
  roles: UserRole[];
}

/**
 * Un token del personal: `type: 'staff'`, o uno emitido antes de los roles múltiples, sin `type` y con `role`.
 * Cualquier otro (el del portal, o uno sin tipo ni rol) no entra a las rutas del personal.
 */
function isStaffToken(payload: Record<string, unknown>): boolean {
  if (payload.type === 'staff') return true;
  return payload.type === undefined && typeof payload.role === 'string' && payload.role.length > 0;
}

/**
 * Extract JWT from httpOnly cookie first, then Authorization header as fallback.
 */
function extractJwt(req: Request): string | null {
  // 1. Try httpOnly cookie
  const cookieToken = (req.cookies as Record<string, string>)?.access_token;
  if (cookieToken) return cookieToken;

  // 2. Fallback to Authorization: Bearer header
  return ExtractJwt.fromAuthHeaderAsBearerToken()(req);
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private readonly tenantContext: TenantContextService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: extractJwt,
      ignoreExpiration: false,
      secretOrKey: resolveJwtSecret(configService),
    });
  }

  /**
   * Called after token signature is verified.
   * Stores tenant context in CLS for downstream use.
   */
  async validate(payload: JwtPayload): Promise<StaffRequestUser | null> {
    if (!isStaffToken(payload as unknown as Record<string, unknown>)) {
      return null;
    }

    // La baja y el cambio de roles rigen desde el siguiente pedido: se leen los
    // roles vigentes en lugar de confiar en lo que dice un token de hasta
    // 15 minutos.
    const current = await this.prisma.baseClient.user.findUnique({
      where: { id: payload.sub },
      select: { isActive: true, roles: true, tenantId: true },
    });
    if (!current || !current.isActive || current.tenantId !== payload.tenantId) {
      return null;
    }
    const roles = userRolesOf(current);
    if (roles.length === 0) {
      return null;
    }

    this.tenantContext.setTenantId(current.tenantId);
    this.tenantContext.setUserId(payload.sub);
    this.tenantContext.setUserRoles(roles);

    return {
      userId: payload.sub,
      tenantId: current.tenantId,
      roles,
    };
  }
}
