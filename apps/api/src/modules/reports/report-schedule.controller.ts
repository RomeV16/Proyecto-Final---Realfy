import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  BadRequestException,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { includeDeleted, softDeleteData } from '../../common/prisma/soft-delete';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { Roles } from '../../common/auth/roles.decorator';
import {
  CreateReportScheduleSchema,
  UpdateReportScheduleSchema,
  parseReportScheduleFilters,
  PersonRole,
  type ReportScheduleType,
} from '@realfy/shared';
import { recipientsOutsideTeam, RECIPIENT_NOT_ALLOWED } from './report-recipients';
import { computeNextRunAt } from './compute-next-run-at';
import { MANAGEMENT_ROLES } from '../../common/auth/role-groups';

@Controller('report-schedules')
export class ReportScheduleController {
  private readonly logger = new Logger(ReportScheduleController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /**
   * Filtros del envío validados contra lo que su tipo de reporte exige, y con cada id
   * comprobado contra la inmobiliaria: un envío con un dato que no existe nunca se enviaría.
   */
  private async cleanFilters(type: ReportScheduleType, filters: unknown): Promise<Record<string, string>> {
    const parsed = parseReportScheduleFilters(type, filters);
    if (!parsed.ok) {
      throw new BadRequestException({
        error: 'REPORT_FILTERS_INVALID',
        message: `The ${type} report needs: ${parsed.issues.map((issue) => issue.path).join(', ')}`,
        fields: parsed.issues.map((issue) => issue.path),
      });
    }
    const checks: Array<[string, () => Promise<unknown>]> = [
      // El locador de un envío periódico tiene que seguir vivo: un envío a quien ya no existe fallaría siempre. La
      // propiedad puede estar eliminada (su historia sigue siendo un reporte válido).
      ['ownerId', () => this.prisma.client.person.findFirst({
          where: { id: parsed.filters.ownerId, roles: { some: { role: PersonRole.Propietario } } },
        })],
      ['propertyId', () => this.prisma.client.property.findFirst({ where: { id: parsed.filters.propertyId, ...includeDeleted() } })],
      ['contractId', () => this.prisma.client.contract.findFirst({ where: { id: parsed.filters.contractId } })],
      ['pipelineId', () => this.prisma.client.pipeline.findFirst({ where: { id: parsed.filters.pipelineId } })],
    ];
    for (const [field, lookup] of checks) {
      if (parsed.filters[field] && !(await lookup())) {
        throw new BadRequestException({
          error: 'REPORT_FILTERS_INVALID',
          message: `${field} does not exist or is not available`,
          fields: [field],
        });
      }
    }
    return parsed.filters;
  }

  /** Los destinatarios tienen que ser usuarios activos de la inmobiliaria: 400 sin repetir las direcciones. */
  private async assertRecipientsInTeam(recipients: readonly string[]): Promise<void> {
    const outside = await recipientsOutsideTeam(this.prisma, recipients);
    if (outside.length > 0) {
      throw new BadRequestException({
        error: RECIPIENT_NOT_ALLOWED,
        message: `${outside.length} recipient(s) are not active users of the organization`,
        count: outside.length,
      });
    }
  }

  /**
   * GET /report-schedules — list all schedules for the current tenant.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Get()
  async findAll() {
    const tenantId = this.tenantContext.getTenantId()!;
    const rows = await this.prisma.client.reportSchedule.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
    });
    // Los envíos viejos guardaron las direcciones en el motivo: no se muestran, solo el código.
    return rows.map((row: any) =>
      typeof row.lastError === 'string' && row.lastError.includes('@')
        ? { ...row, lastError: row.lastError.split(':')[0] }
        : row,
    );
  }

  /**
   * POST /report-schedules — create a new schedule.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Post()
  async create(@Body() body: unknown) {
    let data: any;
    try {
      data = CreateReportScheduleSchema.parse(body);
    } catch (err: any) {
      // Si lo único que falta o está mal son los filtros que el reporte exige, el código es el de los filtros (el
      // mismo que da la edición): la pantalla marca el campo.
      const issues: Array<{ path: Array<string | number> }> = err.errors ?? [];
      const filterFields = issues.filter((i) => i.path[0] === 'filters' && i.path.length > 1).map((i) => String(i.path[1]));
      if (issues.length > 0 && filterFields.length === issues.length) {
        throw new BadRequestException({
          error: 'REPORT_FILTERS_INVALID',
          message: `The ${String((body as { reportType?: unknown })?.reportType)} report needs: ${filterFields.join(', ')}`,
          fields: filterFields,
        });
      }
      throw new BadRequestException({
        error: 'VALIDATION_ERROR',
        message: 'Invalid report schedule payload',
        details: err.errors ?? err.message,
      });
    }

    const tenantId = this.tenantContext.getTenantId()!;
    const nextRunAt = computeNextRunAt(data.frequency);
    const filters = await this.cleanFilters(data.reportType, data.filters);
    await this.assertRecipientsInTeam(data.recipients);

    const schedule = await this.prisma.client.reportSchedule.create({
      data: {
        tenantId,
        reportType: data.reportType,
        frequency: data.frequency,
        recipients: data.recipients,
        filters,
        format: data.format,
        nextRunAt,
      },
    });

    this.logger.log('Report schedule created', {
      tenantId,
      scheduleId: schedule.id,
      reportType: schedule.reportType,
      frequency: schedule.frequency,
    });

    return schedule;
  }

  /**
   * PATCH /report-schedules/:id — update a schedule.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: unknown) {
    let data: any;
    try {
      data = UpdateReportScheduleSchema.parse(body);
    } catch (err: any) {
      throw new BadRequestException({
        error: 'VALIDATION_ERROR',
        message: 'Invalid report schedule update',
        details: err.errors ?? err.message,
      });
    }

    const tenantId = this.tenantContext.getTenantId()!;

    // Verify ownership
    const existing = await this.prisma.client.reportSchedule.findFirst({
      where: { id, tenantId },
    });
    if (!existing) {
      throw new NotFoundException('Report schedule not found');
    }

    const updateData: any = { ...data };
    if (data.recipients) await this.assertRecipientsInTeam(data.recipients);

    // El tipo o los filtros cambian juntos: lo que queda tiene que ser válido para el tipo resultante.
    if (data.reportType || data.filters) {
      const type = (data.reportType ?? existing.reportType) as ReportScheduleType;
      updateData.filters = await this.cleanFilters(type, data.filters ?? existing.filters);
    }

    // Recompute nextRunAt if frequency changed
    if (data.frequency && data.frequency !== existing.frequency) {
      updateData.nextRunAt = computeNextRunAt(data.frequency);
    }

    const schedule = await this.prisma.client.reportSchedule.update({
      where: { id },
      data: updateData,
    });

    this.logger.log('Report schedule updated', {
      tenantId,
      scheduleId: id,
    });

    return schedule;
  }

  /**
   * DELETE /report-schedules/:id — eliminación lógica (ADR-0020): la fila queda con `deletedAt` y `deletedById`,
   * sale del listado y el proceso diario no la toma. `isActive` sigue diciendo solo si estaba pausado.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Delete(':id')
  async remove(@Param('id') id: string) {
    const tenantId = this.tenantContext.getTenantId()!;

    const existing = await this.prisma.client.reportSchedule.findFirst({
      where: { id, tenantId },
    });
    if (!existing) {
      throw new NotFoundException('Report schedule not found');
    }

    await this.prisma.client.reportSchedule.update({
      where: { id },
      data: softDeleteData(this.tenantContext.getUserId()),
    });

    this.logger.log('Report schedule deleted', {
      tenantId,
      scheduleId: id,
    });

    return { deleted: true };
  }
}
