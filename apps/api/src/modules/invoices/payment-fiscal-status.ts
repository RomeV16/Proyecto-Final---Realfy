import Decimal from 'decimal.js';
import { voucherTypeInfo } from '@realfy/shared';
import { creditedOfVoucher, isFullyCredited, outstandingCredit } from './credit-note-cap';

type Db = any;

/**
 * La ÚNICA regla de «este cobro tiene un comprobante vigente» y de «este comprobante requiere su nota de crédito». La usan la
 * anulación del cobro, el guardado protegido de la emisión (también el del conciliador y la sincronización), la marca
 * «requiere nota de crédito», la facturación por cuenta del locador, el panel fiscal y los reportes.
 *
 * - Una factura o una nota de débito sigue vigente mientras lo acreditado por sus notas de crédito emitidas sea menor que el
 *   original, con la misma cuenta del tope de las notas de crédito (`outstandingCredit`). Acreditada en parte, sigue vigente.
 * - Una nota de crédito nunca está vigente en este sentido: no se acredita (y nunca requiere otra nota de crédito).
 * - Solo cuentan los comprobantes del ambiente pedido: uno simulado no se puede acreditar desde un servidor real.
 */

/** Un comprobante de un cobro con algo todavía por acreditar. */
export interface PendingVoucher {
  id: string;
  type: string;
  cbteTipo: number;
  puntoDeVenta: number;
  numero: number;
  currency: string;
  environment: string;
  total: string;
  credited: string;
  pending: string;
  requiresCreditNote: boolean;
}

/** Facturas y notas de débito: lo que se acredita con una nota de crédito. Un tipo desconocido se trata como factura. */
export function isCreditable(cbteTipo: number): boolean {
  return voucherTypeInfo(cbteTipo)?.kind !== 'credito';
}

/** El importe con signo: una nota de crédito resta; una factura o una nota de débito suma. */
export function signedTotal(voucher: { cbteTipo: number; impTotal: unknown }): Decimal {
  const total = new Decimal(String(voucher.impTotal ?? '0'));
  return isCreditable(voucher.cbteTipo) ? total : total.negated();
}

const NOTE_SELECT = {
  impTotal: true,
  impNeto: true,
  impIva: true,
  impTotConc: true,
  impOpEx: true,
  impTrib: true,
  ivaArray: true,
  tributos: true,
} as const;

/**
 * Los comprobantes vigentes de un cobro, con lo pendiente de acreditar de cada uno. Se llama con el cobro bloqueado y dentro
 * de la transacción de la anulación: una emisión nueva sobre el cobro (factura o nota de débito) espera ese bloqueo, y una nota
 * de crédito que termina mientras tanto solo puede bajar lo pendiente, nunca subirlo.
 */
export async function pendingVouchersOfPayment(db: Db, paymentId: string, environment: Record<string, unknown>): Promise<PendingVoucher[]> {
  const rows: any[] = await db.comprobante.findMany({
    where: { paymentId, status: 'Emitido', ...environment },
    select: {
      id: true,
      type: true,
      cbteTipo: true,
      puntoDeVenta: true,
      numero: true,
      currency: true,
      environment: true,
      requiresCreditNote: true,
      ...NOTE_SELECT,
      creditNotes: { where: { status: 'Emitido' }, select: NOTE_SELECT },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const out: PendingVoucher[] = [];
  for (const row of rows) {
    if (!isCreditable(row.cbteTipo)) continue;
    const pending = outstandingCredit(creditedOfVoucher(row), (row.creditNotes ?? []).map(creditedOfVoucher)).total;
    if (!pending.greaterThan(0)) continue;
    const total = new Decimal(String(row.impTotal));
    out.push({
      id: row.id,
      type: row.type,
      cbteTipo: row.cbteTipo,
      puntoDeVenta: row.puntoDeVenta,
      numero: row.numero,
      currency: row.currency,
      environment: row.environment,
      total: total.toFixed(2),
      credited: total.minus(pending).toFixed(2),
      pending: pending.toFixed(2),
      requiresCreditNote: Boolean(row.requiresCreditNote),
    });
  }
  return out;
}

/** ¿Las notas de crédito emitidas de este comprobante ya lo acreditan por completo? */
export async function fullyCreditedVoucher(db: Db, original: { id: string; impTotal: unknown } & Record<string, unknown>): Promise<boolean> {
  const notes: any[] = await db.comprobante.findMany({
    where: { originalComprobanteId: original.id, status: 'Emitido' },
    select: NOTE_SELECT,
  });
  return isFullyCredited(creditedOfVoucher(original), notes.map(creditedOfVoucher));
}

/**
 * Lo facturado neto de un grupo de comprobantes (los de un cobro, con sus notas de crédito): cada comprobante con su signo y
 * cada nota de crédito una sola vez, venga en el grupo o colgada de su original.
 */
export function netInvoiced(vouchers: VoucherWithNotes[]): Decimal {
  let net = new Decimal(0);
  for (const amount of netInvoicedByCurrency(vouchers, 'ARS').values()) net = net.plus(amount);
  return net;
}

type VoucherLike = { id: string; cbteTipo: number; impTotal: unknown; status?: string; currency?: string | null };
type VoucherWithNotes = VoucherLike & { creditNotes?: VoucherLike[] };

/** Lo facturado neto por moneda (la de cada comprobante; la de su original si una nota no la trae): nunca se suman monedas. */
export function netInvoicedByCurrency(vouchers: VoucherWithNotes[], fallbackCurrency: string): Map<string, Decimal> {
  const seen = new Map<string, VoucherLike & { currency: string }>();
  const emitted = (v: VoucherLike) => v.status === undefined || v.status === 'Emitido';
  // Cada comprobante se cuenta una vez por su id (uno sin id, por su posición).
  const keyOf = (v: VoucherLike, where: string) => v.id ?? where;
  vouchers.forEach((v, i) => {
    const currency = v.currency ?? fallbackCurrency;
    if (emitted(v)) seen.set(keyOf(v, `#${i}`), { ...v, currency });
    (v.creditNotes ?? []).forEach((n, j) => {
      const key = keyOf(n, `#${i}.${j}`);
      if (emitted(n) && !seen.has(key)) seen.set(key, { ...n, currency: n.currency ?? currency });
    });
  });
  const out = new Map<string, Decimal>();
  for (const v of seen.values()) out.set(v.currency, (out.get(v.currency) ?? new Decimal(0)).plus(signedTotal(v)));
  return out;
}
