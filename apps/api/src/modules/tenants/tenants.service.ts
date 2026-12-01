import {
  Injectable,
  Logger,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { UpdateTenantSchema, primaryUserRole } from '@realfy/shared';
import type { UpdateTenantInput } from '@realfy/shared';
import { DEFAULT_PENALTY_CONFIG, PenaltyConfig } from './penalty-config.types';
import { ReadPolicyService } from '../../common/read-policy/read-policy.service';
import {
  ReadPolicySchema,
  READ_RESOURCES,
  canReadResource,
  OperationalDefaultsSchema,
  UserRole,
  type ReadResource,
} from '@realfy/shared';
import { parseOrThrow } from '../../common/validation/zod';
import { OperationalDefaultsService } from './operational-defaults.service';
import {
  MAX_SLUG_HISTORY,
  SLUG_CHANGE_INTERVAL_MS,
  claimSlugOrConflict,
  isReservedSlug,
  isSlugUniqueViolation,
  slugTaken,
} from './tenant-slug';

@Injectable()
export class TenantsService {
  private readonly logger = new Logger(TenantsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly readPolicies: ReadPolicyService,
    private readonly operationalDefaults: OperationalDefaultsService,
  ) {}

  /**
   * Update the current user's tenant (branding, settings).
   * Only updates own tenant — enforced by Prisma Extension.
   */
  async update(id: string, data: unknown) {
    const validated: UpdateTenantInput = parseOrThrow(UpdateTenantSchema, data, 'Invalid tenant data');

    const tenantId = this.tenantContext.getTenantId();
    if (tenantId !== id) {
      throw new ForbiddenException({
        error: 'TENANT_CONTEXT_REQUIRED',
        message: 'Cannot update a tenant that is not your own',
      });
    }

    let tenant;
    if (validated.slug) {
      const current = await this.prisma.baseClient.tenant.findUnique({
        where: { id },
        select: { slug: true },
      });
      // Repetir el identificador actual no es un cambio.
      if (current?.slug === validated.slug) {
        const { slug: _same, ...rest } = validated;
        tenant = Object.keys(rest).length
          ? await this.prisma.client.tenant.update({ where: { id }, data: rest })
          : await this.prisma.client.tenant.findUniqueOrThrow({ where: { id } });
      } else {
        if (isReservedSlug(validated.slug)) {
          throw new BadRequestException({
            error: 'SLUG_RESERVED', params: { slug: validated.slug },
            message: `Slug "${validated.slug}" is reserved and cannot be used`,
          });
        }
        // El identificador se reclama en el historial y se escribe en la misma transacción: la unicidad de la
        // base decide una carrera, y uno que alguna vez fue de otra inmobiliaria no se asigna (409 `SLUG_ALREADY_TAKEN`).
        // Lo primero es una actualización condicional de la fila de la inmobiliaria: solo pasa si no cambió el
        // identificador en las últimas 24 horas, y además toma el bloqueo de la fila, así que dos pedidos
        // simultáneos se serializan (el segundo ve el cambio del primero y recibe 409) y el tope de anteriores se
        // cuenta sin cruce.
        try {
          tenant = await this.prisma.baseClient.$transaction(async (tx: any) => {
            const now = new Date();
            const gate = await tx.tenant.updateMany({
              where: {
                id,
                OR: [{ slugChangedAt: null }, { slugChangedAt: { lt: new Date(now.getTime() - SLUG_CHANGE_INTERVAL_MS) } }],
              },
              data: { slugChangedAt: now },
            });
            if (gate.count === 0) {
              throw new ConflictException({
                error: 'SLUG_CHANGE_TOO_SOON',
                message: 'The slug was changed less than 24 hours ago; try again later',
              });
            }
            const owned = await tx.tenantSlug.findUnique({ where: { slug: validated.slug as string }, select: { tenantId: true } });
            if (owned?.tenantId !== id) {
              // Un identificador nuevo suma una fila al historial: con 5 anteriores más el vigente no entran más.
              const rows = await tx.tenantSlug.count({ where: { tenantId: id } });
              if (rows > MAX_SLUG_HISTORY) {
                throw new ConflictException({
                  error: 'SLUG_HISTORY_LIMIT', params: { max: MAX_SLUG_HISTORY },
                  message: `A tenant can keep at most ${MAX_SLUG_HISTORY} previous slugs`,
                });
              }
            }
            await claimSlugOrConflict(tx, id, validated.slug as string);
            return tx.tenant.update({ where: { id }, data: validated });
          });
        } catch (err) {
          if (isSlugUniqueViolation(err)) throw slugTaken(validated.slug);
          throw err;
        }
      }
    } else {
      tenant = await this.prisma.client.tenant.update({
        where: { id },
        data: validated,
      });
    }

    this.logger.log(`Tenant updated: id=${tenant.id}`);
    return tenant;
  }

  /**
   * Get the current user's tenant with full details.
   */
  async findMine() {
    const tenantId = this.tenantContext.getTenantId();
    if (!tenantId) {
      throw new ForbiddenException({
        error: 'TENANT_CONTEXT_REQUIRED',
        message: 'Tenant context is required',
      });
    }

    return this.prisma.client.tenant.findFirst({
      where: { id: tenantId },
    });
  }

  /**
   * Get the penalty configuration for a tenant.
   * Returns DEFAULT_PENALTY_CONFIG if no config has been set.
   */
  async getPenaltyConfig(tenantId: string): Promise<PenaltyConfig> {
    this.tenantContext.setBypassTenantFilter(true);
    try {
      const tenant = await this.prisma.baseClient.tenant.findUnique({
        where: { id: tenantId },
      });

      if (!tenant) {
        throw new NotFoundException({
          error: 'TENANT_NOT_FOUND',
          message: `Tenant ${tenantId} not found`,
        });
      }

      const config = (tenant as any).penaltyConfig;
      return config ?? DEFAULT_PENALTY_CONFIG;
    } finally {
      this.tenantContext.setBypassTenantFilter(false);
    }
  }

  /**
   * Update the penalty configuration for a tenant.
   */
  async updatePenaltyConfig(
    tenantId: string,
    dto: PenaltyConfig,
  ): Promise<PenaltyConfig> {
    this.tenantContext.setBypassTenantFilter(true);
    try {
      const updated = await this.prisma.baseClient.tenant.update({
        where: { id: tenantId },
        data: { penaltyConfig: dto as any },
      });

      return (updated as any).penaltyConfig as PenaltyConfig;
    } finally {
      this.tenantContext.setBypassTenantFilter(false);
    }
  }

  private requireTenantId(): string {
    const tenantId = this.tenantContext.getTenantId();
    if (!tenantId) {
      throw new ForbiddenException({
        error: 'TENANT_CONTEXT_REQUIRED',
        message: 'Tenant context is required',
      });
    }
    return tenantId;
  }

  /** Política de lectura vigente de la inmobiliaria (por defecto si no hay). */
  async getReadPolicy() {
    return this.readPolicies.getPolicy(this.requireTenantId());
  }

  async updateReadPolicy(data: unknown) {
    const tenantId = this.requireTenantId();
    // Una web anterior al recurso de los archivos de documentos manda la política sin él: se conserva el valor vigente
    // (no se abre ni se cierra nada sin que el Admin lo vea). Cualquier otro recurso faltante sigue siendo un 400.
    let body = data;
    if (data && typeof data === 'object' && !Array.isArray(data) && !('persons.files' in data)) {
      body = { ...data, 'persons.files': (await this.readPolicies.getPolicy(tenantId))['persons.files'] };
    }
    const validated = parseOrThrow(ReadPolicySchema, body, 'Invalid read policy');
    return this.readPolicies.setPolicy(tenantId, validated);
  }

  /** Valores por defecto vigentes de la inmobiliaria (los del código si no guardó nada). */
  async getOperationalDefaults() {
    return this.operationalDefaults.get(this.requireTenantId());
  }

  /** Reemplaza los valores por defecto; lo que falte se completa con los del código. */
  async updateOperationalDefaults(data: unknown) {
    const tenantId = this.requireTenantId();
    // La publicación (portales, privacidad), la bandeja de consultas y la obtención automática
    // de boletas se editan en su propia pantalla: el formulario de valores por defecto no las
    // manda y no debe borrarlas.
    let body = data;
    if (data && typeof data === 'object') {
      const current = await this.operationalDefaults.get(tenantId);
      const kept: Record<string, unknown> = {};
      if (!('publication' in data)) kept.publication = current.publication;
      if (!('inbox' in data)) kept.inbox = current.inbox;
      if (!('billFetching' in data)) kept.billFetching = current.billFetching;
      body = { ...data, ...kept };
    }
    const validated = parseOrThrow(OperationalDefaultsSchema, body, 'Invalid operational defaults');
    return this.operationalDefaults.set(tenantId, validated);
  }

  /**
   * Recursos sensibles que el usuario actual puede leer: los que alguno de sus roles lee (unión). Con Admin entre sus
   * roles lee todo (por esquema), aunque la política guardada no se pueda cargar; sin él, en ese caso, nada (como
   * responde la API). `role` es el rol principal, para la web que todavía lee uno solo.
   */
  async getReadAccess() {
    const tenantId = this.requireTenantId();
    const roles = [...this.tenantContext.getUserRoles()];
    const allowed = roles.includes(UserRole.Admin) ? () => true : await this.readableBy(tenantId, roles);
    return {
      role: primaryUserRole(roles),
      roles,
      resources: Object.fromEntries(READ_RESOURCES.map((r) => [r, allowed(r)])),
    };
  }

  private async readableBy(tenantId: string, roles: readonly string[]): Promise<(resource: ReadResource) => boolean> {
    try {
      const policy = await this.readPolicies.getPolicy(tenantId);
      return (resource) => canReadResource(policy, resource, roles);
    } catch {
      return () => false;
    }
  }
}
