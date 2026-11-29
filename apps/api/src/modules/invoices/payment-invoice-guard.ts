import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import Decimal from 'decimal.js';
import { MANAGEMENT_ROLES } from '../../common/auth/role-groups';

type Db = any;

const logger = new Logger('PaymentInvoiceGuard');

/**
 * Vigencia de la marca de una emisión. Pasado este tiempo sin que la emisión haya empezado a
 * llamar a ARCA ni terminado, la marca se da por abandonada (el proceso se cayó).
 */
export const INVOICING_CLAIM_TTL_MS = 15 * 60_000;

/**
 * Tiempos de la emisión (DEF-436). Un objeto, no constantes, para que las pruebas los acorten.
 * - `totalMs`: plazo TOTAL de la llamada a ARCA (ticket, último número y CAE). Al vencer, el usuario
 *   recibe «resultado desconocido» y la llamada sigue: su resultado se resuelve solo.
 * - `startWindowMs`: la llamada solo empieza dentro de este margen desde que se creó la marca.
 * - `lateGraceMs`: lo que puede tardar todavía una respuesta de ARCA ya pedida (el CAE se pide solo
 *   antes de que venza el plazo; la espera del socket de la solicitud es de 60 s) más el guardado.
 */
export const invoicingTimings = { totalMs: 3 * 60_000, startWindowMs: 60_000, lateGraceMs: 90_000 };

/** Lo más que puede vivir una emisión: empezar, el plazo total y una respuesta tardía. */
export const emissionMaxLifetimeMs = () => invoicingTimings.startWindowMs + invoicingTimings.totalMs + invoicingTimings.lateGraceMs;

/** Cómo quedó una marca que no se resolvió sola. */
export type ClaimOutcome = 'Desconocido' | 'AutorizadoSinGuardar' | 'CobroAnulado' | 'Rechazado' | 'NoEmitido';

/** Lo que sabe la marca de la serie y el número que se pidió autorizar. */
export interface CaeRequest {
  issuerId: string;
  cbteTipo: number;
  puntoDeVenta: number;
  numero: number;
}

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
  caeRequestedAt?: Date | null;
}

const CLAIM_SELECT = {
  id: true,
  startedAt: true,
  authorizedAt: true,
  caeRequestedAt: true,
  finishedAt: true,
  outcome: true,
  cae: true,
  cbteTipo: true,
  puntoDeVenta: true,
  numero: true,
} as const;

/** El CAE se pidió y la emisión no terminó: puede haber un comprobante en ARCA sin registrar. */
function caePendingWithoutEnd(claim: ClaimRow): boolean {
  return Boolean(claim.caeRequestedAt) && !claim.finishedAt && !claim.authorizedAt && !claim.outcome;
}

/** Una marca que todavía cuenta para otra emisión: en curso, autorizada o sin resolver. */
function isLive(claim: ClaimRow, now: Date): boolean {
  if (claim.outcome === 'Rechazado' || claim.outcome === 'NoEmitido') return false;
  if (claim.outcome || claim.authorizedAt || caePendingWithoutEnd(claim)) return true;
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

/** Aviso en la bandeja de Admin y Gerente de la inmobiliaria. */
async function notifyManagers(db: Db, tenantId: string, notice: { title: string; message: string; entityType: string; entityId: string }) {
  const managers: { id: string }[] = await db.user.findMany({
    where: { tenantId, isActive: true, role: { in: [...MANAGEMENT_ROLES] } },
    select: { id: true },
  });
  if (managers.length === 0) return;
  await db.notification.createMany({
    data: managers.map((m) => ({ tenantId, userId: m.id, type: 'SystemAlert', ...notice })),
  });
}

/**
 * Comprobante sobre un cobro (DEF-274, DEF-435): ninguno se emite sobre un cobro anulado. Antes de
 * pedir el CAE se bloquea el cobro, se vuelve a leer y se deja una marca de emisión en curso, una
 * fila por emisión. Mientras haya otra marca vigente para ese cobro, otra emisión responde 409
 * (DEF-438). Devuelve el id de la marca.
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
 * La llamada a ARCA dentro de la vida de la marca (DEF-436, H1, H2):
 * - solo empieza dentro de `startWindowMs` desde la marca;
 * - el CAE se pide solo si el plazo total no venció (`beforeCae`);
 * - si el plazo total vence, el usuario recibe «resultado desconocido» y la marca queda
 *   `Desconocido` SIN fin: la llamada no se abandona. Si después llega un CAE, se guarda con el
 *   guardado protegido (`onLate`) y se avisa; si termina en rechazo, la marca se cierra como
 *   `Rechazado`. El fin de la marca se escribe solo cuando la llamada termina de verdad.
 */
export async function runArcaWithinClaim<T>(
  db: Db,
  claimId: string,
  call: (options: { beforeCae: (next: CaeRequest) => Promise<void> }) => Promise<T>,
  onLate: (result: T) => Promise<void>,
  opts: { draft?: Record<string, unknown> } = {},
  now = () => Date.now(),
): Promise<T> {
  const claim = await db.paymentInvoicingClaim.findFirst({ where: { id: claimId }, select: { startedAt: true, tenantId: true, paymentId: true } });
  const startedAt = claim?.startedAt?.getTime() ?? now();
  if (now() - startedAt > invoicingTimings.startWindowMs) {
    throw new EmissionError('INVOICING_CLAIM_EXPIRING', 'Pasó demasiado tiempo desde que empezó la emisión para pedir el CAE: volvé a intentar.');
  }
  let expired = false;
  const running = call({
    // Antes de pedir el CAE: se escribe en la marca que se pide, con la serie y el número previsto
    // y los datos del comprobante (DEF-460). Si no se puede escribir, el CAE no se pide: una
    // emisión que muere después siempre deja rastro para resolverla.
    beforeCae: async (next: CaeRequest) => {
      if (expired) throw new EmissionError('ARCA_DEADLINE_PASSED', 'El plazo total venció antes de pedir el CAE: no se pidió.');
      try {
        await db.paymentInvoicingClaim.update({
          where: { id: claimId },
          data: {
            caeRequestedAt: new Date(),
            issuerId: next.issuerId,
            cbteTipo: next.cbteTipo,
            puntoDeVenta: next.puntoDeVenta,
            numero: next.numero,
            ...(opts.draft ? { draft: opts.draft } : {}),
          },
        });
      } catch (error) {
        logger.error('No se pudo registrar el pedido del CAE: no se pide', { claimId, error: (error as Error).message });
        throw new EmissionError('CAE_REQUEST_NOT_RECORDED', 'No se pudo registrar el pedido del CAE: no se pidió. Volvé a intentar.');
      }
    },
  });
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<'deadline'>((resolve) => {
    timer = setTimeout(() => resolve('deadline'), invoicingTimings.totalMs);
  });
  const first = await Promise.race([running.then((value) => ({ value }), (error) => ({ error })), deadline]);
  if (timer) clearTimeout(timer);
  if (first !== 'deadline') {
    if ('error' in first) throw first.error;
    return first.value;
  }

  expired = true;
  logger.warn('ARCA no respondió dentro del plazo total: la emisión sigue y su resultado se resuelve solo', { claimId });
  await db.paymentInvoicingClaim
    .update({ where: { id: claimId }, data: { outcome: 'Desconocido' } })
    .catch((e: Error) => logger.error('No se pudo marcar la emisión como desconocida', { claimId, error: e.message }));
  void settleLate(db, claimId, claim?.tenantId, running, onLate);
  throw new EmissionError(
    'ARCA_RESULT_PENDING',
    'ARCA no respondió a tiempo: todavía no se sabe si autorizó el comprobante. El sistema lo resuelve solo: si lo autoriza, lo guarda; no lo vuelvas a emitir.',
  );
}

/** La respuesta tardía de una emisión cuyo plazo venció: nunca se descarta. */
async function settleLate<T>(db: Db, claimId: string, tenantId: string | undefined, running: Promise<T>, onLate: (result: T) => Promise<void>) {
  let result: T;
  try {
    result = await running;
  } catch (error) {
    logger.warn('La emisión que venció el plazo terminó sin CAE: la marca se cierra como rechazada', {
      claimId,
      error: (error as Error)?.message,
    });
    await db.paymentInvoicingClaim
      .update({ where: { id: claimId }, data: { outcome: 'Rechazado', finishedAt: new Date() } })
      .catch((e: Error) => logger.error('No se pudo cerrar la marca rechazada', { claimId, error: e.message }));
    return;
  }
  try {
    await onLate(result);
    logger.warn('ARCA autorizó tarde un comprobante sobre un cobro: quedó guardado', { claimId, cae: (result as any)?.cae });
  } catch (error) {
    logger.error('ARCA autorizó tarde un comprobante que no se pudo guardar: la anulación del cobro queda bloqueada', {
      claimId,
      cae: (result as any)?.cae,
      error: (error as Error)?.message,
    });
    await db.paymentInvoicingClaim
      .updateMany({ where: { id: claimId }, data: { outcome: 'AutorizadoSinGuardar', finishedAt: new Date(), authorizedAt: new Date() } })
      .catch((e: Error) => logger.error('No se pudo marcar la emisión como autorizada sin guardar', { claimId, error: e.message }));
    return;
  }
  // El aviso va aparte: si falla, el resultado de la marca ya quedó escrito (DEF-462).
  if (tenantId) {
    await notifyManagers(db, tenantId, {
      title: 'Comprobante autorizado tarde',
      message: `ARCA autorizó tarde el comprobante (CAE ${(result as any)?.cae ?? '—'}) sobre un cobro: quedó guardado. Revisá que el cobro esté vigente.`,
      entityType: 'PaymentInvoicingClaim',
      entityId: claimId,
    }).catch((e: Error) => logger.error('No se pudo avisar del comprobante autorizado tarde', { claimId, error: e.message }));
  }
}

/**
 * ARCA autorizó: la marca pasa a autorizada, con el CAE, el tipo, el punto de venta y el número,
 * antes de guardar el comprobante. Se reintenta; si igual no se puede escribir, se registra como
 * error con el CAE y devuelve `false`: el guardado protegido igual relee el cobro (DEF-437).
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
 * `CobroAnulado`, queda en la auditoría (con el usuario que disparó la emisión) y se avisa a la
 * gerencia; el que llama responde con un error.
 */
export async function storePaymentComprobante(
  db: Db,
  claimId: string | null,
  data: any,
  ctx: { userId?: string | null; audit?: { entity: string; entityId: string; changes: Record<string, unknown> } } = {},
): Promise<any> {
  return db.$transaction(async (tx: Db) => {
    const rows: { voidedAt: Date | null }[] = await tx.$queryRaw(
      Prisma.sql`SELECT "voidedAt" FROM payments WHERE id = ${data.paymentId} AND "tenantId" = ${data.tenantId} FOR UPDATE`,
    );
    // La auditoría de quien pidió el guardado (por ejemplo, una recuperación) va en la misma transacción.
    const audit = async (comprobanteId: string) => {
      if (!ctx.audit) return;
      await tx.auditLog.create({
        data: {
          tenantId: data.tenantId,
          userId: ctx.userId ?? null,
          action: 'UPDATE',
          entity: ctx.audit.entity,
          entityId: ctx.audit.entityId,
          changes: { ...ctx.audit.changes, comprobanteId },
        },
      });
    };
    if (!rows[0]?.voidedAt) {
      const comprobante = await tx.comprobante.create({ data });
      if (claimId) await tx.paymentInvoicingClaim.deleteMany({ where: { id: claimId } });
      await audit(comprobante.id);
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
        userId: ctx.userId ?? null,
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
    await notifyManagers(tx, data.tenantId, {
      title: 'Comprobante sobre un cobro anulado',
      message: `ARCA autorizó el comprobante ${data.puntoDeVenta}-${data.numero} (CAE ${data.cae}) sobre un cobro que se anuló mientras se emitía. Quedó guardado y marcado «requiere nota de crédito»: emití su nota de crédito.`,
      entityType: 'Comprobante',
      entityId: comprobante.id,
    });
    logger.error('Comprobante autorizado sobre un cobro anulado: queda marcado «requiere nota de crédito»', {
      comprobanteId: comprobante.id,
      paymentId: data.paymentId,
      cae: data.cae,
    });
    await audit(comprobante.id);
    return comprobante;
  });
}

/**
 * Cuando las notas de crédito emitidas de un comprobante marcado «requiere nota de crédito» suman
 * su total, se apaga esa marca (y la insignia de la pantalla), con auditoría (DEF-462).
 */
export async function clearRequiresCreditNote(
  db: Db,
  original: { id: string; tenantId: string; requiresCreditNote?: boolean | null; impTotal: unknown },
  creditNote: { id: string; impTotal: unknown },
  ctx: { userId?: string | null } = {},
): Promise<boolean> {
  if (!original.requiresCreditNote) return false;
  const notes: { impTotal: unknown }[] = await db.comprobante.findMany({
    where: { originalComprobanteId: original.id, status: 'Emitido' },
    select: { impTotal: true },
  });
  const credited = notes.reduce((acc: Decimal, n) => acc.plus(String(n.impTotal)), new Decimal(0));
  if (credited.lt(String(original.impTotal))) return false;
  await db.comprobante.update({ where: { id: original.id }, data: { requiresCreditNote: false } });
  await db.auditLog.create({
    data: {
      tenantId: original.tenantId,
      userId: ctx.userId ?? null,
      action: 'UPDATE',
      entity: 'Comprobante',
      entityId: original.id,
      changes: { operation: 'comprobante.credit-note-issued', creditNoteId: creditNote.id },
    },
  });
  return true;
}

/**
 * Fin de la emisión. Sin CAE (ARCA rechazó o falló) la marca se quita, con la fila del cobro
 * bloqueada; con el comprobante guardado ya se quitó al guardarlo. Si quedó autorizada sin guardar,
 * queda con su fin. Una marca con resultado pendiente o ya cerrada por la respuesta tardía no se
 * toca: la cierra la propia llamada cuando termina. Un error se registra: no se traga.
 */
export async function endPaymentInvoicing(db: Db, claimId: string, outcome: { authorizedNotStored?: boolean } = {}): Promise<void> {
  try {
    await db.$transaction(async (tx: Db) => {
      const claim = await tx.paymentInvoicingClaim.findFirst({
        where: { id: claimId },
        select: { paymentId: true, tenantId: true, authorizedAt: true, outcome: true },
      });
      if (!claim) return;
      if (claim.outcome) return;
      if (outcome.authorizedNotStored || claim.authorizedAt) {
        if (outcome.authorizedNotStored) {
          logger.error('ARCA autorizó un comprobante sobre un cobro que no se pudo guardar: la anulación del cobro queda bloqueada', {
            claimId,
            paymentId: claim.paymentId,
          });
        }
        await tx.paymentInvoicingClaim.update({
          where: { id: claimId },
          data: { finishedAt: new Date(), outcome: 'AutorizadoSinGuardar', ...(claim.authorizedAt ? {} : { authorizedAt: new Date() }) },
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

/** Una emisión que puede seguir viva: sin fin registrado y más joven que la vida máxima de una emisión. */
export function emissionMayBeAlive(claim: { startedAt: Date; finishedAt: Date | null }, now = new Date()): boolean {
  return !claim.finishedAt && claim.startedAt.getTime() > now.getTime() - emissionMaxLifetimeMs();
}

/** Por qué una marca frena la anulación del cobro. */
export type InvoicingBlock = { code: 'IN_PROGRESS' } | { code: 'RESULT_UNKNOWN'; claimId: string; stuck: boolean };

/**
 * Lo que frena la anulación del cobro: una emisión en curso (marca reciente sin terminar), una
 * autorizada cuyo comprobante no está, o una con resultado desconocido. Esta última tiene su propio
 * código: si la llamada puede seguir viva, se resuelve sola; si no (el proceso se cayó), hay que
 * verificar en ARCA y liberarla (`stuck`). La autorizada deja de contar solo con el comprobante de
 * ESA emisión sobre ese cobro, que coincida en CAE, tipo, punto de venta y número (DEF-439). Una
 * marca abandonada o rechazada ya no cuenta.
 */
export async function invoicingBlock(db: Db, paymentId: string, now = new Date()): Promise<InvoicingBlock | null> {
  const claims: ClaimRow[] = await db.paymentInvoicingClaim.findMany({ where: { paymentId }, select: CLAIM_SELECT });
  let block: InvoicingBlock | null = null;
  for (const claim of claims) {
    if (claim.outcome === 'Rechazado' || claim.outcome === 'NoEmitido') continue;
    if (claim.outcome === 'Desconocido') {
      return { code: 'RESULT_UNKNOWN', claimId: claim.id, stuck: !emissionMayBeAlive(claim, now) };
    }
    // Con el CAE pedido y sin fin, nunca se da por abandonada: mientras la emisión puede seguir
    // viva está en curso; después, el proceso pudo morir con un comprobante autorizado en ARCA y el
    // resultado es desconocido (DEF-460).
    if (caePendingWithoutEnd(claim)) {
      if (emissionMayBeAlive(claim, now)) {
        block = { code: 'IN_PROGRESS' };
        continue;
      }
      return { code: 'RESULT_UNKNOWN', claimId: claim.id, stuck: true };
    }
    if (claim.outcome === 'CobroAnulado') {
      block = { code: 'IN_PROGRESS' };
      continue;
    }
    if (!claim.authorizedAt) {
      if (!claim.finishedAt && claim.startedAt.getTime() > now.getTime() - INVOICING_CLAIM_TTL_MS) block = { code: 'IN_PROGRESS' };
      continue;
    }
    const match: Record<string, unknown> = { paymentId };
    for (const key of ['cae', 'cbteTipo', 'puntoDeVenta', 'numero'] as const) if (claim[key] != null) match[key] = claim[key];
    if (Object.keys(match).length === 1 || (await db.comprobante.count({ where: match })) === 0) block = { code: 'IN_PROGRESS' };
  }
  return block;
}

export async function hasInvoicingInProgress(db: Db, paymentId: string, now = new Date()): Promise<boolean> {
  return (await invoicingBlock(db, paymentId, now)) !== null;
}

/**
 * Una marca «desconocido» que no se resuelve sola (la llamada ya no puede seguir viva): aviso a la
 * gerencia, una sola vez por marca, para que verifiquen en ARCA y la liberen.
 */
export async function notifyUnresolvedClaimOnce(db: Db, tenantId: string, claimId: string): Promise<void> {
  const already = await db.notification.count({ where: { tenantId, entityType: 'PaymentInvoicingClaim', entityId: claimId } });
  if (already > 0) return;
  await notifyManagers(db, tenantId, {
    title: 'Emisión de comprobante sin resultado',
    message:
      'Una emisión de comprobante sobre un cobro quedó sin resultado (ARCA no respondió y el proceso ya no sigue). Verificá en ARCA si el comprobante existe y, después, liberá la marca desde la operación (ver el manual de operación).',
    entityType: 'PaymentInvoicingClaim',
    entityId: claimId,
  });
}

/** Una marca que la resolución automática puede intentar resolver: CAE pedido, sin fin y ya no viva. */
export function needsAutomaticResolution(claim: ClaimRow & { issuerId?: string | null }, now = new Date()): boolean {
  const pending = claim.outcome === 'Desconocido' || caePendingWithoutEnd(claim);
  return pending && Boolean(claim.caeRequestedAt) && !claim.finishedAt && !emissionMayBeAlive(claim, now);
}

/**
 * Resuelve sola una marca cuya emisión ya no puede estar viva (DEF-460): consulta el comprobante en
 * ARCA por la serie y el número previsto. Si existe, lo guarda con el guardado protegido; si ARCA
 * confirma que no existe, la marca se cierra como no emitida; con cualquier otra respuesta sigue
 * trabada. Devuelve cómo quedó.
 */
export async function resolveAbandonedClaim(
  db: Db,
  claim: ClaimRow & { tenantId: string; paymentId: string; issuerId?: string | null; draft?: any },
  lookup: (q: CaeRequest) => Promise<{ cae: string; caeFchVto: string } | null>,
): Promise<'stored' | 'not-issued' | 'unresolved'> {
  if (!claim.issuerId || claim.cbteTipo == null || claim.puntoDeVenta == null || claim.numero == null || !claim.draft) return 'unresolved';
  let found: { cae: string; caeFchVto: string } | null;
  try {
    found = await lookup({ issuerId: claim.issuerId, cbteTipo: claim.cbteTipo, puntoDeVenta: claim.puntoDeVenta, numero: claim.numero });
  } catch (error) {
    logger.warn('No se pudo consultar en ARCA una emisión sin resultado: sigue trabada', { claimId: claim.id, error: (error as Error).message });
    return 'unresolved';
  }
  if (!found) {
    await db.paymentInvoicingClaim.update({ where: { id: claim.id }, data: { outcome: 'NoEmitido', finishedAt: new Date() } });
    logger.warn('ARCA confirma que la emisión sin resultado no se emitió: la marca se cierra', { claimId: claim.id });
    return 'not-issued';
  }
  await db.paymentInvoicingClaim.update({ where: { id: claim.id }, data: { authorizedAt: new Date(), cae: found.cae } });
  await storePaymentComprobante(
    db,
    claim.id,
    { ...claim.draft, tenantId: claim.tenantId, paymentId: claim.paymentId, numero: claim.numero, cae: found.cae, caeFchVto: new Date(found.caeFchVto), emittedAt: new Date() },
    { audit: { entity: 'Payment', entityId: claim.paymentId, changes: { operation: 'payment.invoicing-claim.auto-resolve', claimId: claim.id, cae: found.cae, numero: claim.numero } } },
  );
  logger.warn('Una emisión sin resultado se resolvió sola: ARCA tenía el comprobante y quedó guardado', { claimId: claim.id, cae: found.cae });
  return 'stored';
}
