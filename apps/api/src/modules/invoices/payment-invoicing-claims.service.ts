import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { parseOrThrow } from '../../common/validation/zod';
import { emissionMayBeAlive } from './payment-invoice-guard';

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
}
