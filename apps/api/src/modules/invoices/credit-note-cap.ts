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
/** Un tributo del comprobante (por su código) y su importe. */
export interface TributoAmount {
  id: number;
  importe: Decimal.Value;
}

export interface CreditedAmount {
  total: Decimal.Value;
  iva?: IvaLine[] | null;
  /** Componentes de la nota: neto, IVA total, no gravado, exento y tributos. Si faltan, ese componente no se controla. */
  neto?: Decimal.Value | null;
  ivaTotal?: Decimal.Value | null;
  conc?: Decimal.Value | null;
  opEx?: Decimal.Value | null;
  trib?: Decimal.Value | null;
  tributos?: TributoAmount[] | null;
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
  original: CreditedAmount,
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
  // Lo último: el tope del total y de cada alícuota (409) tiene prioridad; acá se controla cada componente que ellos no ven.
  assertComponentsWithinOriginal(original, credited, note, remaining.total);
}

const COMPONENTS = [
  ['neto', 'impNeto'],
  ['ivaTotal', 'impIVA'],
  ['conc', 'impTotConc'],
  ['opEx', 'impOpEx'],
  ['trib', 'impTrib'],
] as const;

function exceeds(component: string, credited: Decimal, original: Decimal, remainingTotal: Decimal): never {
  throw new UnprocessableEntityException({
    error: 'CREDIT_NOTE_COMPONENT_EXCEEDS_ORIGINAL',
    component,
    message: `The credit note credits more than the original voucher has in ${component} (${credited.toFixed(2)} credited against ${original.toFixed(2)}): a component the original does not have cannot be credited`,
    remaining: remainingTotal.toFixed(2),
  });
}

/**
 * El tope también es ACUMULADO por componente: neto, IVA, no gravado, exento y cada tributo. Una nota sin alícuotas que acredita
 * «no gravado» donde el original tenía base e IVA deja el IVA sin revertir aunque el total cierre: lo acreditado de cada
 * componente no puede superar lo que el original tenía en él. Así la nota que cierra el total deja cada componente exactamente
 * en el original (la suma de los componentes de cada nota es su total). Un componente que el comprobante original no informa
 * no se controla (solo los clientes que no lo mandan; el servidor siempre lo manda).
 */
function assertComponentsWithinOriginal(original: CreditedAmount, credited: CreditedAmount[], note: CreditedAmount, remainingTotal: Decimal): void {
  const zero = new Decimal(0);
  for (const [key, name] of COMPONENTS) {
    const base = original[key];
    if (base === undefined || base === null) continue;
    const before = credited.reduce((acc, c) => acc.plus(c[key] ?? 0), zero);
    const total = before.plus(note[key] ?? 0);
    if (total.greaterThan(base)) exceeds(name, total, new Decimal(base), remainingTotal);
  }
  const ids = new Set<number>([...(original.tributos ?? []).map((t) => Number(t.id)), ...(note.tributos ?? []).map((t) => Number(t.id))]);
  for (const id of ids) {
    const sum = (list: TributoAmount[] | null | undefined) => (list ?? []).filter((t) => Number(t.id) === id).reduce((acc, t) => acc.plus(t.importe), zero);
    const base = sum(original.tributos);
    const total = credited.reduce((acc, c) => acc.plus(sum(c.tributos)), zero).plus(sum(note.tributos));
    if (original.tributos !== undefined && original.tributos !== null && total.greaterThan(base)) exceeds(`tributo ${id}`, total, base, remainingTotal);
  }
}
