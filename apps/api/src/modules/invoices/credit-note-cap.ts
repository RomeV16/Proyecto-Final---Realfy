import { ConflictException } from '@nestjs/common';
import Decimal from 'decimal.js';

/** Una alícuota de un comprobante: base e IVA, como se informan a ARCA. */
export interface IvaLine {
  Id: number;
  BaseImp: number | string;
  Importe: number | string;
}

/** Lo que una nota de crédito (ya emitida o en curso) acredita. */
export interface CreditedAmount {
  total: Decimal.Value;
  iva?: IvaLine[] | null;
}


function byAlicuota(lines: IvaLine[] | null | undefined): Map<number, { base: Decimal; iva: Decimal }> {
  const out = new Map<number, { base: Decimal; iva: Decimal }>();
  for (const line of lines ?? []) {
    const current = out.get(Number(line.Id)) ?? { base: new Decimal(0), iva: new Decimal(0) };
    out.set(Number(line.Id), {
      base: current.base.plus(line.BaseImp),
      iva: current.iva.plus(line.Importe),
    });
  }
  return out;
}

/** Lo que queda por acreditar de un comprobante, en total y por alícuota. */
export function remainingToCredit(
  original: { total: Decimal.Value; iva?: IvaLine[] | null },
  credited: CreditedAmount[],
): { total: Decimal; iva: Map<number, { base: Decimal; iva: Decimal }> } {
  const iva = byAlicuota(original.iva);
  let total = new Decimal(original.total);
  for (const note of credited) {
    total = total.minus(note.total);
    for (const [id, amounts] of byAlicuota(note.iva)) {
      const left = iva.get(id) ?? { base: new Decimal(0), iva: new Decimal(0) };
      iva.set(id, { base: left.base.minus(amounts.base), iva: left.iva.minus(amounts.iva) });
    }
  }
  return { total, iva };
}

/**
 * Una nota de crédito no puede acreditar más que el comprobante original, ni en total ni por alícuota. Se llama
 * con el original bloqueado: dos notas simultáneas (desde puntos de venta distintos) se ven entre sí.
 */
export function assertWithinOriginal(
  original: { total: Decimal.Value; iva?: IvaLine[] | null },
  credited: CreditedAmount[],
  note: CreditedAmount,
): void {
  const remaining = remainingToCredit(original, credited);
  if (new Decimal(note.total).greaterThan(remaining.total)) {
    throw new ConflictException({
      error: 'CREDIT_NOTE_EXCEEDS_ORIGINAL',
      message: `The credit note exceeds what is left to credit (${remaining.total.toFixed(2)})`,
      remaining: remaining.total.toFixed(2),
    });
  }
  for (const [id, amounts] of byAlicuota(note.iva)) {
    const left = remaining.iva.get(id);
    if (!left) {
      throw new ConflictException({
        error: 'CREDIT_NOTE_EXCEEDS_ORIGINAL',
        message: `The original voucher has no IVA rate ${id} to credit`,
        remaining: remaining.total.toFixed(2),
      });
    }
    // El tope es acumulado y exacto: lo ya acreditado (emitido o en curso) más esta nota no pasa del original en ninguna
    // alícuota, ni en base ni en IVA. La tolerancia de un centavo es solo de la validación de cada nota (IVA ≈ base × tasa).
    if (amounts.base.greaterThan(left.base) || amounts.iva.greaterThan(left.iva)) {
      throw new ConflictException({
        error: 'CREDIT_NOTE_EXCEEDS_ORIGINAL',
        message: `The credit note exceeds what is left to credit for IVA rate ${id}`,
        remaining: remaining.total.toFixed(2),
      });
    }
  }
}
