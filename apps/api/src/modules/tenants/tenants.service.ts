import {
  Injectable,
  Logger,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import {
  CreateTenantSchema,
  UpdateTenantSchema,
  TenantTier,
} from '@realfy/shared';
import type { CreateTenantInput, UpdateTenantInput } from '@realfy/shared';
import { DEFAULT_PENALTY_CONFIG, PenaltyConfig } from './penalty-config.types';
import { ReadPolicyService } from '../../common/read-policy/read-policy.service';
import {
  normalizeTimeZone,
  ReadPolicySchema,
  READ_RESOURCES,
  canReadResource,
  OperationalDefaultsSchema,
} from '@realfy/shared';
import { parseOrThrow } from '../../common/validation/zod';
import { OperationalDefaultsService } from './operational-defaults.service';
import { claimSlugOrConflict, isSlugUniqueViolation, registrationSlug, slugTaken } from './tenant-slug';

/** Intentos de generar un identificador libre al crear una inmobiliaria. */
const SLUG_ATTEMPTS = 5;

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
   * Create a new tenant (inmobiliaria).
   * Called during onboarding after the user has registered.
   * Tier defaults to Professional (trial).
   */
  async create(data: unknown) {
    const validated: CreateTenantInput = parseOrThrow(CreateTenantSchema, data, 'Invalid tenant data');

    // Bypass tenant filter — we're creating a new tenant
    this.tenantContext.setBypassTenantFilter(true);
    try {
      // Con un identificador pedido se reclama tal cual (409 si es de otra); sin él se genera uno con sufijo
      // aleatorio y, ante una colisión, se vuelve a intentar con otro.
      for (let attempt = 0; attempt < SLUG_ATTEMPTS; attempt++) {
        const slug = validated.slug ?? registrationSlug(validated.name);
        try {
          const tenant = await this.prisma.baseClient.$transaction(async (tx: any) => {
            const created = await tx.tenant.create({
              data: {
                name: validated.name,
                slug,
                cuit: validated.cuit,
                province: validated.province,
                timezone: normalizeTimeZone(validated.timezone),
                currency: validated.currency ?? 'ARS',
                tier: validated.tier ?? TenantTier.Professional,
                brandPrimary: validated.brandPrimary,
                brandSecondary: validated.brandSecondary,
                logoUrl: validated.logoUrl,
              },
            });
            await claimSlugOrConflict(tx, created.id, slug);
            return created;
          });
          this.logger.log(`Tenant created: id=${tenant.id} name=${tenant.name} slug=${tenant.slug}`);
          return tenant;
        } catch (err) {
          if (!isSlugUniqueViolation(err) && !(err instanceof ConflictException && !validated.slug)) throw err;
          if (validated.slug) throw slugTaken(slug);
        }
      }
      throw new ConflictException({ error: 'SLUG_ALREADY_TAKEN', message: 'Could not generate a free slug' });
    } finally {
      this.tenantContext.setBypassTenantFilter(false);
    }
  }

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
      // El identificador se reclama en el historial y se escribe en la misma transacción: la unicidad de la
      // base decide una carrera, y uno que alguna vez fue de otra inmobiliaria no se asigna (409 `SLUG_ALREADY_TAKEN`).
      try {
        tenant = await this.prisma.baseClient.$transaction(async (tx: any) => {
          await claimSlugOrConflict(tx, id, validated.slug as string);
          return tx.tenant.update({ where: { id }, data: validated });
        });
      } catch (err) {
        if (isSlugUniqueViolation(err)) throw slugTaken(validated.slug);
        throw err;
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
    const validated = parseOrThrow(ReadPolicySchema, data, 'Invalid read policy');
    return this.readPolicies.setPolicy(this.requireTenantId(), validated);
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

  /** Recursos sensibles que el rol del usuario actual puede leer. */
  async getReadAccess() {
    const policy = await this.readPolicies.getPolicy(this.requireTenantId());
    const role = this.tenantContext.getUserRole() ?? null;
    return {
      role,
      resources: Object.fromEntries(
        READ_RESOURCES.map((r) => [r, canReadResource(policy, r, role)]),
      ),
    };
  }
}
