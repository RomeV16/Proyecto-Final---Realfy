import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CronBaseService } from '../../common/scheduler/cron.service';
import { TenantCron } from '../../common/scheduler/tenant-cron';
import { ArcaService } from './arca/arca.service';
import { EmissionService } from './emission.service';
import { NotificationsService } from '../notifications/notifications.service';
import { LibroIvaService, defaultLibroEnvironment } from './libro-iva.service';
import { buildLibroIvaExcel as buildLibroIvaWorkbook } from './libro-iva.builder';
import { libroIvaScreenPath } from './libro-iva.paths';
import { AR_TIME_ZONE, monthStartUTC, periodKey, todayInAR } from '@realfy/shared';
import { findStaff } from '../../common/auth/find-staff';
import { ADMIN_ONLY, MANAGEMENT_ROLES } from '../../common/auth/role-groups';
import { maskCuit } from '../../common/logger/redact';

// ─── Types ────────────────────────────────────────────────────────────────────

interface CertExpiryMeta {
  lastWarnedAt?: string; // ISO date string (date-only, YYYY-MM-DD)
  lastWarnLevel?: 'low' | 'high' | 'expired';
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Return today as a YYYY-MM-DD string (Buenos Aires time). */
function todayArgentina(): string {
  return new Date()
    .toLocaleDateString('en-CA', { timeZone: AR_TIME_ZONE });
}

/** Days between two dates (positive = future). */
function daysUntil(target: Date): number {
  const now = new Date();
  return Math.ceil((target.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
}

/** Pause execution for ms milliseconds. */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ─── Service ──────────────────────────────────────────────────────────────────

@Injectable()
export class FiscalScheduler extends CronBaseService implements OnApplicationBootstrap {
  protected readonly logger = new Logger(FiscalScheduler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly arcaService: ArcaService,
    private readonly emission: EmissionService,
    private readonly notifications: NotificationsService,
    private readonly libroIva: LibroIvaService,
    private readonly tenantCron: TenantCron,
  ) {
    super();
  }

  /**
   * Al arrancar se resuelven las emisiones que pidieron el CAE y quedaron a medias porque el proceso murió (un despliegue). Se
   * lanza SIN esperar: con ARCA lento cada consulta puede tardar minutos y no debe demorar el arranque ni el healthcheck. Va
   * protegida (`runGuarded`: no corre en pruebas y un error no tira el proceso).
   */
  onApplicationBootstrap(): void {
    void this.runGuarded(async () => {
      await this.reconcileEmissions();
    }, 'fiscal-emission-bootstrap');
  }

  // ─── 0. Conciliación de emisiones — cada 5 minutos ──────────────────────────

  @Cron('*/5 * * * *', {
    name: 'fiscal-emission-reconcile',
    timeZone: AR_TIME_ZONE,
  })
  async handleEmissionReconcile(): Promise<void> {
    await this.runGuarded(async () => { await this.reconcileEmissions(); }, 'fiscal-emission-reconcile');
  }

  /**
   * Resuelve los intentos de emisión que quedaron sin resolver (un corte, un tiempo de espera, un guardado que falló
   * después de autorizar), de TODOS los ambientes. Cada intento se reserva con un arrendamiento (dos instancias no lo
   * concilian a la vez) y un fallo en uno no frena a los demás: queda en el intento, en el registro y en un aviso a los
   * administradores.
   */
  async reconcileEmissions(): Promise<{ authorized: number; released: number; unknown: number; failed: number }> {
    const total = { authorized: 0, released: 0, unknown: 0, failed: 0 };
    await this.tenantCron.forEachActiveTenant('fiscal-emission-reconcile', async (tenantId) => {
      const counts = await this.emission.reconcileStale(tenantId);
      total.authorized += counts.authorized;
      total.released += counts.released;
      total.unknown += counts.unknown;
      total.failed += counts.failed;
      // Un aviso por intento sin guardar y, después, como mucho un resumen por día (lo decide la conciliación).
      if (counts.alerts > 0) {
        const admins = await findStaff(this.prisma, tenantId, ADMIN_ONLY, { id: true });
        for (const admin of admins) {
          await this.notifications.createNotification({
            tenantId,
            userId: admin.id,
            type: 'FiscalEmissionUnresolved',
            title: 'Hay emisiones de facturas sin resolver',
            message: `${counts.alerts} emisión(es) no se pudieron resolver o guardar. Revisalas en la configuración fiscal.`,
            entityType: 'EmissionAttempt',
            entityId: tenantId,
          });
        }
      }
    });
    if (total.authorized + total.released + total.failed > 0) {
      this.logger.log(
        `reconcileEmissions — authorized=${total.authorized}, released=${total.released}, unknown=${total.unknown}, failed=${total.failed}`,
      );
    }
    return total;
  }

  // ─── A. Certificate expiry check — daily 08:00 ART ──────────────────────────

  @Cron('0 8 * * *', {
    name: 'fiscal-cert-expiry',
    timeZone: AR_TIME_ZONE,
  })
  async handleCertExpiryCheck(): Promise<void> {
    await this.runGuarded(async () => { await this.checkCertificateExpiry(); }, 'fiscal-cert-expiry');
  }

  async checkCertificateExpiry(): Promise<{ checked: number; notified: number }> {
    const start = Date.now();
    this.logger.log('checkCertificateExpiry started');

    const today = todayArgentina();
    const now = new Date();
    const in30 = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    // All active certs that expire within 30 days OR are already expired
    let checked = 0;
    let notified = 0;

    await this.tenantCron.forEachActiveTenant('fiscal-cert-expiry', async (tenantId) => {
      const certs = await this.prisma.client.arcaCertificate.findMany({
        where: {
          isActive: true,
          notAfter: { lte: in30 },
        },
      });
      checked += certs.length;

      for (const cert of certs) {
        try {
          const days = daysUntil(cert.notAfter);

          // ── Determine warn level ──────────────────────────────────────────────
          let warnLevel: 'low' | 'high' | 'expired';
          if (days < 0) {
            warnLevel = 'expired';
          } else if (days <= 7) {
            warnLevel = 'high';
          } else {
            warnLevel = 'low';
          }

          // ── Idempotency: skip if already warned today at same or higher level ─
          // We use ArcaRequestLog with operation='cert_expiry_warn' as dedup log.
          const alreadyWarned = await this.prisma.client.arcaRequestLog.findFirst({
            where: {
              issuerId: null,
              operation: 'cert_expiry_warn',
              errorCode: warnLevel,
              // createdAt >= start of today (UTC date covers ART morning run)
              createdAt: { gte: todayInAR() },
            },
          });

          if (alreadyWarned) {
            this.logger.debug(
              `cert_expiry_warn already sent today for tenantId=${tenantId} level=${warnLevel}`,
            );
            continue;
          }

          // ── If expired, flip isActive=false ──────────────────────────────────
          if (warnLevel === 'expired') {
            await this.prisma.client.arcaCertificate.update({
              where: { id: cert.id },
              data: { isActive: false },
            });
            this.logger.warn(
              `ArcaCertificate expired — deactivated tenantId=${tenantId} certId=${cert.id}`,
            );
          }

          // ── Build notification content ────────────────────────────────────────
          const title =
            warnLevel === 'expired'
              ? `Certificado AFIP vencido — acción requerida`
              : warnLevel === 'high'
              ? `Certificado AFIP vence en ${days} días — urgente`
              : `Certificado AFIP vence en ${days} días`;

          const message =
            warnLevel === 'expired'
              ? `El certificado digital AFIP del tenant ha vencido el ${cert.notAfter.toLocaleDateString('es-AR')}. Se desactivó automáticamente. Renuévelo para continuar facturando.`
              : `El certificado digital AFIP vence el ${cert.notAfter.toLocaleDateString('es-AR')} (${days} días restantes). Por favor renuévelo a la brevedad.`;

          // ── Notify Admin users ────────────────────────────────────────────────
          const admins = await findStaff(this.prisma, tenantId, ADMIN_ONLY, { id: true });

          for (const admin of admins) {
            await this.notifications.createNotification({
              tenantId,
              userId: admin.id,
              type: 'FiscalCertExpiry',
              title,
              message,
              entityType: 'ArcaCertificate',
              entityId: cert.id,
            });
            notified++;
          }

          // ── Record dedup log entry ────────────────────────────────────────────
          await this.prisma.client.arcaRequestLog.create({
            data: {
              tenantId,
              issuerId: null,
              operation: 'cert_expiry_warn',
              issuerCuit: null,
              latencyMs: 0,
              success: true,
              errorCode: warnLevel, // reuse errorCode as level tag (not an error)
              errorMessage: `days=${days} level=${warnLevel} today=${today}`,
            },
          });
        } catch (err) {
          this.logger.error(
            `checkCertificateExpiry failed for certId=${cert.id}: ${(err as Error).message}`,
            (err as Error).stack,
          );
        }
      }
    });

    this.logger.log(
      `checkCertificateExpiry done in ${Date.now() - start}ms — checked=${checked}, notified=${notified}`,
    );
    return { checked, notified };
  }

  // ─── B. Delegation healthcheck — daily 09:00 ART ────────────────────────────

  @Cron('0 9 * * *', {
    name: 'fiscal-delegation-healthcheck',
    timeZone: AR_TIME_ZONE,
  })
  async handleDelegationHealthcheck(): Promise<void> {
    await this.runGuarded(
      async () => { await this.healthcheckDelegations(); },
      'fiscal-delegation-healthcheck',
    );
  }

  async healthcheckDelegations(): Promise<{ checked: number; revoked: number; refreshed: number }> {
    const start = Date.now();
    this.logger.log('healthcheckDelegations started');

    let checked = 0;
    let revoked = 0;
    let refreshed = 0;

    await this.tenantCron.forEachActiveTenant('fiscal-delegation-healthcheck', async (tenantId) => {
      const issuers = await this.prisma.client.arcaIssuer.findMany({
        where: {
          isActive: true,
          delegationStatus: { not: 'Revoked' },
        },
        select: {
          id: true,
          tenantId: true,
          cuit: true,
          businessName: true,
          delegationStatus: true,
        },
      });

      for (const issuer of issuers) {
        // Rate-limit: 1 call/sec to not hammer AFIP
        if (checked > 0) await sleep(1000);
        checked++;

        try {
          const result = await this.arcaService.verifyDelegation(
            tenantId,
            issuer.id,
          );

          if (!result.ok) {
            // verifyDelegation already flips to Revoked internally for auth errors.
            // Check if it was actually revoked by re-reading status.
            const updated = await this.prisma.client.arcaIssuer.findUnique({
              where: { id: issuer.id },
              select: { delegationStatus: true },
            });

            if (updated?.delegationStatus === 'Revoked') {
              revoked++;
              this.logger.warn(
                `Delegation revoked for issuerId=${issuer.id} tenantId=${tenantId} cuit=${maskCuit(issuer.cuit)}`,
              );

              // Notify tenant admins
              const admins = await findStaff(this.prisma, tenantId, ADMIN_ONLY, { id: true });

              for (const admin of admins) {
                await this.notifications.createNotification({
                  tenantId,
                  userId: admin.id,
                  type: 'FiscalDelegationRevoked',
                  title: `Delegación AFIP revocada — ${issuer.businessName}`,
                  message: `La delegación de facturación electrónica para el emisor ${issuer.businessName} (CUIT ${issuer.cuit}) fue revocada por AFIP. Revise las configuraciones en el portal de AFIP.`,
                  entityType: 'ArcaIssuer',
                  entityId: issuer.id,
                });
              }
            } else {
              // Transient failure — log and leave current status
              this.logger.warn(
                `Transient delegation check failure for issuerId=${issuer.id}: ${result.error}`,
              );
            }
          } else {
            refreshed++;
            this.logger.debug(
              `Delegation OK for issuerId=${issuer.id} tenantId=${tenantId}`,
            );
          }
        } catch (err) {
          // Transient error (network, 5xx) — log and leave
          this.logger.error(
            `healthcheckDelegations failed for issuerId=${issuer.id}: ${(err as Error).message}`,
          );
        }
      }
    });

    this.logger.log(
      `healthcheckDelegations done in ${Date.now() - start}ms — checked=${checked}, revoked=${revoked}, refreshed=${refreshed}`,
    );
    return { checked, revoked, refreshed };
  }

  // ─── C. Libro IVA Ventas — monthly, 1st day 05:00 ART ───────────────────────

  @Cron('0 5 1 * *', {
    name: 'fiscal-libro-iva-ventas',
    timeZone: AR_TIME_ZONE,
  })
  async handleLibroIvaVentas(): Promise<void> {
    await this.runGuarded(async () => { await this.generateLibroIvaVentas(); }, 'fiscal-libro-iva-ventas');
  }

  /**
   * Genera el libro del mes anterior de cada inmobiliaria, un libro por emisor. Un libro ya presentado no se
   * regenera: el proceso automático lo saltea.
   */
  async generateLibroIvaVentas(): Promise<{ processed: number; skipped: number }> {
    const start = Date.now();
    this.logger.log('generateLibroIvaVentas started');

    // Previous month
    const today = todayInAR();
    const periodLabel = periodKey(monthStartUTC(today.getUTCFullYear(), today.getUTCMonth()));
    const environment = defaultLibroEnvironment();

    let processed = 0;
    let skipped = 0;

    await this.tenantCron.forEachActiveTenant('fiscal-libro-iva-ventas', async (tenantId) => {
      const generated = await this.libroIva.generateForPeriod(tenantId, periodLabel, { environment, skipPresented: true });
      if (generated.length === 0) {
        skipped++;
        return;
      }
      const rowCount = generated.reduce((acc, g) => acc + g.rowCount, 0);

      // ── Notify tenant admins ──────────────────────────────────────────────
      // El aviso lleva a la pantalla fiscal: el archivo se baja autenticado, no desde el almacenamiento.
      const admins = await findStaff(this.prisma, tenantId, MANAGEMENT_ROLES, { id: true });
      const link = libroIvaScreenPath(periodLabel);
      for (const admin of admins) {
        await this.notifications.createNotification({
          tenantId,
          userId: admin.id,
          type: 'LibroIvaGenerated',
          title: `Libro IVA Ventas generado — ${periodLabel}`,
          message: `El Libro IVA Ventas del período ${periodLabel} fue generado con ${rowCount} comprobantes. Descargalo desde ${link}`,
          entityType: 'LibroIvaExport',
          entityId: periodLabel,
        });
      }

      processed++;
    });

    this.logger.log(
      `generateLibroIvaVentas done in ${Date.now() - start}ms — processed=${processed}, skipped=${skipped}`,
    );
    return { processed, skipped };
  }

  /** Arma el Excel de un libro; la lógica vive en `buildLibroIvaExcel` del módulo del libro. */
  private async buildLibroIvaExcel(comprobantes: any[], period: string, _tenantName: string): Promise<Buffer> {
    void _tenantName;
    return buildLibroIvaWorkbook(comprobantes, period);
  }
}
