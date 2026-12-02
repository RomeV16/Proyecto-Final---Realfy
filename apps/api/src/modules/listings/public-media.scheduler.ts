import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Cron } from '@nestjs/schedule';
import { AR_TIME_ZONE } from '@realfy/shared';
import { PublicMediaService, type PublicMediaSyncResult } from '../../common/files/public-media.service';
import { CronBaseService } from '../../common/scheduler/cron.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantCron } from '../../common/scheduler/tenant-cron';

const LOCK_KEY = 'realfy:public-media-sync';
const LOCK_HOLD_MS = 6 * 60 * 60 * 1000;

/**
 * Cada 15 minutos recorre las inmobiliarias y deja las copias públicas de las fotos como corresponde: retira las de
 * los avisos que vencieron (`expiresAt` se evalúa al leer, no cambia nada en la base) y las de las operaciones que
 * dejaron de estar disponibles por un camino que no pasa por la propiedad (un contrato activado, una venta cerrada).
 * Una pasada que sigue en curso (la carga inicial de muchas fotos) retiene un cerrojo de la base: la que arranca
 * mientras tanto no hace nada. También recorre las inmobiliarias dadas de baja, solo para retirar sus copias.
 */
@Injectable()
export class PublicMediaScheduler extends CronBaseService {
  protected readonly logger = new Logger(PublicMediaScheduler.name);

  constructor(
    private readonly publicMedia: PublicMediaService,
    private readonly tenantCron: TenantCron,
    private readonly prisma: PrismaService,
  ) {
    super();
  }

  @Cron('*/15 * * * *', { name: 'public-media-sync', timeZone: AR_TIME_ZONE })
  async handleSync(): Promise<void> {
    await this.runGuarded(async () => {
      await this.syncAll();
    }, 'public-media-sync');
  }

  /** Núcleo del proceso; también lo usa la migración de lo existente (S8) para publicar las fotos de demo. */
  async syncAll(): Promise<PublicMediaSyncResult & { tenantsFailed: number; skipped?: boolean }> {
    // Cerrojo de transacción (se suelta solo si el proceso muere): una sola pasada a la vez en toda la flota.
    return this.prisma.baseClient.$transaction(
      async (tx) => {
        const rows = await tx.$queryRaw<Array<{ locked: boolean }>>(
          Prisma.sql`SELECT pg_try_advisory_xact_lock(hashtext(${LOCK_KEY})) AS locked`,
        );
        if (!rows[0]?.locked) {
          this.logger.log('Public media sync: otra pasada sigue en curso, esta se omite');
          return { published: 0, removed: 0, failed: 0, tenantsFailed: 0, skipped: true };
        }
        return this.runPass();
      },
      { timeout: LOCK_HOLD_MS, maxWait: 10_000 },
    );
  }

  private async runPass(): Promise<PublicMediaSyncResult & { tenantsFailed: number }> {
    const total: PublicMediaSyncResult = { published: 0, removed: 0, failed: 0 };
    const add = (r: PublicMediaSyncResult) => {
      total.published += r.published;
      total.removed += r.removed;
      total.failed += r.failed;
    };
    const active = await this.tenantCron.forEachActiveTenant('public-media-sync', async () => {
      add(await this.publicMedia.syncTenant());
    });
    // Una inmobiliaria dada de baja no debe dejar copias en claro: la pasada solo retira.
    const inactive = await this.tenantCron.forEachInactiveTenant('public-media-sync-inactive', async () => {
      add(await this.publicMedia.syncTenant({ removeOnly: true }));
    });
    const tenantsFailed = active.failed + inactive.failed;
    if (total.published || total.removed || total.failed || tenantsFailed) {
      this.logger.log(
        `Public media sync: tenants=${active.ok + inactive.ok} failed=${tenantsFailed} published=${total.published} removed=${total.removed} objectFailures=${total.failed}`,
      );
    }
    return { ...total, tenantsFailed };
  }
}
