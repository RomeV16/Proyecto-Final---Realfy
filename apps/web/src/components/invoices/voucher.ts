import { Money, parseDecimal } from '@realfy/shared';
import { formatCompNumber } from '@/lib/format';

/** Un comprobante como lo devuelve la API (`GET /invoices` y `GET /invoices/:id`). */
export interface Voucher {
  id: string;
  type: string;
  status?: string | null;
  cbteTipo?: number | null;
  puntoDeVenta: number;
  numero: number;
  issuerId?: string | null;
  receptorName?: string | null;
  receptorFiscalCondition?: string | null;
  docNro?: string | null;
  impTotal?: string | number | null;
  impNeto?: string | number | null;
  impIva?: string | number | null;
  impExento?: string | number | null;
  impTrib?: string | number | null;
  currency?: string | null;
  cae?: string | null;
  /** ARCA lo autorizó sobre un cobro que se anuló mientras tanto: hay que emitir su nota de crédito. */
  requiresCreditNote?: boolean | null;
  /** El ambiente en que se emitió: un comprobante simulado en un servidor real se muestra como de prueba. */
  environment?: 'simulado' | 'homologacion' | 'produccion' | null;
  caeFchVto?: string | null;
  emittedAt?: string | null;
  createdAt: string;
  fchServDesde?: string | null;
  fchServHasta?: string | null;
  fchVtoPago?: string | null;
  /** `externo`: lo emitió otro sistema en el mismo punto de venta y solo se registró acá. */
  origin?: 'plataforma' | 'externo' | null;
  paymentId?: string | null;
  ownerStatementId?: string | null;
  feeInstallmentId?: string | null;
  payment?: { method?: string | null; reference?: string | null; paidAt?: string | null } | null;
  originalComprobante?: VoucherRef | null;
  creditNotes?: VoucherRef[] | null;
}

export interface VoucherRef {
  id: string;
  type: string;
  puntoDeVenta: number;
  numero: number;
  impTotal?: string | number | null;
}

export type VoucherState = 'authorized' | 'credited' | 'pending';

export const isCreditNote = (type: string) => type.startsWith('NotaCredito');
export const isInvoice = (type: string) => type.startsWith('Factura');
export const isDebitNote = (type: string) => type.startsWith('NotaDebito');
/** Lo que se acredita con una nota de crédito: una factura o una nota de débito. */
export const isCreditable = (type: string) => isInvoice(type) || isDebitNote(type);

/** La letra del comprobante (A, B o C), que es el último carácter del tipo. */
export const voucherLetter = (type: string) => type.slice(-1).toUpperCase();

/** Código de ARCA del tipo de comprobante con tres cifras: 11 -> "011". */
export const voucherCode = (cbteTipo?: number | null) => (cbteTipo == null ? null : String(cbteTipo).padStart(3, '0'));

/** Punto de venta y número: `0001-00000042`. */
export const voucherNumber = (v: Pick<Voucher, 'puntoDeVenta' | 'numero'>) =>
  formatCompNumber(v.puntoDeVenta, v.numero ?? 0);

/** CUIT de once cifras con guiones (`20-12345678-9`); cualquier otro documento queda como vino. */
export function formatDocNumber(doc?: string | null): string | null {
  if (!doc) return null;
  const digits = doc.replace(/\D/g, '');
  return digits.length === 11 ? `${digits.slice(0, 2)}-${digits.slice(2, 10)}-${digits.slice(10)}` : doc;
}

/** Estado frente a ARCA: sin CAE todavía, autorizado, o autorizado y con una nota de crédito encima. */
export function voucherState(v: Pick<Voucher, 'cae' | 'creditNotes'>): VoucherState {
  if (!v.cae) return 'pending';
  return (v.creditNotes?.length ?? 0) > 0 ? 'credited' : 'authorized';
}

/** Las notas de crédito ya cubren todo el total: no queda nada por acreditar (suma exacta, en decimales). */
export function fullyCredited(v: Pick<Voucher, 'impTotal' | 'creditNotes'>): boolean {
  const notes = v.creditNotes ?? [];
  if (notes.length === 0) return false;
  const credited = notes.reduce((sum, nc) => sum.plus(parseDecimal(String(nc.impTotal ?? '0')) ?? 0), new Money(0));
  const total = parseDecimal(String(v.impTotal ?? '0')) ?? new Money(0);
  return credited.greaterThanOrEqualTo(total);
}

/** Importe con signo (texto decimal exacto): una nota de crédito resta. */
export function signedTotal(v: Pick<Voucher, 'type' | 'impTotal'>): string {
  const total = parseDecimal(String(v.impTotal ?? '0'));
  if (!total) return '0';
  return (isCreditNote(v.type) ? total.negated() : total).toFixed(2);
}
