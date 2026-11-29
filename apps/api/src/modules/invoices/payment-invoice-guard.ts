import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import Decimal from 'decimal.js';
import { MANAGEMENT_ROLES } from '../../common/auth/role-groups';

type Db = any;

const logger = new Logger('PaymentInvoiceGuard');

/**
 * Comprobantes sobre un cobro. Una emisión es un intento de emisión (`emission_attempts`): es la ÚNICA fuente de verdad de
 * «hay una emisión en curso sobre este cobro» (no hay una tabla de marcas aparte). Este módulo lee esa tabla para decidir si un
 * cobro se puede anular, y guarda los tiempos de la emisión que usan los dos lados.
 */

/**
 * Vigencia de una reserva que todavía no pidió el CAE. Pasado este tiempo sin que la emisión haya empezado a llamar a ARCA,
 * se da por abandonada (el proceso se cayó antes de pedir nada).
 */
export const INVOICING_CLAIM_TTL_MS = 15 * 60_000;

/**
 * Tiempos de la emisión. Un solo juego, un objeto (no constantes) para que las pruebas los acorten.
 * - `totalMs`: plazo TOTAL de la llamada a ARCA (ticket, consulta y CAE; con corte de la conexión). Al vencer, el usuario recibe
 *   «resultado desconocido» y la llamada sigue: si llega un CAE tarde, se guarda solo.
 * - `startWindowMs`: la llamada solo empieza dentro de este margen desde que se reservó el intento.
 * - `lateGraceMs`: lo que puede tardar todavía una respuesta de ARCA ya pedida más el guardado.
 * La vida máxima de una emisión (`emissionMaxLifetimeMs`) es la suma de las tres y es menor que el plazo por intento
 * (`ATTEMPT_INFLIGHT_MS`, 10 minutos): ningún intento se da por abandonado antes de que su llamada pueda haber terminado.
 */
export const invoicingTimings = { totalMs: 150_000, startWindowMs: 60_000, lateGraceMs: 90_000 };

/** Lo más que puede vivir una emisión: empezar, el plazo total y una respuesta tardía. */
export const emissionMaxLifetimeMs = () => invoicingTimings.startWindowMs + invoicingTimings.totalMs + invoicingTimings.lateGraceMs;

/** Lo que el guardado de un intento sabe de su emisión. */
export interface AttemptLike {
  id: string;
  status: string;
  reservedAt: Date;
  sentAt?: Date | null;
  lastError?: string | null;
  cae?: string | null;
  payload?: any;
}

/** El intento puede seguir vivo: pidió el CAE (o lo reservó) hace menos que la vida máxima de una emisión. */
export function emissionMayBeAlive(attempt: { sentAt?: Date | null; reservedAt: Date }, now = new Date()): boolean {
  const since = (attempt.sentAt ?? attempt.reservedAt).getTime();
  return since > now.getTime() - emissionMaxLifetimeMs();
}

/** Estados sin resolver de un intento. «Autorizado» y «Liberado» ya no cuentan. */
export const UNRESOLVED_ATTEMPT_STATUSES = ['EnCurso', 'SinGuardar'] as const;

/** Aviso en la bandeja de Admin y Gerente de la inmobiliaria. */
export async function notifyManagers(db: Db, tenantId: string, notice: { title: string; message: string; entityType: string; entityId: string }) {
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
 * Bloquea la fila del cobro (la misma que bloquea la anulación) y devuelve su estado: `null` si el cobro no existe o es de
 * otra inmobiliaria, y la fecha de anulación (o `null`) si existe. Las dos operaciones que se excluyen entre sí (emitir y
 * anular) pasan por acá.
 */
export async function lockPayment(tx: Db, tenantId: string, paymentId: string): Promise<{ voidedAt: Date | null } | null> {
  const rows: { voidedAt: Date | null }[] = await tx.$queryRaw(
    Prisma.sql`SELECT "voidedAt" FROM payments WHERE id = ${paymentId} AND "tenantId" = ${tenantId} FOR UPDATE`,
  );
  return rows[0] ?? null;
}

/** Por qué una emisión frena la anulación del cobro. */
export type InvoicingBlock = { code: 'IN_PROGRESS' } | { code: 'RESULT_UNKNOWN'; claimId: string; stuck: boolean };

/**
 * Lo que frena la anulación del cobro, mirando los intentos de emisión sin resolver de ese cobro:
 * - un intento reservado que todavía no pidió el CAE frena mientras no pasó su vigencia; vencida, se da por abandonado;
 * - uno «autorizado sin guardar» (el CAE existe y el comprobante no) frena hasta que se guarde o un Admin lo resuelva;
 * - uno que ya pidió el CAE y no terminó NUNCA se da por abandonado: mientras puede seguir vivo está en curso; pasada su
 *   vida máxima el resultado es desconocido (el proceso pudo morir con un comprobante autorizado en ARCA) y hay que
 *   verificar en ARCA (`stuck`); uno con el plazo total vencido es «resultado desconocido» (se resuelve solo si la
 *   llamada sigue viva).
 */
export async function invoicingBlock(db: Db, paymentId: string, now = new Date()): Promise<InvoicingBlock | null> {
  const attempts: AttemptLike[] = await db.emissionAttempt.findMany({
    where: { paymentId, status: { in: [...UNRESOLVED_ATTEMPT_STATUSES] } },
    select: { id: true, status: true, reservedAt: true, sentAt: true, lastError: true, cae: true },
  });
  let block: InvoicingBlock | null = null;
  for (const attempt of attempts) {
    if (attempt.status === 'SinGuardar') {
      block = { code: 'IN_PROGRESS' };
      continue;
    }
    // EnCurso
    if (attempt.sentAt) {
      const alive = emissionMayBeAlive(attempt, now);
      // Sin respuesta (error marcado) o pasada su vida: no se sabe cómo terminó.
      if (attempt.lastError || !alive) return { code: 'RESULT_UNKNOWN', claimId: attempt.id, stuck: !alive };
      block = { code: 'IN_PROGRESS' };
      continue;
    }
    if (attempt.reservedAt.getTime() > now.getTime() - INVOICING_CLAIM_TTL_MS) block = { code: 'IN_PROGRESS' };
  }
  return block;
}

export async function hasInvoicingInProgress(db: Db, paymentId: string, now = new Date()): Promise<boolean> {
  return (await invoicingBlock(db, paymentId, now)) !== null;
}

/**
 * Un intento «resultado desconocido» que no se resuelve solo (la llamada ya no puede seguir viva): aviso a la gerencia, una
 * sola vez por intento, para que verifiquen en ARCA y lo resuelvan desde la configuración fiscal.
 */
export async function notifyUnresolvedClaimOnce(db: Db, tenantId: string, attemptId: string): Promise<void> {
  const already = await db.notification.count({ where: { tenantId, entityType: 'EmissionAttempt', entityId: attemptId } });
  if (already > 0) return;
  await notifyManagers(db, tenantId, {
    title: 'Emisión de comprobante sin resultado',
    message:
      'Una emisión de comprobante sobre un cobro quedó sin resultado (ARCA no respondió y el proceso ya no sigue). Verificá en ARCA si el comprobante existe y, después, resolvé el intento desde Configuración fiscal > Emisiones sin resolver.',
    entityType: 'EmissionAttempt',
    entityId: attemptId,
  });
}

/**
 * Cuando las notas de crédito emitidas de un comprobante marcado «requiere nota de crédito» suman su total, se apaga esa marca
 * (y la insignia de la pantalla), con auditoría.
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
  void logger;
  return true;
}
