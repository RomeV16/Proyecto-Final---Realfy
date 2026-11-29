import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AR_TIME_ZONE, MessageChannel, formatDateAR, personName, todayInAR } from '@realfy/shared';
import { CronBaseService } from '../../common/scheduler/cron.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantCron } from '../../common/scheduler/tenant-cron';
import { NotificationsService } from './notifications.service';
import { OutboxService } from '../../common/messaging/outbox.service';
import { findStaff } from '../../common/auth/find-staff';
import { BILLING_ROLES, MANAGEMENT_ROLES } from '../../common/auth/role-groups';
import { getEffectiveEndDate } from '../contracts/contract-terms';

/** Los avisos diarios salen a las 08:00 de Buenos Aires. */
const DAILY_08_AR = { timeZone: AR_TIME_ZONE } as const;

/**
 * Días antes del vencimiento de un contrato en que se avisa, uno por umbral:
 * al entrar en los 30 días, a los 15 y a los 7. Un contrato que se carga ya
 * dentro de un umbral recibe solo el aviso del umbral que le corresponde.
 */
const CONTRACT_EXPIRY_THRESHOLDS_DAYS = [30, 15, 7] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Umbral vigente: el más chico que todavía alcanza (a 20 días, 30; a 10, 15; a 3, 7). */
function contractExpiryThreshold(daysLeft: number): number | null {
  const ascending = [...CONTRACT_EXPIRY_THRESHOLDS_DAYS].sort((a, b) => a - b);
  return ascending.find((threshold) => daysLeft <= threshold) ?? null;
}

/**
 * Título del aviso de un umbral. Es parte de la clave de deduplicación
 * (usuario, contrato, tipo, umbral): la tabla no tiene una columna de umbral.
 */
function contractExpiryTitle(threshold: number): string {
  return `Contrato por vencer: faltan ${threshold} días o menos`;
}

@Injectable()
export class NotificationSchedulerService extends CronBaseService {
  protected readonly logger = new Logger(NotificationSchedulerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    private readonly outbox: OutboxService,
    private readonly tenantCron: TenantCron,
  ) {
    super();
  }

  /**
   * Daily at 08:00 Argentina time — Service due reminders.
   * Notifies Admin/Gerente users when a service due day is within 5 days.
   */
  @Cron('0 8 * * *', { name: 'service-due-reminders', ...DAILY_08_AR })
  async handleServiceDueReminders(): Promise<void> {
    await this.runGuarded(async () => {
      const start = Date.now();
      this.logger.log('Cron job started: service-due-reminders');
      let tenantsProcessed = 0;
      let notificationsCreated = 0;

      const today = new Date();
      const currentDay = today.getDate();

      const summary = await this.tenantCron.forEachActiveTenant('service-due-reminders', async (tenantId) => {
        // Find active services where dueDay is within 5 days of today
        const services = await this.prisma.client.service.findMany({
          where: {
            isActive: true,
            property: { deletedAt: null },
          },
          include: { property: { select: { title: true } } },
        });

        // Filter services whose dueDay is within 5 days
        const dueServices = services.filter((s: any) => {
          const diff = s.dueDay - currentDay;
          return diff >= 0 && diff <= 5;
        });

        if (dueServices.length === 0) return;

        // Get Admin/Gerente users in this tenant
        const users = await findStaff(this.prisma, tenantId, MANAGEMENT_ROLES, { id: true, email: true });

        for (const service of dueServices) {
          for (const user of users) {
            await this.notificationsService.createNotification({
              tenantId,
              userId: user.id,
              type: 'ServiceDueReminder',
              title: `Vencimiento de servicio: día ${service.dueDay}`,
              message: `El servicio ${service.serviceType} de ${service.property.title} vence el día ${service.dueDay} del mes.`,
              // El servicio no tiene pantalla propia: el aviso lleva a la ficha de su propiedad.
              entityType: 'Property',
              entityId: service.propertyId,
            });
            notificationsCreated++;
          }
        }
      });
      tenantsProcessed = summary.ok + summary.failed;

      this.logger.log(
        `Cron job completed: service-due-reminders in ${Date.now() - start}ms — tenants=${tenantsProcessed}, notifications=${notificationsCreated}`,
      );
    }, 'service-due-reminders');
  }

  /**
   * Daily at 08:00 Argentina time — Contract expiry warnings.
   * Notifies Admin/Gerente users once per contract and threshold (CONTRACT_EXPIRY_THRESHOLDS_DAYS).
   */
  @Cron('0 8 * * *', { name: 'contract-expiry-warnings', ...DAILY_08_AR })
  async handleContractExpiryWarnings(): Promise<void> {
    await this.runGuarded(async () => {
      const start = Date.now();
      this.logger.log('Cron job started: contract-expiry-warnings');
      let tenantsProcessed = 0;
      let notificationsCreated = 0;

      // Día calendario de Buenos Aires a medianoche UTC, como se guardan los vencimientos.
      const today = todayInAR();
      const horizon = new Date(today.getTime() + Math.max(...CONTRACT_EXPIRY_THRESHOLDS_DAYS) * DAY_MS);

      const summary = await this.tenantCron.forEachActiveTenant('contract-expiry-warnings', async (tenantId, tenant) => {
        const contracts = await this.prisma.client.contract.findMany({
          where: {
            status: 'Activo',
            // El fin efectivo: la prórroga de palabra mueve el aviso.
            OR: [
              { actualEndDate: { lte: horizon, gte: today } },
              { actualEndDate: null, endDate: { lte: horizon, gte: today } },
            ],
          },
          include: { property: { select: { title: true } } },
        });

        if (contracts.length === 0) return;

        const users = await findStaff(this.prisma, tenantId, MANAGEMENT_ROLES, { id: true, email: true });

        for (const contract of contracts) {
          const effectiveEnd = getEffectiveEndDate(contract);
          const daysLeft = Math.ceil((effectiveEnd.getTime() - today.getTime()) / DAY_MS);
          const threshold = contractExpiryThreshold(daysLeft);
          if (threshold === null) continue;
          const title = contractExpiryTitle(threshold);

          for (const user of users) {
            // Un aviso por usuario, contrato, umbral y fecha de fin: si ya salió no se repite, y con un fin
            // nuevo (una prórroga o una renovación) vuelve a avisar.
            const endText = `vence el ${formatDateAR(effectiveEnd)} (`;
            const alreadyNotified = await this.prisma.client.notification.findFirst({
              where: {
                userId: user.id,
                type: 'ContractExpiring',
                entityType: 'Contract',
                entityId: contract.id,
                title,
                message: { contains: endText },
              },
              select: { id: true },
            });
            if (alreadyNotified) continue;

            const created = await this.notificationsService.createNotification({
              tenantId,
              userId: user.id,
              type: 'ContractExpiring',
              title,
              message: `El contrato de ${contract.property.title} vence el ${formatDateAR(effectiveEnd)} (faltan ${daysLeft} días).`,
              entityType: 'Contract',
              entityId: contract.id,
            });
            if (!created) continue;
            notificationsCreated++;

            // El mail del aviso va por la bandeja de salida, uno por notificación.
            await this.mailStaff(created.id, {
              to: user.email,
              subject: `Contrato por vencer — ${contract.property.title}`,
              title,
              message: `El contrato de ${contract.property.title} vence el ${formatDateAR(effectiveEnd)} (faltan ${daysLeft} días). Por favor revise las opciones de renovación.`,
              tenantName: tenant.name,
            });
          }
        }
      });
      tenantsProcessed = summary.ok + summary.failed;

      this.logger.log(
        `Cron job completed: contract-expiry-warnings in ${Date.now() - start}ms — tenants=${tenantsProcessed}, notifications=${notificationsCreated}`,
      );
    }, 'contract-expiry-warnings');
  }

  /**
   * Daily at 08:00 Argentina time — Overdue liquidación detection.
   * Notifies Admin/Gerente/Liquidaciones users when a liquidación is overdue.
   */
  @Cron('0 8 * * *', { name: 'overdue-liquidaciones', ...DAILY_08_AR })
  async handleOverdueLiquidaciones(): Promise<void> {
    await this.runGuarded(async () => {
      const start = Date.now();
      this.logger.log('Cron job started: overdue-liquidaciones');
      let tenantsProcessed = 0;
      let notificationsCreated = 0;

      const today = new Date();

      const summary = await this.tenantCron.forEachActiveTenant('overdue-liquidaciones', async (tenantId, tenant) => {
        const liquidaciones = await this.prisma.client.liquidacion.findMany({
          where: {
            status: 'Enviada',
            dueDate: { lt: today },
          },
          include: {
            contract: {
              include: { property: { select: { title: true } } },
            },
          },
        });

        if (liquidaciones.length === 0) return;

        const users = await findStaff(this.prisma, tenantId, BILLING_ROLES, { id: true, email: true });

        for (const liq of liquidaciones) {
          const periodStr = liq.period.toLocaleDateString('es-AR', {
            month: 'long',
            year: 'numeric',
          });

          for (const user of users) {
            const created = await this.notificationsService.createNotification({
              tenantId,
              userId: user.id,
              type: 'LiquidacionOverdue',
              title: `Liquidación vencida: ${periodStr}`,
              message: `La liquidación de ${liq.contract.property.title} del período ${periodStr} está vencida (vencimiento: ${liq.dueDate.toLocaleDateString('es-AR')}).`,
              entityType: 'Liquidacion',
              entityId: liq.id,
            });
            if (!created) continue;
            notificationsCreated++;

            // El mail del aviso va por la bandeja de salida, uno por notificación.
            await this.mailStaff(created.id, {
              to: user.email,
              subject: `Liquidación vencida — ${liq.contract.property.title}`,
              title: `Liquidación vencida: ${periodStr}`,
              message: `La liquidación de ${liq.contract.property.title} del período ${periodStr} venció el ${liq.dueDate.toLocaleDateString('es-AR')}. Por favor gestione el cobro.`,
              tenantName: tenant.name,
            });
          }
        }
      });
      tenantsProcessed = summary.ok + summary.failed;

      this.logger.log(
        `Cron job completed: overdue-liquidaciones in ${Date.now() - start}ms — tenants=${tenantsProcessed}, notifications=${notificationsCreated}`,
      );
    }, 'overdue-liquidaciones');
  }

  /**
   * Daily at 08:00 Argentina time — Stale lead alerts.
   * Notifies assigned user (or Admin/Gerente fallback) when a lead has been
   * inactive in a stage longer than that stage's staleDays threshold.
   */
  @Cron('0 8 * * *', { name: 'stale-lead-alerts', ...DAILY_08_AR })
  async handleStaleLeadAlerts(): Promise<void> {
    await this.runGuarded(async () => {
      const start = Date.now();
      this.logger.log('Cron job started: stale-lead-alerts');
      let tenantsProcessed = 0;
      let notificationsCreated = 0;

      const now = new Date();

      const summary = await this.tenantCron.forEachActiveTenant('stale-lead-alerts', async (tenantId) => {
        // Find leads whose current stage has a staleDays threshold configured
        const leads = await this.prisma.client.lead.findMany({
          where: {
            status: { notIn: ['Convertido', 'Perdido'] },
            currentStage: { staleDays: { not: null } },
          },
          include: {
            currentStage: { select: { staleDays: true, name: true } },
            person: { select: { firstName: true, lastName: true } },
            assignedToUser: { select: { id: true } },
          },
        });

        for (const lead of leads) {
          const contactDate = new Date(
            lead.lastContactAt ?? lead.updatedAt,
          );
          const daysSinceContact = Math.floor(
            (now.getTime() - contactDate.getTime()) / (1000 * 60 * 60 * 24),
          );

          if (
            lead.currentStage.staleDays == null ||
            daysSinceContact <= lead.currentStage.staleDays
          ) {
            continue;
          }

          const leadName = personName(lead.person);
          const title = `Lead inactivo: ${leadName}`;
          const message = `El lead ${leadName} lleva ${daysSinceContact} días sin contacto en la etapa "${lead.currentStage.name}" (límite: ${lead.currentStage.staleDays} días).`;

          if (lead.assignedToUserId && lead.assignedToUser) {
            // Notify the assigned user
            await this.notificationsService.createNotification({
              tenantId,
              userId: lead.assignedToUser.id,
              type: 'StaleLeadAlert',
              title,
              message,
              entityType: 'Lead',
              entityId: lead.id,
            });
            notificationsCreated++;
          } else {
            // Fallback: notify Admin/Gerente users in this tenant
            const admins = await findStaff(this.prisma, tenantId, MANAGEMENT_ROLES, { id: true });

            for (const admin of admins) {
              await this.notificationsService.createNotification({
                tenantId,
                userId: admin.id,
                type: 'StaleLeadAlert',
                title,
                message,
                entityType: 'Lead',
                entityId: lead.id,
              });
              notificationsCreated++;
            }
          }
        }
      });
      tenantsProcessed = summary.ok + summary.failed;

      this.logger.log(
        `Cron job completed: stale-lead-alerts in ${Date.now() - start}ms — tenants=${tenantsProcessed}, notifications=${notificationsCreated}`,
      );
    }, 'stale-lead-alerts');
  }

  /**
   * Encola el mail de un aviso al personal (plantilla `staff_alert`) con una
   * clave por notificación. Un error al encolar no corta el barrido.
   */
  private async mailStaff(
    notificationId: string,
    m: { to: string; subject: string; title: string; message: string; tenantName: string },
  ): Promise<void> {
    try {
      await this.outbox.enqueue(this.prisma.client, {
        channel: MessageChannel.Email,
        templateKey: 'staff_alert',
        vars: { subject: m.subject, title: m.title, message: m.message, agency: m.tenantName },
        to: m.to,
        relatedType: 'Notification',
        relatedId: notificationId,
        idempotencyKey: `Notification:${notificationId}:Email`,
      });
    } catch (err) {
      this.logger.error(`Staff alert email not queued: notificationId=${notificationId} error=${(err as Error).message}`);
    }
  }
}
