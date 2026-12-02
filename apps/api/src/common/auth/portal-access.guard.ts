import {
  applyDecorators,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { PortalKind } from '@realfy/shared';
import { PortalAccessService } from '../access/portal-access.service';
import { PortalAuthGuard } from './portal-auth.guard';

const PORTAL_ACCESS_KEY = 'portalAccessKind';

/**
 * Guard por portal: deja pasar solo a la persona que accede a ese portal hoy (`PortalAccessService.accessFor`); si no,
 * 403 `PORTAL_ACCESS_DENIED`. Siempre corre después de autenticar el token del portal.
 */
@Injectable()
export class PortalAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: PortalAccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const kind = this.reflector.getAllAndOverride<PortalKind | undefined>(PORTAL_ACCESS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!kind) return true;
    const user = context.switchToHttp().getRequest().user as { personId?: string; tenantId?: string } | undefined;
    if (!user?.personId || !user.tenantId) {
      throw new UnauthorizedException({ error: 'PORTAL_UNAUTHORIZED', message: 'Invalid or expired portal token' });
    }
    const access = await this.access.accessFor(user.personId, user.tenantId);
    if (!access[kind]) {
      throw new ForbiddenException({ error: 'PORTAL_ACCESS_DENIED', message: 'This portal section is not available to you' });
    }
    return true;
  }
}

/**
 * `@PortalAccess('inquilino' | 'titular')`: exige un token del portal vigente y que la persona acceda a ese portal.
 * Reemplaza a `@UseGuards(PortalAuthGuard)` en las rutas de cada portal.
 */
export function PortalAccess(kind: PortalKind) {
  return applyDecorators(SetMetadata(PORTAL_ACCESS_KEY, kind), UseGuards(PortalAuthGuard, PortalAccessGuard));
}
