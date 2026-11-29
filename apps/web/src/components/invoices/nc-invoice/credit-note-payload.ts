import {
  Money,
  creditRemaining,
  parseDecimal,
  splitCreditNote,
  toAmountString,
  type CreditableOriginal,
  type EmitCreditNoteBody,
} from '@realfy/shared';
import { localToday } from '@/lib/invoices';

export { localToday };

/** El comprobante que se acredita, como lo devuelve `GET /invoices/:id`. */
export interface OriginalVoucher {
  id: string;
  type: string;
  puntoDeVenta: number;
  numero: number;
  cbteTipo: number;
  concepto?: number | null;
  issuerId: string;
  impTotal: string | number;
  impNeto?: string | number | null;
  impIva?: string | number | null;
  impTotConc?: string | number | null;
  impOpEx?: string | number | null;
  impTrib?: string | number | null;
  monId?: string | null;
  monCotiz?: string | number | null;
  ivaArray?: { Id: number; BaseImp: number | string; Importe: number | string }[] | null;
  tributos?: { id: number; desc?: string; baseImp: string; alic: string; importe: string }[] | null;
  receptorName?: string | null;
  receptorFiscalCondition?: string | null;
  docNro: string;
  docTipo: number;
  condicionIVAReceptorId?: number | null;
  fchServDesde?: string | null;
  fchServHasta?: string | null;
  fchVtoPago?: string | null;
  emittedAt?: string | null;
  createdAt?: string | null;
  /** Notas de crédito ya vinculadas a este comprobante. */
  creditNotes?: CreditNoteOfOriginal[] | null;
}

/** Una nota de crédito ya vinculada al original, con lo que acredita (para repartir la siguiente sobre lo que queda). */
export interface CreditNoteOfOriginal {
  impTotal?: string | number | null;
  impNeto?: string | number | null;
  impIva?: string | number | null;
  impTotConc?: string | number | null;
  impOpEx?: string | number | null;
  impTrib?: string | number | null;
  ivaArray?: { Id: number; BaseImp: number | string; Importe: number | string }[] | null;
  tributos?: { id: number; desc?: string; baseImp: string; alic: string; importe: string }[] | null;
}

export interface CreditNoteInput {
  /** Importe a acreditar como texto decimal (`"1000.50"`). */
  amount: string;
  description: string;
  serviceFrom?: string;
  serviceTo?: string;
  clientRequestId?: string;
  /** Fecha de emisión `AAAA-MM-DD`; por defecto, hoy. */
  today?: string;
}

/** Tipo de nota de crédito que corresponde a cada factura o nota de débito: A -> 3, B -> 8, C -> 13. */
export function creditNoteType(invoiceType: number): number {
  const map: Record<number, number> = { 1: 3, 2: 3, 6: 8, 7: 8, 11: 13, 12: 13 };
  return map[invoiceType] ?? 3;
}

const money = (value: string | number | null | undefined): Money => {
  const parsed = parseDecimal(String(value ?? '0'));
  return parsed ?? new Money(0);
};
const day = (iso?: string | null) => (iso ? iso.slice(0, 10) : null);

/** Lo que todavía se puede acreditar de un comprobante (texto con dos decimales): su total menos las notas de crédito que ya tiene. */
export function creditableAmount(original: Pick<OriginalVoucher, 'impTotal' | 'creditNotes'>): string {
  const credited = (original.creditNotes ?? []).reduce((sum, nc) => sum.plus(money(nc.impTotal)), new Money(0));
  const left = money(original.impTotal).minus(credited);
  return toAmountString(left.isNegative() ? 0 : left);
}

/**
 * Cuerpo de `POST /invoices/emit-nc` para acreditar todo o parte de un comprobante. El reparto entre neto, IVA por
 * alícuota, no gravado, exento y tributos es el de `splitCreditNote` (en `@realfy/shared`), el mismo redondeo con el que
 * el servidor valida: cada alícuota queda a menos de un centavo de base por tasa y todo suma exactamente el total.
 */
export function buildCreditNotePayload(original: OriginalVoucher, input: CreditNoteInput): EmitCreditNoteBody {
  const concepto: 1 | 2 | 3 = original.concepto === 1 || original.concepto === 3 ? original.concepto : 2;
  const today = input.today ?? localToday();
  const text = (value: string | number | null | undefined) => toAmountString(money(value));
  const creditable = (v: CreditNoteOfOriginal & { impNeto?: unknown }, fallbackNeto: string): CreditableOriginal => ({
    impTotal: text(v.impTotal),
    impNeto: text(v.impNeto ?? fallbackNeto),
    impIva: text(v.impIva),
    impTotConc: text(v.impTotConc),
    impOpEx: text(v.impOpEx),
    impTrib: text(v.impTrib),
    iva: (v.ivaArray ?? []).map((l) => ({ id: l.Id, baseImp: text(l.BaseImp), importe: text(l.Importe) })),
    tributos: (v.tributos ?? []).map((t) => ({ id: t.id, ...(t.desc ? { desc: t.desc } : {}), baseImp: text(t.baseImp), alic: t.alic, importe: text(t.importe) })),
  });
  // El reparto es proporcional a lo que QUEDA por acreditar en cada alícuota: la última nota siempre entra.
  const remaining = creditRemaining(
    creditable(original, text(original.impTotal)),
    (original.creditNotes ?? []).map((note) => creditable(note, text(note.impTotal))),
  );
  // Lo ya acreditado por alícuota (el original menos lo que queda): el reparto se formula sobre el acumulado.
  const originalIva = creditable(original, text(original.impTotal)).iva;
  const prior = originalIva.map((l) => {
    const left = remaining.iva.find((r) => r.id === l.id);
    return {
      id: l.id,
      baseImp: toAmountString(money(l.baseImp).minus(money(left?.baseImp))),
      importe: toAmountString(money(l.importe).minus(money(left?.importe))),
    };
  });
  const split = splitCreditNote(remaining, toAmountString(money(input.amount)), prior);
  const iva = split.iva.length > 0 ? split.iva : undefined;
  const tributos = split.tributos.length > 0 ? split.tributos : undefined;

  const fiscalCondition = (original.receptorFiscalCondition ?? 'ConsumidorFinal') as EmitCreditNoteBody['receptor']['fiscalCondition'];
  const originalCotiz = money(original.monCotiz);

  return {
    clientRequestId: input.clientRequestId,
    issuerId: original.issuerId,
    ptoVta: original.puntoDeVenta,
    cbteTipo: creditNoteType(original.cbteTipo),
    concepto,
    cbteFch: today,
    receptor: {
      docTipo: original.docTipo,
      docNro: original.docNro,
      businessName: original.receptorName ?? '',
      fiscalCondition,
      condicionIVAReceptorId: original.condicionIVAReceptorId ?? 5,
    },
    impTotal: split.impTotal,
    impNeto: split.impNeto,
    impIVA: split.impIVA,
    impTotConc: split.impTotConc,
    impOpEx: split.impOpEx,
    impTrib: split.impTrib,
    monId: original.monId === 'DOL' ? 'DOL' : 'PES',
    monCotiz: originalCotiz.greaterThan(0) ? originalCotiz.toString() : '1',
    ...(iva && { iva }),
    ...(tributos && { tributos }),
    cbtesAsoc: [{ tipo: original.cbteTipo, ptoVta: original.puntoDeVenta, nro: original.numero }],
    ...(concepto !== 1 && {
      fchServDesde: input.serviceFrom || day(original.fchServDesde) || today,
      fchServHasta: input.serviceTo || day(original.fchServHasta) || today,
      fchVtoPago: today,
    }),
    description: input.description.slice(0, 500),
  };
}
