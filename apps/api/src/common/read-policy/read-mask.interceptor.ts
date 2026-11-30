import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { canReadResource, ReadResource, UserRole } from '@realfy/shared';
import { Observable, from, map, of, switchMap } from 'rxjs';
import { MASK_READS_KEY, UNMASKED_READS_KEY } from './read-resource.decorator';
import { ReadPolicyService } from './read-policy.service';
import { DEFAULT_MASKED_RESOURCES, fieldsToMask, hasMaskedField, maskFields } from './mask';

type RequestUser = { role?: string; tenantId?: string } | undefined;

const STAFF_ROLES = new Set<string>(Object.values(UserRole));

/**
 * Enmascara la respuesta según la política de lectura de la inmobiliaria:
 * - A todo pedido del personal se le aplican los documentos y los datos bancarios de las personas
 *   (`DEFAULT_MASKED_RESOURCES`), salvo que la ruta los entregue por diseño (`@UnmaskedReads(motivo)`), más los
 *   recursos que la ruta pida con `@MaskReads(...)`: un `@MaskReads` se suma, nunca reemplaza a los de por defecto.
 * - El Admin lee todo por esquema (`ReadPolicySchema` lo exige en cada recurso): no se le enmascara ni se consulta la
 *   política.
 * - Para los demás roles, una lectura (GET) consulta la política solo si la respuesta trae algún campo de los recursos
 *   por defecto; una escritura o una ruta con `@MaskReads`, antes de ejecutarse. Si la política no se puede cargar,
 *   403 `READ_FORBIDDEN` (falla cerrado; en una escritura, sin haber escrito).
 * - Sin usuario del personal (portal, lo público) solo rige `@MaskReads`, que tapa todo lo pedido.
 *
 * Un 409 que identifica a otra persona por un documento del pedido lo resuelve el alta o el cambio
 * (`hideDocumentOwnerUnlessReadable`), que sabe qué datos vienen en el pedido.
 */
@Injectable()
export class ReadMaskInterceptor implements NestInterceptor {
  private readonly logger = new Logger(ReadMaskInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly policies: ReadPolicyService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const targets = [context.getHandler(), context.getClass()];
    const explicit = this.reflector.getAllAndOverride<ReadResource[] | undefined>(MASK_READS_KEY, targets) ?? [];
    const request = context.switchToHttp().getRequest() as { user?: RequestUser; method?: string };
    const user = request.user;

    if (!this.isStaff(user)) {
      if (!explicit.length) return next.handle();
      const fields = fieldsToMask(explicit);
      return next.handle().pipe(map((body: unknown) => maskFields(body, fields)));
    }
    if (user.role === UserRole.Admin) return next.handle();

    const unmasked = !!this.reflector.getAllAndOverride<string | undefined>(UNMASKED_READS_KEY, targets);
    const resources = [...new Set([...(unmasked ? [] : DEFAULT_MASKED_RESOURCES), ...explicit])];
    if (!resources.length) return next.handle();

    const isRead = (request.method ?? 'GET').toUpperCase() === 'GET';
    if (!explicit.length && isRead) {
      // Lectura sin @MaskReads: la política se consulta solo si hay algo que tapar.
      const fields = fieldsToMask(resources);
      return next.handle().pipe(
        switchMap((body: unknown) =>
          hasMaskedField(body, fields)
            ? from(this.restricted(resources, user)).pipe(map((restricted) => this.mask(body, restricted)))
            : of(body),
        ),
      );
    }
    return from(this.restricted(resources, user)).pipe(
      switchMap((restricted) => next.handle().pipe(map((body: unknown) => this.mask(body, restricted)))),
    );
  }

  private isStaff(user: RequestUser): user is { role: string; tenantId: string } {
    return !!user?.role && !!user.tenantId && STAFF_ROLES.has(user.role);
  }

  private mask(body: unknown, restricted: readonly ReadResource[]): unknown {
    return restricted.length ? maskFields(body, fieldsToMask(restricted)) : body;
  }

  /** De los recursos dados, los que el rol no puede leer. Si la política no se puede cargar, 403 (falla cerrado). */
  private async restricted(resources: ReadResource[], user: { role: string; tenantId: string }): Promise<ReadResource[]> {
    try {
      const policy = await this.policies.getPolicy(user.tenantId);
      return resources.filter((r) => !canReadResource(policy, r, user.role));
    } catch (err) {
      this.logger.error(
        `No se pudo cargar la política de lectura (tenant=${user.tenantId}): ${(err as Error).message}`,
      );
      throw new ForbiddenException({
        error: 'READ_FORBIDDEN',
        message: 'No se pudo verificar el acceso de lectura',
      });
    }
  }
}
