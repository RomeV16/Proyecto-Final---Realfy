import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { canReadResource, ReadResource, UserRole, userRolesOf } from '@realfy/shared';
import { READ_RESOURCE_KEY } from './read-resource.decorator';
import { ReadPolicyService } from './read-policy.service';
import { IS_PUBLIC_KEY } from '../auth/public.decorator';

/**
 * Aplica @ReadResource: además del rol de @Roles, la política de lectura de
 * la inmobiliaria debe permitir leer el recurso a alguno de los roles del usuario (unión). Si la
 * política no se puede cargar, se deniega (falla cerrado), salvo a quien tiene Admin, que lee todo.
 */
@Injectable()
export class ReadPolicyGuard implements CanActivate {
  private readonly logger = new Logger(ReadPolicyGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly policies: ReadPolicyService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) {
      return true;
    }
    const resource = this.reflector.getAllAndOverride<ReadResource | undefined>(
      READ_RESOURCE_KEY,
      targets,
    );
    if (!resource) return true;

    const user = context.switchToHttp().getRequest().user as
      | { roles?: unknown; tenantId?: string }
      | undefined;
    const roles = userRolesOf(user);
    if (!roles.length || !user?.tenantId) throw this.forbidden(resource);
    // El Admin lee todo por esquema (`ReadPolicySchema` lo exige en cada recurso): no depende de que la política cargue.
    if (roles.includes(UserRole.Admin)) return true;

    let allowed = false;
    try {
      const policy = await this.policies.getPolicy(user.tenantId);
      allowed = canReadResource(policy, resource, roles);
    } catch (err) {
      this.logger.error(
        `No se pudo cargar la política de lectura (tenant=${user.tenantId}): ${(err as Error).message}`,
      );
    }
    if (!allowed) throw this.forbidden(resource);
    return true;
  }

  private forbidden(resource: ReadResource) {
    return new ForbiddenException({
      error: 'READ_FORBIDDEN', params: { resource },
      message: `Tu rol no tiene acceso de lectura a ${resource}`,
      resource,
    });
  }
}
