import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { MANAGEMENT_ROLES } from '../../common/auth/role-groups';

type Db = any;

const logger = new Logger('PaymentInvoiceGuard');

/**
 * Vigencia de la marca de una emisión. Pasado este tiempo sin que la emisión haya terminado, la
 * marca se da por abandonada (el proceso se cayó antes de que ARCA respondiera).
 */
export const INVOICING_CLAIM_TTL_MS = 15 * 60_000;

/**
 * Plazo TOTAL de la llamada a ARCA (ticket de WSAA, último número autorizado y CAE), no por
 * inactividad del socket: claramente menor que la vigencia de la marca, así una emisión viva nunca
 * ve vencer su marca y no hace falta renovarla.
 */
export const ARCA_TOTAL_TIMEOUT_MS = 3 * 60_000;

/** Margen que tiene que quedarle a la marca, además del plazo total, para pedir el CAE. */
const ARCA_MARGIN_MS = 60_000;

/** Cómo quedó una marca que no se resolvió sola. */
export type ClaimOutcome = 'Desconocido' | 'AutorizadoSinGuardar' | 'CobroAnulado';

/** Lo que ARCA respondió al autorizar: identifica el comprobante de ESTA emisión. */
export interface AuthorizedEmission {
  cae?: string | null;
  cbteTipo?: number | null;
  puntoDeVenta?: number | null;
  numero?: number | null;
}

interface ClaimRow extends AuthorizedEmission {
  id: string;
  startedAt: Date;
  authorizedAt: Date | null;
  finishedAt: Date | null;
  outcome: string | null;
}

const CLAIM_SELECT = {
  id: true,
  startedAt: true,
  authorizedAt: true,
  finishedAt: true,
  outcome: true,
  cae: true,
  cbteTipo: true,
  puntoDeVenta: true,
  numero: true,
} as const;

/** Una marca que todavía cuenta: en curso, autorizada o con un resultado que hay que resolver. */
function isLive(claim: ClaimRow, now: Date): boolean {
  if (claim.outcome || claim.authorizedAt) return true;
  return !claim.finishedAt && claim.startedAt.getTime() > now.getTime() - INVOICING_CLAIM_TTL_MS;
}

/** Error de la emisión que el servicio de comprobantes convierte en 422 con su código. */
class EmissionError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Comprobante sobre un cobro (DEF-274, DEF-435): ninguno se emite sobre un cobro anulado. Antes de
 * pedir el CAE se bloquea el cobro, se vuelve a leer y se deja una marca de emisión en curso, una
 * fila por emisión. Mientras haya otra marca vigente para ese cobro, otra emisión responde 409
 * (DEF-438). Mientras la marca exista y cuente, la anulación responde 409
 * `PAYMENT_INVOICE_IN_PROGRESS`. Devuelve el id de la marca.
 */
export async function beginPaymentInvoicing(db: Db, tenantId: string, paymentId: string): Promise<string> {
  return db.$transaction(async (tx: Db) => {
    const rows: { voidedAt: Date | null }[] = await tx.$queryRaw(
      Prisma.sql`SELECT "voidedAt" FROM payments WHERE id = ${paymentId} AND "tenantId" = ${tenantId} FOR UPDATE`,
    );
    if (rows.length === 0) throw new NotFoundException({ error: 'PAYMENT_NOT_FOUND', message: 'Payment not found' });
    if (rows[0].voidedAt) throw new ConflictException({ error: 'PAYMENT_VOIDED', message: 'The payment was voided' });
    const others: ClaimRow[] = await tx.paymentInvoicingClaim.findMany({ where: { paymentId }, select: CLAIM_SELECT });
    if (others.some((c) => isLive(c, new Date()))) {
      throw new ConflictException({
        error: 'PAYMENT_INVOICE_IN_PROGRESS',
        message: 'Ya hay una emisión de comprobante sobre este cobro que no terminó: esperá a que termine.',
      });
    }
    const claim = await tx.paymentInvoicingClaim.create({ data: { tenantId, paymentId }, select: { id: true } });
    return claim.id;
  });
}

/**
 * La llamada a ARCA dentro de la vigencia de la marca (DEF-436). Antes de pedir el CAE se aborta si
 * a la marca no le alcanza el plazo total más un margen; la llamada completa tiene un plazo total y,
 * si se cumple sin respuesta, la marca queda «desconocido» (ARCA pudo haber autorizado): sigue
 * bloqueando la anulación sin vencer hasta que alguien verifique en ARCA.
 */
export async function runArcaWithinClaim<T>(db: Db, claimId: string, call: () => Promise<T>, now = () => Date.now()): Promise<T> {
  const claim = await db.paymentInvoicingClaim.findFirst({ where: { id: claimId }, select: { startedAt: true } });
  const deadline = (claim?.startedAt?.getTime() ?? now()) + INVOICING_CLAIM_TTL_MS;
  if (now() + ARCA_TOTAL_TIMEOUT_MS + ARCA_MARGIN_MS > deadline) {
    throw new EmissionError('INVOICING_CLAIM_EXPIRING', 'A la marca de la emisión no le queda tiempo para pedir el CAE: volvé a intentar.');
  }
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new EmissionError('ARCA_TIMEOUT', 'ARCA no respondió dentro del plazo total.')), ARCA_TOTAL_TIMEOUT_MS);
  });
  try {
    return await Promise.race([call(), timeout]);
  } catch (error) {
    if (error instanceof EmissionError && error.code === 'ARCA_TIMEOUT') {
      logger.error('ARCA no respondió dentro del plazo total: la emisión queda con resultado desconocido y el cobro no se anula', { claimId });
      await db.paymentInvoicingClaim
        .update({ where: { id: claimId }, data: { outcome: 'Desconocido', finishedAt: new Date() } })
        .catch((e: Error) => logger.error('No se pudo marcar la emisión como desconocida', { claimId, error: e.message }));
    }
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * ARCA autorizó: la marca pasa a autorizada, con el CAE, el tipo, el punto de venta y el número,
 * antes de guardar el comprobante. Se reintenta; si igual no se puede escribir, se registra como
 * error con el CAE y devuelve `false`: el guardado (`storePaymentComprobante`) igual relee el cobro
 * con la fila bloqueada, así que la emisión no queda desprotegida (DEF-437).
 */
export async function markPaymentInvoicingAuthorized(
  db: Db,
  claimId: string,
  emission: AuthorizedEmission = {},
  detail: Record<string, unknown> = {},
): Promise<boolean> {
  const data: Record<string, unknown> = { authorizedAt: new Date() };
  for (const key of ['cae', 'cbteTipo', 'puntoDeVenta', 'numero'] as const) if (emission[key] != null) data[key] = emission[key];
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await db.paymentInvoicingClaim.update({ where: { id: claimId }, data });
      return true;
    } catch (error) {
      lastError = error;
    }
  }
  logger.error('No se pudo marcar como autorizada la emisión de un comprobante sobre un cobro', {
    claimId,
    ...emission,
    ...detail,
    error: (lastError as Error)?.message,
  });
  return false;
}

/**
 * Guarda el comprobante de un cobro (DEF-435): en una transacción que bloquea la fila del cobro y
 * vuelve a leer `voidedAt`. Si el cobro sigue vigente, guarda el comprobante y quita la marca en la
 * misma transacción. Si el cobro se anuló mientras tanto, el comprobante se guarda igual (el CAE
 * existe en ARCA y no puede perderse) marcado «requiere nota de crédito», la marca queda
 * autorizada, queda en la auditoría y se avisa a la gerencia; el que llama responde con un error.
 */
export async function storePaymentComprobante(db: Db, claimId: string | null, data: any): Promise<any> {
  return db.$transaction(async (tx: Db) => {
    const rows: { voidedAt: Date | null }[] = await tx.$queryRaw(
      Prisma.sql`SELECT "voidedAt" FROM payments WHERE id = ${data.paymentId} AND "tenantId" = ${data.tenantId} FOR UPDATE`,
    );
    if (!rows[0]?.voidedAt) {
      const comprobante = await tx.comprobante.create({ data });
      if (claimId) await tx.paymentInvoicingClaim.deleteMany({ where: { id: claimId } });
      return comprobante;
    }
    const reason = 'ARCA lo autorizó sobre un cobro que se anuló mientras se emitía: hay que emitir su nota de crédito.';
    const comprobante = await tx.comprobante.create({ data: { ...data, requiresCreditNote: true, requiresCreditNoteReason: reason } });
    if (claimId) {
      await tx.paymentInvoicingClaim.updateMany({
        where: { id: claimId },
        data: { outcome: 'CobroAnulado', finishedAt: new Date(), authorizedAt: new Date() },
      });
    }
    await tx.auditLog.create({
      data: {
        tenantId: data.tenantId,
        action: 'CREATE',
        entity: 'Comprobante',
        entityId: comprobante.id,
        changes: {
          operation: 'comprobante.requires-credit-note',
          paymentId: data.paymentId,
          cae: data.cae,
          cbteTipo: data.cbteTipo,
          puntoDeVenta: data.puntoDeVenta,
          numero: data.numero,
          reason,
        },
      },
    });
    const managers: { id: string }[] = await tx.user.findMany({
      where: { tenantId: data.tenantId, isActive: true, role: { in: [...MANAGEMENT_ROLES] } },
      select: { id: true },
    });
    if (managers.length > 0) {
      await tx.notification.createMany({
        data: managers.map((m) => ({
          tenantId: data.tenantId,
          userId: m.id,
          type: 'SystemAlert',
          title: 'Comprobante sobre un cobro anulado',
          message: `ARCA autorizó el comprobante ${data.puntoDeVenta}-${data.numero} (CAE ${data.cae}) sobre un cobro que se anuló mientras se emitía. Quedó guardado y marcado «requiere nota de crédito»: emití su nota de crédito.`,
          entityType: 'Comprobante',
          entityId: comprobante.id,
        })),
      });
    }
    logger.error('Comprobante autorizado sobre un cobro anulado: queda marcado «requiere nota de crédito»', {
      comprobanteId: comprobante.id,
      paymentId: data.paymentId,
      cae: data.cae,
    });
    return comprobante;
  });
}

/**
 * Fin de la emisión. Sin CAE (ARCA rechazó o falló) la marca se quita, con la fila del cobro
 * bloqueada; con el comprobante guardado ya se quitó al guardarlo. Si la marca quedó autorizada o
 * con un resultado desconocido, queda con su fin registrado y sigue contando. Un error se registra:
 * no se traga.
 */
export async function endPaymentInvoicing(db: Db, claimId: string, outcome: { authorizedNotStored?: boolean } = {}): Promise<void> {
  try {
    await db.$transaction(async (tx: Db) => {
      const claim = await tx.paymentInvoicingClaim.findFirst({
        where: { id: claimId },
        select: { paymentId: true, tenantId: true, authorizedAt: true, outcome: true },
      });
      if (!claim) return;
      if (outcome.authorizedNotStored || claim.authorizedAt || claim.outcome) {
        if (outcome.authorizedNotStored) {
          logger.error('ARCA autorizó un comprobante sobre un cobro que no se pudo guardar: la anulación del cobro queda bloqueada', {
            claimId,
            paymentId: claim.paymentId,
          });
        }
        await tx.paymentInvoicingClaim.update({
          where: { id: claimId },
          data: {
            finishedAt: new Date(),
            ...(claim.outcome ? {} : { outcome: 'AutorizadoSinGuardar' }),
            ...(claim.authorizedAt ? {} : { authorizedAt: new Date() }),
          },
        });
        return;
      }
      // Se quita con la fila del cobro bloqueada, la misma que bloquea la anulación.
      await tx.$queryRaw(Prisma.sql`SELECT id FROM payments WHERE id = ${claim.paymentId} AND "tenantId" = ${claim.tenantId} FOR UPDATE`);
      await tx.paymentInvoicingClaim.delete({ where: { id: claimId } });
    });
  } catch (error) {
    logger.error('No se pudo cerrar la marca de emisión de un comprobante sobre un cobro', {
      claimId,
      error: (error as Error).message,
    });
  }
}

/**
 * Hay una emisión en curso sobre el cobro, o una que no se resolvió: una marca reciente sin
 * terminar, una con resultado desconocido, o una autorizada cuyo comprobante no está. La autorizada
 * deja de contar solo con el comprobante de ESA emisión sobre ese mismo cobro: si la marca tiene el
 * CAE, el tipo, el punto de venta y el número, tienen que coincidir TODOS (el simulador de ARCA
 * repite el CAE, y una factura anterior del cobro no resuelve la marca de la nueva; DEF-439). Una
 * marca abandonada (sin terminar y más vieja que su vigencia) ya no cuenta.
 */
export async function hasInvoicingInProgress(db: Db, paymentId: string, now = new Date()): Promise<boolean> {
  const claims: ClaimRow[] = await db.paymentInvoicingClaim.findMany({ where: { paymentId }, select: CLAIM_SELECT });
  for (const claim of claims) {
    if (claim.outcome === 'Desconocido' || claim.outcome === 'CobroAnulado') return true;
    if (!claim.authorizedAt) {
      if (!claim.finishedAt && claim.startedAt.getTime() > now.getTime() - INVOICING_CLAIM_TTL_MS) return true;
      continue;
    }
    const match: Record<string, unknown> = { paymentId };
    for (const key of ['cae', 'cbteTipo', 'puntoDeVenta', 'numero'] as const) if (claim[key] != null) match[key] = claim[key];
    if (Object.keys(match).length === 1) return true;
    const stored = await db.comprobante.count({ where: match });
    if (stored === 0) return true;
  }
  return false;
}

/** Una marca cuya emisión puede seguir viva: sin fin registrado y más joven que el plazo total. */
export function emissionMayBeAlive(claim: { startedAt: Date; finishedAt: Date | null }, now = new Date()): boolean {
  return !claim.finishedAt && claim.startedAt.getTime() > now.getTime() - (ARCA_TOTAL_TIMEOUT_MS + ARCA_MARGIN_MS);
}
