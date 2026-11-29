import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { parseOrThrow } from '../../common/validation/zod';
import { emissionMayBeAlive, storePaymentComprobante } from './payment-invoice-guard';

const ReleaseClaimSchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict();

/**
 * Salida del estado «ARCA autorizó y el comprobante no se pudo guardar» (R3). La marca autorizada
 * bloquea la anulación del cobro sin vencer. Si el comprobante se recupera y se carga, deja de
 * bloquear sola; si no, un Admin la libera con un motivo, después de verificar en ARCA que el
 * comprobante no existe o que ya tiene su nota de crédito. Queda en la auditoría.
 */
@Injectable()
export class PaymentInvoicingClaimsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
  ) {}

  async release(paymentId: string, data: unknown) {
    const { reason } = parseOrThrow(ReleaseClaimSchema, data, 'Invalid release data');
    const tenantId = this.tenantContext.getTenantId()!;
    return this.prisma.client.$transaction(async (tx: any) => {
      const locked: { id: string }[] = await tx.$queryRaw(
        Prisma.sql`SELECT id FROM payments WHERE id = ${paymentId} AND "tenantId" = ${tenantId} FOR UPDATE`,
      );
      if (locked.length === 0) throw new NotFoundException({ error: 'PAYMENT_NOT_FOUND', message: 'Ese cobro no existe.' });
      const claims: {
        id: string;
        startedAt: Date;
        authorizedAt: Date | null;
        cae: string | null;
        cbteTipo: number | null;
        puntoDeVenta: number | null;
        numero: number | null;
        finishedAt: Date | null;
        outcome: string | null;
      }[] = await tx.paymentInvoicingClaim.findMany({
        where: { paymentId },
        select: {
          id: true,
          startedAt: true,
          authorizedAt: true,
          finishedAt: true,
          outcome: true,
          cae: true,
          cbteTipo: true,
          puntoDeVenta: true,
          numero: true,
        },
      });
      if (claims.length === 0) {
        throw new NotFoundException({ error: 'NO_INVOICING_CLAIM', message: 'El cobro no tiene ninguna emisión de comprobante marcada.' });
      }
      // Una emisión sin su fin registrado y más joven que el plazo total de ARCA puede seguir viva:
      // liberarla dejaría anular el cobro antes de que guarde su comprobante (DEF-437).
      if (claims.some((c) => emissionMayBeAlive(c))) {
        throw new ConflictException({
          error: 'PAYMENT_INVOICE_IN_PROGRESS',
          message: 'La emisión de comprobante sobre este cobro todavía no terminó: esperá a que termine.',
        });
      }
      await tx.paymentInvoicingClaim.deleteMany({ where: { id: { in: claims.map((c) => c.id) } } });
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Payment',
        entityId: paymentId,
        before: { invoicingClaims: claims },
        after: { invoicingClaims: [] },
        // El CAE y el número de cada emisión liberada: si el comprobante aparece después, se ubica.
        metadata: {
          operation: 'payment.invoicing-claim.release',
          reason,
          emissions: claims.map((c) => ({ cae: c.cae, cbteTipo: c.cbteTipo, puntoDeVenta: c.puntoDeVenta, numero: c.numero })),
        },
      });
      return { released: claims.length };
    });
  }

  /**
   * Recupera el comprobante que ARCA autorizó y no se pudo guardar (R3, H1): toma lo que quedó
   * registrado de esa emisión (`persistComprobante` fallido, con el mismo CAE y número que la marca)
   * y lo guarda por el camino que revisa el cobro (`storePaymentComprobante`): con la fila del cobro
   * bloqueada, y marcado «requiere nota de crédito» si el cobro está anulado. Nunca por SQL directo.
   */
  async recover(paymentId: string, data: unknown) {
    const { reason } = parseOrThrow(ReleaseClaimSchema, data, 'Invalid recover data');
    const tenantId = this.tenantContext.getTenantId()!;
    const userId = this.tenantContext.getUserId?.() ?? null;
    const claims: { id: string; cae: string | null; numero: number | null }[] = await this.prisma.client.paymentInvoicingClaim.findMany({
      where: { paymentId, authorizedAt: { not: null }, cae: { not: null } },
      select: { id: true, cae: true, numero: true },
    });
    for (const claim of claims) {
      const logs: { requestPayload: any; responsePayload: any }[] = await this.prisma.client.arcaRequestLog.findMany({
        where: { tenantId, operation: 'persistComprobante', success: false, responsePayload: { path: ['cae'], equals: claim.cae! } },
        select: { requestPayload: true, responsePayload: true },
        orderBy: { createdAt: 'desc' },
      });
      const logged = logs.find((l) => l.responsePayload?.numero === claim.numero && l.requestPayload?.paymentId === paymentId);
      if (!logged) continue;
      // Ya recuperado (o guardado después): un 409 claro, no un error de clave repetida (DEF-461).
      const existing = await this.prisma.client.comprobante.findFirst({
        where: {
          paymentId,
          cae: claim.cae!,
          numero: claim.numero!,
          ...(logged.requestPayload?.cbteTipo != null ? { cbteTipo: logged.requestPayload.cbteTipo } : {}),
        },
        select: { id: true },
      });
      if (existing) {
        throw new ConflictException({
          error: 'ALREADY_RECOVERED',
          message: 'El comprobante de esa emisión ya está guardado sobre este cobro: no hay nada que recuperar.',
          comprobanteId: existing.id,
        });
      }
      // La auditoría va dentro del guardado protegido: o quedan las dos cosas, o ninguna.
      const comprobante = await storePaymentComprobante(this.prisma.client, claim.id, logged.requestPayload, {
        userId,
        audit: {
          entity: 'Payment',
          entityId: paymentId,
          changes: { operation: 'payment.invoicing-claim.recover', reason, cae: claim.cae, numero: claim.numero, claimId: claim.id },
        },
      });
      return { comprobanteId: comprobante.id, requiresCreditNote: Boolean(comprobante.requiresCreditNote) };
    }
    // Sin marca pendiente: si lo registrado de este cobro ya está guardado, es una segunda recuperación.
    const failures: { responsePayload: any }[] = await this.prisma.client.arcaRequestLog.findMany({
      where: { tenantId, operation: 'persistComprobante', success: false, requestPayload: { path: ['paymentId'], equals: paymentId } },
      select: { responsePayload: true },
    });
    for (const f of failures) {
      const cae = f.responsePayload?.cae;
      const numero = f.responsePayload?.numero;
      if (!cae || numero == null) continue;
      const stored = await this.prisma.client.comprobante.findFirst({ where: { paymentId, cae: String(cae), numero: Number(numero) }, select: { id: true } });
      if (stored) {
        throw new ConflictException({
          error: 'ALREADY_RECOVERED',
          message: 'El comprobante de esa emisión ya está guardado sobre este cobro: no hay nada que recuperar.',
          comprobanteId: stored.id,
        });
      }
    }
    throw new NotFoundException({
      error: 'NO_RECOVERABLE_EMISSION',
      message: 'No hay una emisión autorizada de este cobro con sus datos registrados para recuperar: verificá en ARCA.',
    });
  }
}
