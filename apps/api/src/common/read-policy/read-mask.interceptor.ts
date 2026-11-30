import {
  CallHandler,
  ConflictException,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { canReadResource, ReadResource, UserRole } from '@realfy/shared';
import { Observable, catchError, from, map, switchMap, throwError } from 'rxjs';
import { MASK_READS_KEY, UNMASKED_READS_KEY } from './read-resource.decorator';
import { ReadPolicyService } from './read-policy.service';
import { DEFAULT_MASKED_RESOURCES, fieldsToMask, hasMaskedField, maskFields } from './mask';

type RequestUser = { role?: string; tenantId?: string } | undefined;

const STAFF_ROLES = new Set<string>(Object.values(UserRole));

/**
 * Rechazos de un alta o un cambio que nombran a OTRA persona viva por un documento que el pedido trae: el CUIT de
 * otra persona (`PERSON_CUIT_EXISTS`) o de un proveedor que ya existe (`PROVIDER_ALREADY_EXISTS`). A quien no puede
 * leer documentos no se le dice quién es (sin su id): el alta no sirve para confirmar de quién es un CUIT supuesto.
 */
const IDENTIFYING_CONFLICTS: Record<string, { idField: string; message: string }> = {
  PERSON_CUIT_EXISTS: {
    idField: 'personId',
    message: 'Ya hay otra persona con ese CUIT/CUIL. Pedile a un Admin o a un Gerente que la busque.',
  },
  PROVIDER_ALREADY_EXISTS: {
    idField: 'providerId',
    message: 'Ya hay un proveedor con ese CUIT. Pedile a un Admin o a un Gerente que lo busque.',
  },
};

/**
 * Enmascara la respuesta según la política de lectura de la inmobiliaria:
 * - `@MaskReads(...)`: pone en null los campos de esos recursos que el rol no puede leer (también sin usuario). Si la
 *   política no se puede cargar, la lectura se deniega (falla cerrado).
 * - Sin `@MaskReads`, a todo pedido del personal se le aplican los documentos y los datos bancarios de las personas
 *   (`DEFAULT_MASKED_RESOURCES`), salvo que la ruta los entregue por diseño (`@UnmaskedReads(motivo)`). La política
 *   se consulta solo si la respuesta trae alguno de esos campos; si no se puede cargar, se enmascara todo (falla
 *   cerrado sin deshacer una escritura que ya se hizo).
 * - Un 409 que identifica a otra persona por su CUIT pierde ese id para quien no puede leer documentos.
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
          this.withoutIdentity(next.handle(), user).pipe(
            map((body: unknown) => (restricted.length ? maskFields(body, fieldsToMask(restricted)) : body)),
          ),
        ),
      );
    }

    if (!this.isStaff(user)) return next.handle();
    const handled = this.withoutIdentity(next.handle(), user);
    if (this.reflector.getAllAndOverride<string | undefined>(UNMASKED_READS_KEY, targets)) return handled;
    return handled.pipe(switchMap((body: unknown) => from(this.maskByDefault(body, user))));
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

  /** Saca el id de la otra persona de un 409 que la identifica, si el rol no puede leer documentos. */
  private withoutIdentity(source: Observable<unknown>, user: RequestUser): Observable<unknown> {
    return source.pipe(
      catchError((err: unknown) => {
        const body = err instanceof HttpException ? err.getResponse() : null;
        const code = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined;
        const rule = typeof code === 'string' ? IDENTIFYING_CONFLICTS[code] : undefined;
        if (!rule || !(rule.idField in (body as object))) return throwError(() => err);
        return from(this.canReadDocuments(user)).pipe(
          switchMap((readable) =>
            throwError(() => (readable ? err : new ConflictException({ error: code, message: rule.message }))),
          ),
        );
      }),
    );
  }

  private async canReadDocuments(user: RequestUser): Promise<boolean> {
    if (!this.isStaff(user)) return false;
    try {
      const policy = await this.policies.getPolicy(user.tenantId);
      return canReadResource(policy, 'persons.document', user.role);
    } catch {
      return false;
    }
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
