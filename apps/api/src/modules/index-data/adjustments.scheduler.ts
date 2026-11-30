import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AR_TIME_ZONE, todayInAR } from '@realfy/shared';
import { CronBaseService } from '../../common/scheduler/cron.service';
import { TenantCron } from '../../common/scheduler/tenant-cron';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { notifyManagement } from '../messaging/notify-management';
import {
  AdjustmentApplied,
  AdjustmentSkipped,
  ContractAdjustmentService,
  type LegacyPending,
} from './contract-adjustment.service';
import { AdjustmentTrueUpService, TrueUpApplied, TrueUpWaiting } from './adjustment-trueup.service';

/** El aviso diario de los meses a revisar a mano: su `entityType` lleva a la pantalla de generar. */
export const LEGACY_PENDING_ENTITY = 'LegacyRentReviewPending';

const plural = (n: number, one: string, many: string) => (n === 1 ? `${n} ${one}` : `${n} ${many}`);

/** El texto del aviso: cuántos meses, en cuántos contratos, y que no se cobran solos. */
export function legacyPendingMessage(pending: LegacyPending): string {
  const months = plural(pending.count, 'mes anterior al cambio', 'meses anteriores al cambio');
  const contracts = plural(pending.contracts.length, 'contrato', 'contratos');
  return `Quedan ${months} sin resolver en ${contracts}: no se cobran ni se acreditan solos. Se resuelven en la pestaña Ajustes de cada contrato (la lista está en Liquidaciones, Generar mes).`;
}

export interface AdjustmentsRunSummary {
  tenantsProcessed: number;
  tenantsFailed: number;
  applied: AdjustmentApplied[];
  /** Ajustes que siguen pendientes, con los índices y meses que faltan. */
  skipped: AdjustmentSkipped[];
  trueUps: TrueUpApplied[];
  /** Provisorios que siguen esperando algún valor oficial. */
  trueUpsWaiting: TrueUpWaiting[];
  /** Meses aprobados antes del cambio que las correcciones dejaron para revisar a mano (también se avisan). */
  legacyToReview: { count: number; contracts: { contractId: string; periods: string[] }[] };
  /**
   * Todos los meses anteriores al cambio que siguen sin resolver, nuevos o no: cuántos, en cuántos
   * contratos y, por inmobiliaria, cuáles (el enlace de cada contrato es `/contracts/<id>?tab=ajustes`).
   * Mientras queden se avisa a Admin y Gerente una vez por día.
   */
  legacyPending: { count: number; contracts: number; tenants: ({ tenantId: string } & LegacyPending)[] };
}

/**
 * Todos los días a las 07:00 de Buenos Aires, después de la lectura de índices
 * de las 06:00: aplica los ajustes vencidos de cada inmobiliaria (con el índice
 * oficial, definitivos; solo con estimados, provisorios si la inmobiliaria
 * permite el pago a cuenta) y corrige los provisorios cuyo índice oficial ya se
 * publicó. Los contratos que quedan sin ajustar por falta de índice se informan.
 */
@Injectable()
export class AdjustmentsScheduler extends CronBaseService {
  protected readonly logger = new Logger(AdjustmentsScheduler.name);

  constructor(
    private readonly tenantCron: TenantCron,
    private readonly adjustments: ContractAdjustmentService,
    private readonly trueUps: AdjustmentTrueUpService,
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {
    super();
  }

  @Cron('0 7 * * *', { name: 'adjustments-daily', timeZone: AR_TIME_ZONE })
  async handleDailyAdjustments(): Promise<void> {
    await this.runGuarded(async () => {
      await this.run();
    }, 'adjustments-daily');
  }

  /** Lo que ejecutan el cron y `POST /adjustments/_run-now`. */
  async run(today: Date = todayInAR()): Promise<AdjustmentsRunSummary> {
    const start = Date.now();
    const summary: AdjustmentsRunSummary = {
      tenantsProcessed: 0,
      tenantsFailed: 0,
      applied: [],
      skipped: [],
      trueUps: [],
      trueUpsWaiting: [],
      legacyToReview: { count: 0, contracts: [] },
      legacyPending: { count: 0, contracts: 0, tenants: [] },
    };

    const tenants = await this.tenantCron.forEachActiveTenant('adjustments-daily', async (tenantId) => {
      const due = await this.adjustments.applyDueAdjustments(tenantId);
      const corrected = await this.trueUps.correctProvisionals(tenantId);
      summary.applied.push(...due.applied);
      summary.skipped.push(...due.skipped);
      summary.trueUps.push(...corrected.corrected);
      summary.trueUpsWaiting.push(...corrected.waiting);
      if (corrected.legacyToReview) {
        summary.legacyToReview.count += corrected.legacyToReview.count;
        summary.legacyToReview.contracts.push(...corrected.legacyToReview.contracts);
      }

      const pending = await this.legacyPending(tenantId, today);
      if (pending.count > 0) {
        summary.legacyPending.count += pending.count;
        summary.legacyPending.contracts += pending.contracts.length;
        summary.legacyPending.tenants.push({ tenantId, ...pending });
      }

      if (due.skipped.length > 0) {
        this.logger.warn(
          `Adjustments pending for lack of index data: tenantId=${tenantId} contracts=${due.skipped
            .map((s) => `${s.contractId}(${(s.missingPeriods ?? []).join(',')})`)
            .join(' ')}`,
        );
      }
    });
    summary.tenantsProcessed = tenants.ok;
    summary.tenantsFailed = tenants.failed;

    this.logger.log(
      `Adjustments run completed in ${Date.now() - start}ms — tenants=${tenants.ok}, applied=${summary.applied.length}, skipped=${summary.skipped.length}, trueUps=${summary.trueUps.length}, legacyPending=${summary.legacyPending.count} months in ${summary.legacyPending.contracts} contracts`,
    );
    return summary;
  }

  /**
   * Los meses anteriores al cambio que siguen sin resolver en la inmobiliaria y, si hay, el aviso a
   * Admin y Gerente. El aviso se identifica con el día (de Buenos Aires): la bandeja no repite el
   * mismo dentro de las 24 horas, así que llega una vez por día aunque el proceso se corra de nuevo.
   * Un error acá no deshace lo aplicado ni corta a la inmobiliaria: se registra y cuenta como cero.
   */
  private async legacyPending(tenantId: string, today: Date): Promise<LegacyPending> {
    try {
      const pending = await this.adjustments.legacyPending();
      if (pending.count === 0) return pending;
      this.logger.warn(`Months left to review by hand: tenantId=${tenantId} months=${pending.count} contracts=${pending.contracts.length}`);
      await notifyManagement(this.prisma, this.notifications, tenantId, {
        type: 'SystemAlert',
        title: 'Meses para revisar a mano pendientes',
        message: legacyPendingMessage(pending),
        entityType: LEGACY_PENDING_ENTITY,
        entityId: today.toISOString().slice(0, 10),
      });
      return pending;
    } catch (err) {
      this.logger.error(`Could not count the months left to review: tenantId=${tenantId}`, (err as Error).stack);
      return { count: 0, contracts: [] };
    }
  }
}
