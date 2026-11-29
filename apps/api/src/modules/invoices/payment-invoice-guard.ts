import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

type Db = any;

/**
 * Una emisión abandonada (el proceso se cayó a mitad) deja de bloquear la anulación pasado este
 * tiempo. Una emisión real tarda a lo sumo unos 150 s: el ticket de acceso de WSAA (30 s de
 * espera), el último número autorizado y la solicitud del CAE (60 s cada una), sin reintentos.
 */
export const INVOICING_CLAIM_TTL_MS = 15 * 60_000;

/**
 * Comprobante sobre un cobro (DEF-274): ninguno se emite sobre un cobro anulado. Antes de pedir el
 * CAE se bloquea el cobro, se vuelve a leer y se deja una marca de emisión en curso, una fila por
 * emisión (dos emisiones a la vez no se pisan). Mientras la marca exista y no haya vencido, la
 * anulación responde 409 `PAYMENT_INVOICE_IN_PROGRESS`. Devuelve el id de la marca.
 */
export async function beginPaymentInvoicing(db: Db, tenantId: string, paymentId: string): Promise<string> {
  return db.$transaction(async (tx: Db) => {
    const rows: { voidedAt: Date | null }[] = await tx.$queryRaw(
      Prisma.sql`SELECT "voidedAt" FROM payments WHERE id = ${paymentId} AND "tenantId" = ${tenantId} FOR UPDATE`,
    );
    if (rows.length === 0) throw new NotFoundException({ error: 'PAYMENT_NOT_FOUND', message: 'Payment not found' });
    if (rows[0].voidedAt) throw new ConflictException({ error: 'PAYMENT_VOIDED', message: 'The payment was voided' });
    const claim = await tx.paymentInvoicingClaim.create({ data: { tenantId, paymentId }, select: { id: true } });
    return claim.id;
  });
}

/**
 * Fin de la emisión. Sin CAE (ARCA rechazó o falló) o con el comprobante ya guardado, la marca se
 * quita. Si ARCA autorizó y el comprobante no se pudo guardar, la marca queda con `authorizedAt` y
 * sigue bloqueando la anulación sin vencer: hay un CAE real que nadie registró.
 */
export async function endPaymentInvoicing(db: Db, claimId: string, outcome: { authorizedNotStored?: boolean } = {}): Promise<void> {
  const done = outcome.authorizedNotStored
    ? db.paymentInvoicingClaim.update({ where: { id: claimId }, data: { authorizedAt: new Date() } })
    : db.paymentInvoicingClaim.delete({ where: { id: claimId } });
  await done.catch(() => undefined);
}

/** Hay una emisión en curso sobre el cobro (vigente) o un CAE autorizado que no se guardó. */
export async function hasInvoicingInProgress(db: Db, paymentId: string, now = new Date()): Promise<boolean> {
  const since = new Date(now.getTime() - INVOICING_CLAIM_TTL_MS);
  const count = await db.paymentInvoicingClaim.count({
    where: { paymentId, OR: [{ startedAt: { gt: since } }, { authorizedAt: { not: null } }] },
  });
  return count > 0;
}
