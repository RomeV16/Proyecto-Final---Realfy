import {
  Injectable,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { assertSameSite } from './same-site-json';
import { PORTAL_ACCESS_COOKIE, portalCookie } from './portal-cookies';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class PortalAuthGuard extends AuthGuard('portal-jwt') {
  constructor(private reflector: Reflector) {
    super();
  }

  /**
   * Always validate the portal JWT — do NOT skip on @Public().
   * @Public() is used to bypass the global JwtAuthGuard, but this guard
   * must still run to authenticate portal users.
   */
  canActivate(context: ExecutionContext) {
    // Con la sesión en una cookie, un pedido que cambia datos y viene de otro sitio no pasa (CSRF). Con un token Bearer
    // en el encabezado no hace falta: el navegador no lo manda solo.
    const req = context.switchToHttp().getRequest();
    if (portalCookie(req, PORTAL_ACCESS_COOKIE) && !SAFE_METHODS.has(String(req.method).toUpperCase())) {
      assertSameSite(req, process.env.CORS_ORIGINS, true);
    }
    return super.canActivate(context);
  }

  handleRequest(err: any, user: any, info: any) {
    if (err || !user) {
      throw (
        err ||
        new UnauthorizedException({
          error: 'PORTAL_UNAUTHORIZED',
          message: info?.message || 'Invalid or expired portal token',
        })
      );
    }
    return user;
  }
}
