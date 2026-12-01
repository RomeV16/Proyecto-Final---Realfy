import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AR_TIME_ZONE } from '@realfy/shared';
import { PublicMediaService, type PublicMediaSyncResult } from '../../common/files/public-media.service';
import { CronBaseService } from '../../common/scheduler/cron.service';
import { TenantCron } from '../../common/scheduler/tenant-cron';

/**
 * Cada 15 minutos recorre las inmobiliarias y deja las copias públicas de las fotos como corresponde: retira las de
 * los avisos que vencieron (`expiresAt` se evalúa al leer, no cambia nada en la base) y las de las operaciones que
 * dejaron de estar disponibles por un camino que no pasa por la propiedad (un contrato activado, una venta cerrada).
 * Es idempotente, así que una pasada repetida o solapada no cambia nada.
 */
@Injectable()
export class PublicMediaScheduler extends CronBaseService {
  protected readonly logger = new Logger(PublicMediaScheduler.name);

  constructor(
    private readonly publicMedia: PublicMediaService,
    private readonly tenantCron: TenantCron,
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
  async syncAll(): Promise<PublicMediaSyncResult & { tenantsFailed: number }> {
    const total: PublicMediaSyncResult = { published: 0, removed: 0, failed: 0 };
    const summary = await this.tenantCron.forEachActiveTenant('public-media-sync', async () => {
      const r = await this.publicMedia.syncTenant();
      total.published += r.published;
      total.removed += r.removed;
      total.failed += r.failed;
    });
    if (total.published || total.removed || total.failed || summary.failed) {
      this.logger.log(
        `Public media sync: tenants=${summary.ok} failed=${summary.failed} published=${total.published} removed=${total.removed} objectFailures=${total.failed}`,
      );
    }
    return { ...total, tenantsFailed: summary.failed };
  }
}
