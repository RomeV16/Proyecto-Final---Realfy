import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

type Db = any;

const logger = new Logger('PaymentInvoiceGuard');

/**
 * Una emisión abandonada (el proceso se cayó a mitad, antes de que ARCA respondiera) deja de
 * bloquear la anulación pasado este tiempo. Una emisión real tarda a lo sumo unos 150 s: el ticket
 * de acceso de WSAA (30 s de espera), el último número autorizado y la solicitud del CAE (60 s cada
 * una), sin reintentos.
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
 * ARCA autorizó: la marca pasa a autorizada antes de guardar el comprobante, así que si guardarlo
 * falla, la marca ya no vence sola (hay un CAE real que nadie registró). Si ni siquiera esto se
 * puede escribir, se registra como error con el CAE para resolverlo a mano.
 */
export async function markPaymentInvoicingAuthorized(db: Db, claimId: string, detail: Record<string, unknown> = {}): Promise<void> {
  try {
    await db.paymentInvoicingClaim.update({ where: { id: claimId }, data: { authorizedAt: new Date() } });
  } catch (error) {
    logger.error('No se pudo marcar como autorizada la emisión de un comprobante sobre un cobro', {
      claimId,
      ...detail,
      error: (error as Error).message,
    });
  }
}

/**
 * Fin de la emisión. Sin CAE (ARCA rechazó o falló) o con el comprobante ya guardado, la marca se
 * quita. Si ARCA autorizó y el comprobante no se pudo guardar, la marca queda autorizada y sigue
 * bloqueando la anulación hasta que exista el comprobante o un Admin la libere. Un error al
 * quitarla se registra: no se traga.
 */
export async function endPaymentInvoicing(db: Db, claimId: string, outcome: { authorizedNotStored?: boolean } = {}): Promise<void> {
  if (outcome.authorizedNotStored) {
    logger.error('ARCA autorizó un comprobante sobre un cobro que no se pudo guardar: la anulación del cobro queda bloqueada', {
      claimId,
    });
    await markPaymentInvoicingAuthorized(db, claimId);
    return;
  }
  try {
    await db.paymentInvoicingClaim.delete({ where: { id: claimId } });
  } catch (error) {
    logger.error('No se pudo quitar la marca de emisión de un comprobante sobre un cobro (vence sola)', {
      claimId,
      error: (error as Error).message,
    });
  }
}

/**
 * Hay una emisión en curso sobre el cobro (una marca reciente sin autorizar) o un CAE autorizado
 * que no se guardó. Una marca autorizada deja de contar si el cobro ya tiene su comprobante
 * (guardado al final o recuperado a mano).
 */
export async function hasInvoicingInProgress(db: Db, paymentId: string, now = new Date()): Promise<boolean> {
  const since = new Date(now.getTime() - INVOICING_CLAIM_TTL_MS);
  const running = await db.paymentInvoicingClaim.count({ where: { paymentId, authorizedAt: null, startedAt: { gt: since } } });
  if (running > 0) return true;
  const authorized = await db.paymentInvoicingClaim.count({ where: { paymentId, authorizedAt: { not: null } } });
  if (authorized === 0) return false;
  const stored = await db.comprobante.count({ where: { paymentId } });
  return stored === 0;
}
