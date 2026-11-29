import { ConflictException, UnprocessableEntityException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { IVA_RATES } from '@realfy/shared';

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
  const originalByRate = byAlicuota(original.iva);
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
    // La coherencia IVA ≈ base × tasa se mira sobre el ACUMULADO (lo ya acreditado más esta nota), a un centavo: la nota que
    // cierra toma el resto exacto y el acumulado pasa a ser el del original, que ya era coherente.
    const rate = IVA_RATES[id];
    const originalLine = originalByRate.get(id);
    if (rate !== undefined && originalLine) {
      const cumBase = originalLine.base.minus(left.base).plus(amounts.base);
      const cumIva = originalLine.iva.minus(left.iva).plus(amounts.iva);
      const closes = cumBase.equals(originalLine.base) && cumIva.equals(originalLine.iva);
      if (!closes && cumIva.minus(cumBase.times(rate).div(100)).abs().greaterThan('0.01')) {
        throw new UnprocessableEntityException({
          error: 'CREDIT_NOTE_IVA_INCOHERENT',
          message: `The IVA credited so far for rate ${id}% does not match its base once this note is added`,
          remaining: remaining.total.toFixed(2),
        });
      }
    }
  }
}
