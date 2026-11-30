import { isIP } from 'node:net';
import { Injectable, NestMiddleware } from '@nestjs/common';
import type { Request, Response, NextFunction } from 'express';
import { TenantContextService } from './tenant-context.service';

const MAX_IP_LENGTH = 64;

/**
 * Extracts tenant context from the request.
 *
 * At this stage in the middleware chain, the JWT has NOT been validated yet
 * (Passport guards run later). This middleware only stores the IP address.
 * The JWT guard + strategy will call TenantContextService.setTenantId/setUserId/setUserRoles
 * after token validation.
 */
@Injectable()
export class TenantContextMiddleware implements NestMiddleware {
  constructor(private readonly tenantContext: TenantContextService) {}

  use(req: Request, _res: Response, next: NextFunction) {
    // La IP de confianza: `req.ip`, que con `trust proxy` en 1 (main.ts) toma solo el salto del proxy de la
    // plataforma, como el limitador de pedidos. El primer valor de X-Forwarded-For lo escribe el cliente y no se usa.
    // Va a la auditoría y al registro de accesos: validada como IP y con largo acotado.
    this.tenantContext.setIpAddress(trustedIp(req.ip) ?? trustedIp(req.socket?.remoteAddress) ?? 'unknown');
    next();
  }
}

/** Una dirección IP válida de a lo sumo 64 caracteres, o `null`. */
function trustedIp(value: string | undefined): string | null {
  return typeof value === 'string' && value.length <= MAX_IP_LENGTH && isIP(value) !== 0 ? value : null;
}
