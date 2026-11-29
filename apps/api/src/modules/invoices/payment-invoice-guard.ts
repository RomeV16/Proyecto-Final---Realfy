import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

type Db = any;

/**
 * Comprobante sobre un cobro (DEF-274): ninguno se emite sobre un cobro anulado. Antes de pedir el
 * CAE se bloquea el cobro, se vuelve a leer y se marca la emisión en curso (`invoicingStartedAt`);
 * una anulación que llegue mientras tanto responde 409 `PAYMENT_INVOICE_IN_PROGRESS`. Al terminar,
 * bien o mal, la marca se quita con `endPaymentInvoicing`.
 */
export async function beginPaymentInvoicing(db: Db, tenantId: string, paymentId: string): Promise<void> {
  await db.$transaction(async (tx: Db) => {
    const rows: { voidedAt: Date | null }[] = await tx.$queryRaw(
      Prisma.sql`SELECT "voidedAt" FROM payments WHERE id = ${paymentId} AND "tenantId" = ${tenantId} FOR UPDATE`,
    );
    if (rows.length === 0) throw new NotFoundException({ error: 'PAYMENT_NOT_FOUND', message: 'Payment not found' });
    if (rows[0].voidedAt) throw new ConflictException({ error: 'PAYMENT_VOIDED', message: 'The payment was voided' });
    await tx.payment.update({ where: { id: paymentId }, data: { invoicingStartedAt: new Date() } });
  });
}

export async function endPaymentInvoicing(db: Db, paymentId: string): Promise<void> {
  await db.payment.update({ where: { id: paymentId }, data: { invoicingStartedAt: null } }).catch(() => undefined);
}
