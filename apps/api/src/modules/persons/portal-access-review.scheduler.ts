import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { AR_TIME_ZONE } from '@realfy/shared';
import { CronBaseService } from '../../common/scheduler/cron.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantCron } from '../../common/scheduler/tenant-cron';
import { PortalAccessReviewService } from './portal-access-review.service';

const LOCK_KEY = 'realfy:portal-access-review';

export interface PortalAccessReviewSummary {
  tenantsProcessed: number;
  tenantsFailed: number;
  created: number;
  resolved: number;
  skipped?: boolean;
}

/**
 * Cada día revisa, por inmobiliaria, quién sigue con acceso al portal sin contrato vivo ni propiedad y avisa al equipo
 * (no corta ningún acceso). Un cerrojo de la base deja pasar una sola corrida a la vez en toda la flota; es idempotente:
 * una persona con revisión abierta no se vuelve a avisar.
 */
@Injectable()
export class PortalAccessReviewScheduler extends CronBaseService {
  protected readonly logger = new Logger(PortalAccessReviewScheduler.name);

  constructor(
    private readonly reviews: PortalAccessReviewService,
    private readonly tenantCron: TenantCron,
    private readonly prisma: PrismaService,
  ) {
    super();
  }

  /** Todos los días a las 06:00 de Buenos Aires, después de los vencimientos de contratos (05:30). */
  @Cron('0 6 * * *', { name: 'portal-access-review', timeZone: AR_TIME_ZONE })
  async handleDaily(): Promise<void> {
    await this.runGuarded(async () => {
      await this.runAll();
    }, 'portal-access-review');
  }

  /** Núcleo del proceso; `today` se puede fijar para probar. */
  async runAll(today: Date = new Date()): Promise<PortalAccessReviewSummary> {
    return this.prisma.baseClient.$transaction(
      async (tx) => {
        const rows = await tx.$queryRaw<Array<{ locked: boolean }>>(
          Prisma.sql`SELECT pg_try_advisory_xact_lock(hashtext(${LOCK_KEY})) AS locked`,
        );
        if (!rows[0]?.locked) {
          this.logger.log('Portal access review: otra corrida sigue en curso, esta se omite');
          return { tenantsProcessed: 0, tenantsFailed: 0, created: 0, resolved: 0, skipped: true };
        }
        let created = 0;
        let resolved = 0;
        const summary = await this.tenantCron.forEachActiveTenant('portal-access-review', async (tenantId) => {
          const run = await this.reviews.detectForTenant(tenantId, today);
          created += run.created;
          resolved += run.resolved;
        });
        this.logger.log(`Portal access review completed: tenants=${summary.ok} failed=${summary.failed} created=${created} resolved=${resolved}`);
        return { tenantsProcessed: summary.ok, tenantsFailed: summary.failed, created, resolved };
      },
      { timeout: 10 * 60 * 1000, maxWait: 10_000 },
    );
  }
}
