import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Logger,
  Query,
  Req,
} from '@nestjs/common';
import { canReadResource, userRolesOf } from '@realfy/shared';
import type { ReadResource as ReadResourceName } from '@realfy/shared';
import { Roles } from '../../common/auth/roles.decorator';
import { PrismaService } from '../../common/prisma/prisma.service';
import { MANAGEMENT_ROLES } from '../../common/auth/role-groups';
import { entityAliases } from '../../common/audit/audit-entity';
import { AUDIT_MASKABLE_RESOURCES, maskAuditChanges } from '../../common/audit/audit-mask';
import { ReadPolicyService } from '../../common/read-policy/read-policy.service';
import { ReadResource } from '../../common/read-policy/read-resource.decorator';
import { auditSealCutoff } from '../../common/pii/audit-seal-cutoff';
import { PiiService } from '../../common/pii/pii.service';
import { AccessLogService } from '../../common/files/access-log.service';

const AUDIT_ACTIONS = ['CREATE', 'UPDATE', 'DELETE'] as const;
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Una fecha sola (`2026-11-29`) abarca el día argentino completo; un instante se usa tal cual. */
function boundary(value: string, edge: 'start' | 'end'): Date {
  if (!DATE_ONLY_RE.test(value)) return new Date(value);
  return new Date(edge === 'start' ? `${value}T00:00:00.000-03:00` : `${value}T23:59:59.999-03:00`);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller('audit-logs')
export class AuditLogsController {
  private readonly logger = new Logger(AuditLogsController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: ReadPolicyService,
    private readonly pii: PiiService,
    private readonly accessLog: AccessLogService,
  ) {}

  /**
   * GET /audit-logs — List audit entries for the current tenant.
   * Supports filtering by entity, date range, and pagination.
   * Auto-filtered by tenant_id via Prisma Extension. El contenido de `changes` sale
   * enmascarado según la política de lectura del rol de quien consulta (datos de
   * documento y cuentas bancarias de personas, comisión del contrato); se guarda completo, con los datos personales sellados:
   * se abren al leer, solo los que el rol puede ver.
   */
  @Roles(...MANAGEMENT_ROLES)
  @ReadResource('audit')
  @Get()
  async findAll(
    @Req() req: { user?: { roles?: unknown; tenantId?: string } },
    @Query('entity') entity?: string | string[],
    @Query('action') action?: string,
    @Query('userId') userId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    if (entity !== undefined && typeof entity !== 'string') {
      throw new BadRequestException({
        error: 'VALIDATION_ERROR',
        message: 'entity debe ser un solo nombre de entidad',
      });
    }
    if (action !== undefined && !(AUDIT_ACTIONS as readonly string[]).includes(action)) {
      throw new BadRequestException({ error: 'VALIDATION_ERROR', message: 'action must be CREATE, UPDATE or DELETE' });
    }
    if (userId !== undefined && !UUID_RE.test(userId)) {
      throw new BadRequestException({ error: 'VALIDATION_ERROR', message: 'userId must be a UUID' });
    }
    for (const [name, value] of [['from', from], ['to', to]] as const) {
      if (value && Number.isNaN(new Date(value).getTime())) {
        throw new BadRequestException({ error: 'VALIDATION_ERROR', message: `${name} must be a valid date` });
      }
    }
    const pageNum = Math.max(1, parseInt(page || '1', 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit || '20', 10) || 20));
    const skip = (pageNum - 1) * limitNum;

    const where: Record<string, any> = {};

    if (entity) {
      // Los registros anteriores al mapa de entidades usan el nombre derivado de la URL.
      const names = entityAliases(entity);
      where.entity = names.length > 1 ? { in: names } : entity;
    }

    if (action) where.action = action;
    if (userId) where.userId = userId;

    if (from || to) {
      where.createdAt = {};
      if (from) {
        where.createdAt.gte = boundary(from, 'start');
      }
      if (to) {
        where.createdAt.lte = boundary(to, 'end');
      }
    }

    const restricted = await this.restrictedResources(req.user);

    const [items, total] = await Promise.all([
      this.prisma.client.auditLog.findMany({
        where,
        // La versión de la clave no sale en ninguna respuesta; acá se lee solo para saber si la fila pasó por el sellado.
        omit: { piiKeyVersion: false },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limitNum,
      }),
      this.prisma.client.auditLog.count({ where }),
    ]);

    const unreadable = new Set<string>();
    // Una fila sin revisar (`NULL`) creada después del corte no es una fila vieja: se trata como sellada, así un texto en claro
    // bajo una clave sensible sale como ilegible y queda en el registro de accesos sensibles en lugar de mostrarse como válido.
    const cutoff = items.some((row: any) => row.piiKeyVersion == null) ? await auditSealCutoff(this.prisma.baseClient) : null;
    const shown = items.map((row: any) => {
      const { piiKeyVersion, ...rest } = row;
      const sealedRow = piiKeyVersion != null || (cutoff !== null && row.createdAt > cutoff);
      // Primero se tapa lo que el rol no puede leer (sin descifrarlo) y recién después se abre lo sellado que queda.
      const changes = this.openChanges(row, sealedRow, maskAuditChanges(row.entity, row.changes, restricted), unreadable);
      return { ...rest, changes };
    });
    await this.reportUnreadable(req.user, unreadable);

    return {
      items: shown,
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum),
    };
  }

  /**
   * GET /audit-logs/entities — Nombres de entidad con registros en la auditoría de la
   * inmobiliaria (para el filtro de la pantalla).
   */
  @Roles(...MANAGEMENT_ROLES)
  @ReadResource('audit')
  @Get('entities')
  async entities() {
    const rows = await this.prisma.client.auditLog.groupBy({ by: ['entity'], orderBy: { entity: 'asc' } });
    return rows.map((r: { entity: string }) => r.entity);
  }

  /** Abre los datos personales sellados de un registro; un sellado ilegible sale como `{ $unreadable: true }` y queda en el registro de seguridad. */
  private openChanges(row: { id: string; tenantId: string; entity: string }, sealedRow: boolean, masked: unknown, unreadable: Set<string>): unknown {
    if (masked == null) return masked;
    return this.pii.openAuditChanges(row.tenantId, row.id, masked, () => unreadable.add(`${row.tenantId}:${row.id}`), { sealedRow, entityType: row.entity });
  }

  /** Cada registro con un valor sellado ilegible (o un texto en claro en una fila sellada) deja una fila en el registro de accesos sensibles. */
  private async reportUnreadable(user: { id?: string; userId?: string; roles?: unknown } | undefined, unreadable: ReadonlySet<string>): Promise<void> {
    const roles = userRolesOf(user);
    for (const key of unreadable) {
      const [tenantId, auditId] = key.split(':');
      await this.accessLog.recordQuietly({
        tenantId,
        resource: 'audit.sealed',
        subjectId: auditId,
        actor: { type: 'Staff', id: user?.id ?? user?.userId ?? null, role: roles[0] ?? null },
        action: 'View',
        outcome: 'Denied',
        reason: 'DECRYPT_FAILED',
      });
    }
  }

  /** Recursos sensibles que ninguno de los roles de quien consulta puede leer; si la política no carga, falla cerrado. */
  private async restrictedResources(user: { roles?: unknown; tenantId?: string } | undefined): Promise<ReadResourceName[]> {
    const roles = userRolesOf(user);
    if (!roles.length || !user?.tenantId) return [...AUDIT_MASKABLE_RESOURCES];
    try {
      const policy = await this.policies.getPolicy(user.tenantId);
      return AUDIT_MASKABLE_RESOURCES.filter((r) => !canReadResource(policy, r, roles));
    } catch (err) {
      this.logger.error(`No se pudo cargar la política de lectura (tenant=${user.tenantId}): ${(err as Error).message}`);
      throw new ForbiddenException({
        error: 'READ_FORBIDDEN',
        message: 'No se pudo verificar el acceso de lectura',
      });
    }
  }
}
