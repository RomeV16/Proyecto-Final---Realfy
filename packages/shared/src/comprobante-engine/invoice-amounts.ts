import { Money, toAmountString } from '../money';
import type { ComprobanteLetra } from './index';
import { IVA_EXEMPT_ID, IVA_NOT_TAXED_ID, IVA_RATES } from './voucher-types';

export interface InvoiceLineInput {
  /** Cantidad como texto decimal ("1", "2.5"). */
  quantity: string;
  /** Precio unitario neto como texto decimal ("1500.50"). */
  unitPrice: string;
  /** Código de alícuota de ARCA; 1 = no gravado, 2 = exento. */
  alicuotaId: number;
}

export interface InvoiceAmounts {
  impNeto: string;
  impIVA: string;
  impTotConc: string;
  impOpEx: string;
  impTotal: string;
  iva: Array<{ id: number; baseImp: string; importe: string }>;
}

/** Texto decimal no negativo o `null`: lo que escribe el usuario no se pasa por `Number`. */
export function parseDecimal(raw: string): Money | null {
  const text = raw.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  return new Money(text);
}

/**
 * Importes de una factura a partir de sus renglones, sin coma flotante. El
 * importe de cada renglón se redondea al centavo; el IVA se calcula por
 * alícuota sobre la base de todos sus renglones (como lo informa ARCA). Una
 * factura C no discrimina IVA: todo es neto.
 */
export function computeInvoiceAmounts(
  lines: InvoiceLineInput[],
  letra: ComprobanteLetra,
  extras: { impTrib?: string } = {},
): InvoiceAmounts {
  const bases = new Map<number, Money>();
  let notTaxed = new Money(0);
  let exempt = new Money(0);
  let neto = new Money(0);
  for (const line of lines) {
    const quantity = parseDecimal(line.quantity) ?? new Money(0);
    const unitPrice = parseDecimal(line.unitPrice) ?? new Money(0);
    const subtotal = quantity.times(unitPrice).toDecimalPlaces(2, Money.ROUND_HALF_UP);
    if (letra !== 'C' && line.alicuotaId === IVA_NOT_TAXED_ID) {
      notTaxed = notTaxed.plus(subtotal);
    } else if (letra !== 'C' && line.alicuotaId === IVA_EXEMPT_ID) {
      exempt = exempt.plus(subtotal);
    } else {
      neto = neto.plus(subtotal);
      if (letra !== 'C') {
        bases.set(line.alicuotaId, (bases.get(line.alicuotaId) ?? new Money(0)).plus(subtotal));
      }
    }
  }
  const iva = [...bases.entries()]
    .sort(([a], [b]) => a - b)
    .map(([id, base]) => {
      const rate = new Money(IVA_RATES[id] ?? '0');
      const importe = base.times(rate).div(100).toDecimalPlaces(2, Money.ROUND_HALF_UP);
      return { id, baseImp: toAmountString(base), importe: toAmountString(importe) };
    });
  const impIVA = iva.reduce((acc, i) => acc.plus(i.importe), new Money(0));
  const impTrib = parseDecimal(extras.impTrib ?? '0') ?? new Money(0);
  const total = neto.plus(impIVA).plus(notTaxed).plus(exempt).plus(impTrib);
  return {
    impNeto: toAmountString(neto),
    impIVA: toAmountString(impIVA),
    impTotConc: toAmountString(notTaxed),
    impOpEx: toAmountString(exempt),
    impTotal: toAmountString(total),
    iva,
  };
}
