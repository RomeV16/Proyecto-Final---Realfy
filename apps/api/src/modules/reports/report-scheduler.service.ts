import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AR_TIME_ZONE, parseReportScheduleFilters, type ReportScheduleType } from '@realfy/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ReportsService } from './reports.service';
import { ReportExcelService } from './report-excel.service';
import { ReportPdfService } from './report-pdf.service';
import { CommonEmailService } from '../../common/email/common-email.service';
import { CronBaseService } from '../../common/scheduler/cron.service';
import { TenantCron } from '../../common/scheduler/tenant-cron';
import { computeNextRunAt } from './compute-next-run-at';
import { findReport } from './report-registry';

/** File extensions and MIME types for report formats */
const FORMAT_META: Record<string, { ext: string; mime: string }> = {
  excel: { ext: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  pdf: { ext: 'pdf', mime: 'application/pdf' },
};

type ScheduleType = ReportScheduleType;

/** Motivo de un correo que no salió, como código que la pantalla traduce. */
function deliveryCode(result: { status: string; reason?: string; error?: string }): string {
  if (result.status === 'skipped') return result.reason ?? 'EMAIL_NOT_CONFIGURED';
  return 'EMAIL_REJECTED';
}

@Injectable()
export class ReportSchedulerService extends CronBaseService {
  protected readonly logger = new Logger(ReportSchedulerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly reportsService: ReportsService,
    private readonly excelService: ReportExcelService,
    private readonly pdfService: ReportPdfService,
    private readonly emailService: CommonEmailService,
    private readonly tenantCron: TenantCron,
  ) {
    super();
  }

  /**
   * Daily at 09:00 Argentina time.
   * Finds all active schedules whose nextRunAt ≤ now, generates the report
   * in the requested format, and emails it to all recipients as an attachment.
   */
  @Cron('0 9 * * *', { name: 'scheduled-reports', timeZone: AR_TIME_ZONE })
  async handleScheduledReports(): Promise<void> {
    await this.runGuarded(() => this.sendDueReports(), 'scheduled-reports');
  }

  private async sendDueReports(): Promise<void> {
    const start = Date.now();
    this.logger.log('Cron job started: scheduled-reports');

    let processed = 0;
    let succeeded = 0;
    let failed = 0;

    await this.tenantCron.forEachActiveTenant('scheduled-reports', async (tenantId, tenant) => {
      // El cliente con extensión filtra por la inmobiliaria del contexto.
      const dueSchedules = await this.prisma.client.reportSchedule.findMany({
        where: {
          isActive: true,
          nextRunAt: { lte: new Date() },
        },
      });

      this.logger.log(`Found ${dueSchedules.length} due report schedule(s) for tenantId=${tenantId}`);

      for (const schedule of dueSchedules) {
        const scheduleStart = Date.now();
        processed++;

        try {
          const definition = findReport(schedule.reportType);
          if (!definition) {
            this.logger.warn(`Unknown report type: ${schedule.reportType}`, { scheduleId: schedule.id });
            await this.recordFailure(schedule.id, 'UNKNOWN_REPORT_TYPE', schedule.reportType);
            failed++;
            continue;
          }

          // Un envío sin lo que su reporte exige (el locador del estado de cuenta) no se intenta:
          // queda registrado para que se corrija, en lugar de fallar en silencio cada día.
          const parsed = parseReportScheduleFilters(schedule.reportType as ScheduleType, schedule.filters);
          if (!parsed.ok) {
            await this.recordFailure(schedule.id, 'FILTERS_INVALID', parsed.issues.map((i) => i.path).join(', '));
            failed++;
            continue;
          }

          const reportData = await this.reportsService[definition.method](parsed.filters);

          // Generate file buffer
          const format = schedule.format || 'excel';
          const buffer =
            format === 'pdf'
              ? await this.pdfService.generatePdf(reportData)
              : await this.excelService.generateExcel(reportData);

          const meta = FORMAT_META[format] ?? FORMAT_META.excel;
          const dateStr = new Date().toISOString().slice(0, 10);
          const filename = `${definition.fileName}-${dateStr}.${meta.ext}`;

          // Email to each recipient
          const htmlBody = `
            <h2>Reporte Programado: ${reportData.title}</h2>
            <p>Se adjunta el reporte <strong>${reportData.title}</strong> generado el ${dateStr}.</p>
            <p>Organización: ${tenant.name ?? 'N/A'}</p>
            <p>Frecuencia: ${schedule.frequency}</p>
            <p style="color:#888;font-size:12px;">Este email fue generado automáticamente por el sistema de reportes programados.</p>
          `;

          let emailsSent = 0;
          const undelivered: Array<{ to: string; code: string }> = [];
          for (const recipient of schedule.recipients) {
            const result = await this.emailService.send({
              to: recipient,
              subject: `Reporte: ${reportData.title} — ${dateStr}`,
              html: htmlBody,
              attachments: [{ filename, content: buffer }],
            });
            if (result.status === 'sent') emailsSent++;
            else undelivered.push({ to: recipient, code: deliveryCode(result) });
          }

          // Si no llegó a nadie no se da por enviado: el cronograma no avanza y el motivo queda a la vista.
          if (emailsSent === 0) {
            await this.recordFailure(
              schedule.id,
              undelivered[0]?.code ?? 'EMAIL_REJECTED',
              undelivered.map((u) => u.to).join(', '),
            );
            failed++;
            continue;
          }

          await this.prisma.client.reportSchedule.update({
            where: { id: schedule.id },
            data: {
              lastRunAt: new Date(),
              lastAttemptAt: new Date(),
              nextRunAt: computeNextRunAt(schedule.frequency),
              // Llegó a algunos: se avanza para no repetirlo a quienes ya lo recibieron.
              lastStatus: undelivered.length > 0 ? 'partial' : 'ok',
              lastError:
                undelivered.length > 0
                  ? `${undelivered[0].code}: ${undelivered.map((u) => u.to).join(', ')}`
                  : null,
            },
          });

          succeeded++;
          this.logger.log('Report schedule processed', {
            scheduleId: schedule.id,
            reportType: schedule.reportType,
            format,
            recipientCount: schedule.recipients.length,
            emailsSent,
            durationMs: Date.now() - scheduleStart,
          });
        } catch (err) {
          failed++;
          await this.recordFailure(schedule.id, 'REPORT_FAILED', (err as Error).message).catch(() => undefined);
          this.logger.error(
            `Report schedule failed: ${schedule.id}`,
            {
              scheduleId: schedule.id,
              reportType: schedule.reportType,
              tenantId,
              error: (err as Error).message,
              stack: (err as Error).stack,
            },
          );
        }
      }
    });

    this.logger.log(
      `Cron job completed: scheduled-reports in ${Date.now() - start}ms — processed=${processed}, succeeded=${succeeded}, failed=${failed}`,
    );
  }

  /** Deja el intento fallido registrado; `nextRunAt` no se mueve, así que se reintenta en la próxima corrida. */
  private async recordFailure(scheduleId: string, code: string, detail?: string): Promise<void> {
    await this.prisma.client.reportSchedule.update({
      where: { id: scheduleId },
      data: {
        lastAttemptAt: new Date(),
        lastStatus: 'failed',
        lastError: detail ? `${code}: ${detail}`.slice(0, 500) : code,
      },
    });
  }
}
