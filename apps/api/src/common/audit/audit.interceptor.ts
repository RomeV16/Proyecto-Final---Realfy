import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  Logger,
} from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import type { Request } from 'express';
import { Reflector } from '@nestjs/core';
import { AUDIT_ACTION_KEY, AUDIT_OPERATION_KEY, NOT_AUDITED_KEY } from './audit-operation.decorator';
import { resolveAuditTarget } from './audit-entity';
import { PrismaService } from '../prisma/prisma.service';
import { TenantContextService } from '../tenant/tenant-context.service';
import { AuditAction } from '@realfy/shared';
import { AuditService, sanitizeChanges } from './audit.service';

/**
 * Maps HTTP methods to audit actions.
 */
const METHOD_TO_ACTION: Record<string, AuditAction> = {
  POST: AuditAction.CREATE,
  PUT: AuditAction.UPDATE,
  PATCH: AuditAction.UPDATE,
  DELETE: AuditAction.DELETE,
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AuditInterceptor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const request = context.switchToHttp().getRequest<Request>();
    const method = request.method;

    // Only audit mutation methods
    if (!METHOD_TO_ACTION[method]) {
      return next.handle();
    }
    // Una consulta por POST que no escribe nada (declarada con su motivo) no deja fila.
    if (this.reflector.get<string | undefined>(NOT_AUDITED_KEY, context.getHandler())) {
      return next.handle();
    }

    const action =
      this.reflector.get<AuditAction | undefined>(AUDIT_ACTION_KEY, context.getHandler()) ??
      METHOD_TO_ACTION[method];
    const target = resolveAuditTarget(request.route?.path, request.url, request.params as Record<string, string>);
    const entity = target.entity;
    const operation = this.reflector.get<string | undefined>(
      AUDIT_OPERATION_KEY,
      context.getHandler(),
    );
    const sanitized = sanitizeChanges(request.body);
    const nested = target.parent ? { route: target.route, parent: target.parent } : {};
    // Quien actúa desde el portal es una persona, no un usuario: queda en la fila para poder redactarla si pide su supresión.
    const actorPersonId = this.tenantContext.getPersonId?.();
    const base =
      operation || target.parent
        ? { ...(isPlainObject(sanitized) ? sanitized : {}), ...nested, ...(operation ? { operation } : {}) }
        : isPlainObject(sanitized)
          ? sanitized
          : undefined;
    const metadata = actorPersonId ? { ...(base ?? {}), actorPersonId } : base;
    const ipAddress = this.tenantContext.getIpAddress();
    const userAgent = request.headers['user-agent'] || null;

    return next.handle().pipe(
      tap((responseBody) => {
        const tenantId = this.tenantContext.getTenantId();
        const userId = this.tenantContext.getUserId();

        // Skip audit if no tenant context (e.g. registration, login)
        if (!tenantId) return;

        // Si un servicio ya dejó su fila durante el pedido (con el contenido de lo que cambió, y no
        // el cuerpo del pedido), la genérica sería un duplicado o, en una ruta anidada, engañosa.
        if (this.tenantContext.getServiceAuditCount() > 0) return;

        // Un reintento idempotente devuelve lo que ya existía: no es un alta ni un cambio, y su fila ya está.
        const httpContext = context.switchToHttp();
        const response = typeof httpContext.getResponse === 'function' ? httpContext.getResponse<{ getHeader?: (name: string) => unknown }>() : null;
        if (String(response?.getHeader?.('X-Idempotent-Replay') ?? '') === 'true') return;

        // En una colección anidada el id es el del hijo; si no, el de la respuesta o el de la URL.
        const entityId = target.entityId || responseBody?.id || request.params?.id || null;

        // Fire-and-forget — don't block the response
        this.audit
          .record(this.prisma.baseClient, {
            tenantId,
            userId: userId || null,
            action,
            entity,
            entityId: entityId ? String(entityId) : null,
            metadata,
            ipAddress,
            userAgent,
          })
          .catch((err: any) => {
            this.logger.error(
              `Failed to create audit log: entity=${entity} action=${action} error=${err.message}`,
            );
          });
      }),
    );
  }
}
