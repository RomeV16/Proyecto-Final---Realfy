import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantCron } from '../../common/scheduler/tenant-cron';
import { ArcaService } from './arca/arca.service';
import { type CaeRequest, needsAutomaticResolution, resolveAbandonedClaim } from './payment-invoice-guard';

/**
 * Resolución automática de las emisiones de comprobantes sobre cobros que pidieron el CAE y no
 * terminaron porque el proceso murió (por ejemplo, un despliegue lo reinició) (DEF-460). Corre al
 * arrancar la API y en el proceso periódico de la facturación por cuenta del locador: cada marca
 * con el CAE pedido, sin fin y que ya no puede estar viva se consulta en ARCA por su serie y el
 * número previsto. En modo simulado (`ARCA_MOCK=1`) se resuelve contra la base: el registro de los
 * pedidos a ARCA guarda la respuesta del simulador.
 */
@Injectable()
export class PaymentInvoicingRecoveryService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PaymentInvoicingRecoveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly arca: ArcaService,
    private readonly tenantCron: TenantCron,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.resolveAll().catch((error: Error) =>
      this.logger.error('No se pudieron resolver al arrancar las emisiones sin resultado', { error: error.message }),
    );
  }

  /** Todas las inmobiliarias activas. Devuelve cuántas marcas se guardaron, cerraron o siguen trabadas. */
  async resolveAll(): Promise<{ stored: number; notIssued: number; unresolved: number }> {
    const summary = { stored: 0, notIssued: 0, unresolved: 0 };
    await this.tenantCron.forEachActiveTenant('payment-invoicing-recovery', async (tenantId) => {
      const result = await this.resolveForTenant(tenantId);
      summary.stored += result.stored;
      summary.notIssued += result.notIssued;
      summary.unresolved += result.unresolved;
    });
    if (summary.stored + summary.notIssued + summary.unresolved > 0) this.logger.warn('Emisiones sin resultado revisadas', summary);
    return summary;
  }

  async resolveForTenant(tenantId: string): Promise<{ stored: number; notIssued: number; unresolved: number }> {
    const summary = { stored: 0, notIssued: 0, unresolved: 0 };
    const claims: any[] = await this.prisma.client.paymentInvoicingClaim.findMany({
      where: { caeRequestedAt: { not: null }, finishedAt: null, authorizedAt: null },
    });
    for (const claim of claims.filter((c) => needsAutomaticResolution(c))) {
      const outcome = await resolveAbandonedClaim(this.prisma.client, claim, (q) => this.lookup(tenantId, q));
      if (outcome === 'stored') summary.stored += 1;
      else if (outcome === 'not-issued') summary.notIssued += 1;
      else summary.unresolved += 1;
    }
    return summary;
  }

  /** El comprobante en ARCA (o, en modo simulado, en lo que el simulador respondió y quedó registrado). */
  private async lookup(tenantId: string, q: CaeRequest): Promise<{ cae: string; caeFchVto: string } | null> {
    if (process.env['ARCA_MOCK'] === '1') {
      const logs: { requestPayload: any; responsePayload: any }[] = await this.prisma.client.arcaRequestLog.findMany({
        where: { issuerId: q.issuerId, operation: 'emit', success: true },
        select: { requestPayload: true, responsePayload: true },
        orderBy: { createdAt: 'desc' },
        take: 500,
      });
      const hit = logs.find(
        (l) =>
          Number(l.requestPayload?.CbteDesde) === q.numero &&
          Number(l.requestPayload?.PtoVta) === q.puntoDeVenta &&
          Number(l.requestPayload?.CbteTipo) === q.cbteTipo,
      );
      return hit?.responsePayload?.CAE ? { cae: String(hit.responsePayload.CAE), caeFchVto: String(hit.responsePayload.CAEFchVto) } : null;
    }
    return this.arca.getVoucherInfo(tenantId, q.issuerId, q.puntoDeVenta, q.cbteTipo, q.numero);
  }
}
