import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ReadResource, UnmaskedReads } from '../../common/read-policy/read-resource.decorator';
import { FISCAL_DATA_BY_DESIGN } from './fiscal-data';
import { NumberingSyncDtoSchema } from '@realfy/shared';
import { Roles } from '../../common/auth/roles.decorator';
import { ADMIN_ONLY } from '../../common/auth/role-groups';
import { AuditOperation } from '../../common/audit/audit-operation.decorator';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { includeDeleted } from '../../common/prisma/soft-delete';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { parseOrThrow } from '../../common/validation/zod';
import { resolveEnvironment } from './arca/arca-environment';
import { EmissionService } from './emission.service';
import { BadRequestException, NotFoundException } from '@nestjs/common';

/**
 * Acciones de un administrador sobre las emisiones que no se resolvieron solas: ver los intentos sin resolver,
 * reintentar su conciliación y sincronizar la numeración de una serie con ARCA. Va antes que `InvoicesController` en
 * el módulo para que `emission-attempts` no se tome por un `:id`.
 *
 * Lo fiscal se rige por el recurso `invoices` de la política de lectura (docs/api.md).
 */
@ReadResource('invoices')
@UnmaskedReads(FISCAL_DATA_BY_DESIGN)
@Controller('invoices')
export class EmissionAdminController {
  constructor(
    private readonly emission: EmissionService,
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
  ) {}

  /** GET /invoices/emission-attempts — emisiones sin resolver (en curso o autorizadas sin guardar), con su estado. */
  @Roles(...ADMIN_ONLY)
  @Get('emission-attempts')
  async list() {
    return this.emission.listUnresolved(this.tenantContext.getTenantId()!);
  }

  /** POST /invoices/emission-attempts/:id/retry — reintenta la conciliación ahora, sin esperar el margen. */
  @Roles(...ADMIN_ONLY)
  @AuditOperation('emission-attempt-retry')
  @Post('emission-attempts/:id/retry')
  async retry(@Param('id') id: string, @Body() body: Record<string, unknown> = {}) {
    const tenantId = this.tenantContext.getTenantId()!;
    const outcome = await this.emission.retry(tenantId, id);
    const reason = typeof body?.['reason'] === 'string' ? body['reason'].trim().slice(0, 300) : undefined;
    await this.audit.record(this.prisma.client, {
      action: 'UPDATE',
      entity: 'EmissionAttempt',
      entityId: id,
      metadata: { operation: 'emission-attempt-retry', outcome: outcome.kind, ...(reason ? { reason } : {}) },
    });
    return { id, outcome: outcome.kind, ...('reason' in outcome ? { reason: outcome.reason } : {}) };
  }

  /**
   * POST /invoices/emission-attempts/:id/release — da por resuelto un intento que ya no puede estar vivo, con motivo y auditoría,
   * después de verificar en ARCA. Un intento que puede seguir vivo responde 409 `PAYMENT_INVOICE_IN_PROGRESS`.
   */
  @Roles(...ADMIN_ONLY)
  @AuditOperation('emission-attempt-release')
  @Post('emission-attempts/:id/release')
  async release(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.emission.releaseUnresolved(this.tenantContext.getTenantId()!, id, this.reasonOf(body), this.tenantContext.getUserId() ?? null);
  }

  /** POST /invoices/emission-attempts/:id/close — cierra un intento SIMULADO sin resolver, con motivo y auditoría. */
  @Roles(...ADMIN_ONLY)
  @AuditOperation('emission-attempt-close')
  @Post('emission-attempts/:id/close')
  async close(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const reason = this.reasonOf(body);
    await this.emission.closeSimulated(this.tenantContext.getTenantId()!, id, reason, this.tenantContext.getUserId() ?? null);
    return { id, closed: true };
  }

  /**
   * POST /invoices/emission-attempts/:id/save-without-reference — guarda un comprobante autorizado por ARCA y no guardado
   * sin la referencia perdida (cobro, liquidación o cuota borrados), con motivo y auditoría.
   */
  @Roles(...ADMIN_ONLY)
  @AuditOperation('emission-attempt-save-without-reference')
  @Post('emission-attempts/:id/save-without-reference')
  async saveWithoutReference(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const reason = this.reasonOf(body);
    const { comprobante, lostReferences } = await this.emission.saveWithoutReference(
      this.tenantContext.getTenantId()!,
      id,
      reason,
      this.tenantContext.getUserId() ?? null,
    );
    return { id, comprobanteId: comprobante.id, lostReferences };
  }

  private reasonOf(body: Record<string, unknown>): string {
    const reason = typeof body?.['reason'] === 'string' ? body['reason'].trim() : '';
    if (reason.length < 5 || reason.length > 300) {
      throw new BadRequestException({ error: 'REASON_REQUIRED', message: 'A reason of 5 to 300 characters is required' });
    }
    return reason;
  }

  /**
   * POST /invoices/numbering/sync — recorre desde el último número del sistema hasta el último de ARCA (con un tope por
   * llamada): lo propio se recupera y el resto se registra como comprobante externo. Exige confirmarlo.
   */
  @Roles(...ADMIN_ONLY)
  @AuditOperation('numbering-sync')
  @Post('numbering/sync')
  async sync(@Body() body: Record<string, unknown>) {
    const dto = parseOrThrow(NumberingSyncDtoSchema, body, 'Validation failed');
    const tenantId = this.tenantContext.getTenantId()!;
    // La numeración de un emisor dado de baja también se recupera: es lo que ya emitió (ADR-0020).
    const issuer = await this.prisma.client.arcaIssuer.findFirst({ where: { id: dto.issuerId, tenantId, ...includeDeleted() } });
    if (!issuer) throw new NotFoundException({ error: 'ISSUER_NOT_FOUND', message: 'Issuer not found' });
    const { environment } = await resolveEnvironment(this.prisma, tenantId);
    const series = { tenantId, issuerId: issuer.id, puntoDeVenta: dto.ptoVta, cbteTipo: dto.cbteTipo, environment };
    const result = await this.emission.syncNumbering(series, {
      cuit: issuer.cuit,
      businessName: issuer.businessName,
      fiscalCondition: issuer.fiscalCondition,
      businessAddress: issuer.businessAddress ?? null,
      ingresosBrutos: issuer.ingresosBrutos ?? null,
    });
    await this.audit.record(this.prisma.client, {
      action: 'CREATE',
      entity: 'Comprobante',
      entityId: issuer.id,
      metadata: { operation: 'numbering-sync', ...dto, environment, ...result },
    });
    return result;
  }
}
