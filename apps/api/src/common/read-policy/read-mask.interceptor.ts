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
import { Observable, from, map, switchMap } from 'rxjs';
import { MASK_READS_KEY, UNMASKED_READS_KEY } from './read-resource.decorator';
import { ReadPolicyService } from './read-policy.service';
import { DEFAULT_MASKED_RESOURCES, fieldsToMask, hasMaskedField, maskFields } from './mask';

type RequestUser = { role?: string; tenantId?: string } | undefined;

const STAFF_ROLES = new Set<string>(Object.values(UserRole));

/**
 * Enmascara la respuesta según la política de lectura de la inmobiliaria:
 * - `@MaskReads(...)`: pone en null los campos de esos recursos que el rol no puede leer (también sin usuario). Si la
 *   política no se puede cargar, la lectura se deniega (falla cerrado).
 * - Sin `@MaskReads`, a todo pedido del personal se le aplican los documentos y los datos bancarios de las personas
 *   (`DEFAULT_MASKED_RESOURCES`), salvo que la ruta los entregue por diseño (`@UnmaskedReads(motivo)`). La política
 *   se consulta solo si la respuesta trae alguno de esos campos; si no se puede cargar, se enmascara todo (falla
 *   cerrado sin deshacer una escritura que ya se hizo).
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
    const resources = this.reflector.getAllAndOverride<ReadResource[] | undefined>(MASK_READS_KEY, targets);
    const user = context.switchToHttp().getRequest().user as RequestUser;

    if (resources?.length) {
      return from(this.restricted(resources, user)).pipe(
        switchMap((restricted) =>
          next.handle().pipe(
            map((body: unknown) => (restricted.length ? maskFields(body, fieldsToMask(restricted)) : body)),
          ),
        ),
      );
    }

    if (!this.isStaff(user)) return next.handle();
    if (this.reflector.getAllAndOverride<string | undefined>(UNMASKED_READS_KEY, targets)) return next.handle();
    return next.handle().pipe(switchMap((body: unknown) => from(this.maskByDefault(body, user))));
  }

  private isStaff(user: RequestUser): user is { role: string; tenantId: string } {
    return !!user?.role && !!user.tenantId && STAFF_ROLES.has(user.role);
  }

  private async maskByDefault(body: unknown, user: { role: string; tenantId: string }): Promise<unknown> {
    if (!hasMaskedField(body, fieldsToMask(DEFAULT_MASKED_RESOURCES))) return body;
    let restricted: ReadResource[];
    try {
      const policy = await this.policies.getPolicy(user.tenantId);
      restricted = DEFAULT_MASKED_RESOURCES.filter((r) => !canReadResource(policy, r, user.role));
    } catch (err) {
      this.logger.error(
        `No se pudo cargar la política de lectura (tenant=${user.tenantId}): ${(err as Error).message}`,
      );
      restricted = [...DEFAULT_MASKED_RESOURCES];
    }
    return restricted.length ? maskFields(body, fieldsToMask(restricted)) : body;
  }

  private async restricted(resources: ReadResource[], user: RequestUser): Promise<ReadResource[]> {
    if (!user?.role || !user.tenantId) return resources;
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
