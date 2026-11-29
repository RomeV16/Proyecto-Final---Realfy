import { Money, round2, toAmountString } from '../money';
import type { MoneyInput } from '../money';
import { IVA_RATES } from './voucher-types';

/** Los importes de un comprobante que se acredita (texto decimal) y su desglose por alícuota. */
export interface CreditableOriginal {
  impTotal: string;
  impNeto: string;
  impIva: string;
  impTotConc: string;
  impOpEx: string;
  impTrib: string;
  iva: Array<{ id: number; baseImp: string; importe: string }>;
  tributos: Array<{ id: number; desc?: string; baseImp: string; alic: string; importe: string }>;
}

export interface CreditNoteSplit {
  impTotal: string;
  impNeto: string;
  impIVA: string;
  impTotConc: string;
  impOpEx: string;
  impTrib: string;
  iva: Array<{ id: number; baseImp: string; importe: string }>;
  tributos: Array<{ id: number; desc?: string; baseImp: string; alic: string; importe: string }>;
}

/** Tolerancia con la que el servidor acepta el importe de cada alícuota respecto de base por tasa. */
export const IVA_TOLERANCE = new Money('0.01');

/** ¿El importe de la alícuota es base por tasa, dentro de la tolerancia del redondeo? */
export function ivaAmountMatches(baseImp: string, ivaId: number, importe: string): boolean {
  const rate = IVA_RATES[ivaId];
  if (rate === undefined) return false;
  const expected = new Money(baseImp).times(rate).div(100);
  return expected.minus(importe).abs().lessThanOrEqualTo(IVA_TOLERANCE);
}

const cents = (value: MoneyInput): Money => round2(value).times(100);

/**
 * Lo que queda por acreditar de un comprobante: sus importes menos los de las notas de crédito ya emitidas (o en curso),
 * componente por componente y por alícuota. Nunca baja de cero.
 */
export function creditRemaining(original: CreditableOriginal, notes: CreditableOriginal[]): CreditableOriginal {
  const minus = (value: string, parts: string[]): string => {
    const left = parts.reduce((acc, part) => acc.minus(cents(part)), cents(value));
    return toAmountString((left.isNegative() ? new Money(0) : left).div(100));
  };
  const ivaLeft = new Map<number, { base: Money; importe: Money }>();
  for (const l of original.iva) {
    const current = ivaLeft.get(l.id) ?? { base: new Money(0), importe: new Money(0) };
    ivaLeft.set(l.id, { base: current.base.plus(cents(l.baseImp)), importe: current.importe.plus(cents(l.importe)) });
  }
  for (const note of notes) {
    for (const l of note.iva) {
      const left = ivaLeft.get(l.id);
      if (left) ivaLeft.set(l.id, { base: left.base.minus(cents(l.baseImp)), importe: left.importe.minus(cents(l.importe)) });
    }
  }
  const tribLeft = new Map<number, { src: CreditableOriginal['tributos'][number]; base: Money; importe: Money }>();
  for (const t of original.tributos) {
    const current = tribLeft.get(t.id) ?? { src: t, base: new Money(0), importe: new Money(0) };
    tribLeft.set(t.id, { src: current.src, base: current.base.plus(cents(t.baseImp)), importe: current.importe.plus(cents(t.importe)) });
  }
  for (const note of notes) {
    for (const t of note.tributos) {
      const left = tribLeft.get(t.id);
      if (left) tribLeft.set(t.id, { ...left, base: left.base.minus(cents(t.baseImp)), importe: left.importe.minus(cents(t.importe)) });
    }
  }
  const floor = (value: Money) => toAmountString((value.isNegative() ? new Money(0) : value).div(100));
  return {
    impTotal: minus(original.impTotal, notes.map((n) => n.impTotal)),
    impNeto: minus(original.impNeto, notes.map((n) => n.impNeto)),
    impIva: minus(original.impIva, notes.map((n) => n.impIva)),
    impTotConc: minus(original.impTotConc, notes.map((n) => n.impTotConc)),
    impOpEx: minus(original.impOpEx, notes.map((n) => n.impOpEx)),
    impTrib: minus(original.impTrib, notes.map((n) => n.impTrib)),
    iva: [...ivaLeft.entries()].map(([id, l]) => ({ id, baseImp: floor(l.base), importe: floor(l.importe) })),
    tributos: [...tribLeft.values()].map((t) => ({ ...t.src, baseImp: floor(t.base), importe: floor(t.importe) })),
  };
}

/** Lo ya acreditado de una alícuota por las notas anteriores (acumulado, en el texto decimal del comprobante). */
export interface CreditedLine {
  id: number;
  baseImp: string;
  importe: string;
}

/**
 * Reparte el bruto de una alícuota (en centavos) entre base e IVA de una nota INTERMEDIA. La coherencia se formula sobre el
 * ACUMULADO (lo ya acreditado más esta nota): el IVA acumulado queda a menos de un centavo de la base acumulada por la
 * tasa, es decir, el IVA de la nota k es el redondeo de (base acumulada hasta k × tasa) menos el de la acumulada hasta k−1.
 * Nunca pasa de lo que le queda a la alícuota (ni en base ni en IVA: el tope es exacto). La nota que CIERRA toma el resto
 * exacto y el acumulado pasa a ser el del original, que ya era coherente: toda factura se puede acreditar por completo.
 */
function splitLine(
  gross: Money,
  remainingBase: Money,
  remainingIva: Money,
  rate: Money,
  priorBase: Money,
  priorIva: Money,
): { base: Money; importe: Money; ok: boolean } {
  const deviation = (iva: Money, base: Money) => priorIva.plus(iva).minus(priorBase.plus(base).times(rate).div(100)).abs();
  const center = gross.times(rate).div(new Money(100).plus(rate)).toDecimalPlaces(0, Money.ROUND_HALF_UP);
  let best: { base: Money; importe: Money; left: Money } | null = null;
  for (const d of [0, -1, 1, -2, 2, -3, 3]) {
    const importe = center.plus(d);
    const base = gross.minus(importe);
    if (importe.isNegative() || base.isNegative() || importe.greaterThan(remainingIva) || base.greaterThan(remainingBase)) continue;
    // El acumulado (lo ya acreditado más esta nota) tiene que seguir siendo el IVA de la base acumulada a menos de un centavo.
    const left = deviation(importe, base);
    if (!best || left.lessThan(best.left)) best = { base, importe, left };
  }
  if (best && best.left.lessThanOrEqualTo(1)) return { base: best.base, importe: best.importe, ok: true };
  if (best) return { base: best.base, importe: best.importe, ok: false };
  // Sin una combinación que cumpla todo: la más cercana dentro del tope exacto.
  const importe = Money.max(Money.min(center, remainingIva, gross), gross.minus(remainingBase), 0);
  return { base: gross.minus(importe), importe, ok: false };
}

/**
 * Reparte una nota de crédito parcial entre los componentes de lo que QUEDA por acreditar (`remaining`, de
 * `creditRemaining`), con la MISMA regla de redondeo que valida el servidor: cada alícuota recibe su parte del bruto
 * (base más IVA), nunca más de lo que le queda, y el IVA de cada una sale de ese bruto con la tasa, de modo que
 * `importe` queda a menos de un centavo de `base × tasa` y todo suma exactamente el total pedido. Acreditar todo lo que queda
 * devuelve lo que queda tal cual: la última nota siempre entra. Toda la aritmética es decimal exacta, en centavos.
 */
/**
 * `prior` es lo ya acreditado por alícuota (el original menos lo que queda): con él el reparto se formula sobre el acumulado.
 * Sin él, se toma como si no se hubiera acreditado nada.
 */
export function splitCreditNote(original: CreditableOriginal, amount: string, prior: CreditedLine[] = []): CreditNoteSplit {
  const total = cents(amount);
  const originalTotal = cents(original.impTotal);
  // Pedir todo lo que queda (o más) acredita exactamente lo que queda, componente por componente y alícuota por alícuota:
  // la nota que CIERRA toma el resto exacto (como la anulación con lo pendiente), y la última nota siempre entra.
  if (originalTotal.lessThanOrEqualTo(0) || total.greaterThanOrEqualTo(originalTotal)) {
    return {
      impTotal: toAmountString(original.impTotal),
      impNeto: toAmountString(original.impNeto),
      impIVA: toAmountString(original.impIva),
      impTotConc: toAmountString(original.impTotConc),
      impOpEx: toAmountString(original.impOpEx),
      impTrib: toAmountString(original.impTrib),
      iva: original.iva.map((l) => ({ id: l.id, baseImp: toAmountString(l.baseImp), importe: toAmountString(l.importe) })),
      tributos: original.tributos.map((t) => ({ ...t, baseImp: toAmountString(t.baseImp), importe: toAmountString(t.importe) })),
    };
  }
  const ratio = total.div(originalTotal);
  const cap = (part: Money, value: MoneyInput): Money => Money.min(part, cents(value));
  const share = (value: MoneyInput): Money => cap(new Money(value).times(100).times(ratio).toDecimalPlaces(0, Money.ROUND_HALF_UP), value);

  // Tributos: cada uno su parte y el último absorbe el redondeo; el total de tributos es la suma.
  let tribLeft = share(original.impTrib);
  let tributos = original.tributos.length > 0 && tribLeft.greaterThan(0)
    ? original.tributos.map((t, index, all) => {
        const last = index === all.length - 1;
        const importe = last ? Money.min(tribLeft, cents(t.importe)) : share(t.importe);
        tribLeft = tribLeft.minus(importe);
        return { id: t.id, ...(t.desc ? { desc: t.desc } : {}), baseImp: toAmountString(share(t.baseImp).div(100)), alic: t.alic, importe: toAmountString(importe.div(100)) };
      })
    : [];
  let impTrib = tributos.reduce((acc, t) => acc.plus(cents(t.importe)), new Money(0));
  let impTotConc = share(original.impTotConc);
  let impOpEx = share(original.impOpEx);
  // Lo que queda para neto e IVA.
  const rest = total.minus(impTrib).minus(impTotConc).minus(impOpEx);

  let impNeto = rest;
  let impIva = new Money(0);
  const iva: CreditNoteSplit['iva'] = [];
  if (original.iva.length > 0) {
    // Cada alícuota recibe su parte del bruto, sin pasar de lo que le queda; lo que sobra o falta por redondeo se reparte
    // entre las que tienen lugar (nunca en una que ya está llena: la nota la rechazaría el servidor).
    const room = original.iva.map((l) => cents(l.baseImp).plus(cents(l.importe)));
    const gross = original.iva.map((_, i) => share(room[i].div(100)));
    let diff = rest.minus(gross.reduce((acc, g) => acc.plus(g), new Money(0)));
    for (let i = gross.length - 1; i >= 0 && !diff.isZero(); i--) {
      if (diff.greaterThan(0)) {
        const add = Money.min(diff, room[i].minus(gross[i]));
        gross[i] = gross[i].plus(add);
        diff = diff.minus(add);
      } else {
        const take = Money.min(diff.negated(), gross[i]);
        gross[i] = gross[i].minus(take);
        diff = diff.plus(take);
      }
    }
    // Sin lugar en ninguna (no debería pasar si lo pedido es menos de lo que queda): lo que falta va a la última.
    if (!diff.isZero()) gross[gross.length - 1] = gross[gross.length - 1].plus(diff);
    const evaluate = (grosses: Money[]) =>
      original.iva.map((line, i) => {
        const before = prior.filter((p) => p.id === line.id);
        const priorBase = before.reduce((acc, p) => acc.plus(cents(p.baseImp)), new Money(0));
        const priorIva = before.reduce((acc, p) => acc.plus(cents(p.importe)), new Money(0));
        return splitLine(grosses[i], cents(line.baseImp), cents(line.importe), new Money(IVA_RATES[line.id] ?? 0), priorBase, priorIva);
      });
    let lines = evaluate(gross);
    if (!lines.every((l) => l.ok)) {
      // A veces ningún reparto entero deja coherente lo que queda: se corre un centavo (o dos) entre una alícuota y otro
      // componente de la nota (exento, no gravado u otra alícuota), sin tocar el total ni pasar de lo que queda.
      const sinks: Array<'opEx' | 'conc' | 'trib' | number> = ['opEx', 'conc', ...(tributos.length > 0 ? (['trib'] as const) : []), ...original.iva.map((_, j) => j)];
      search: for (let i = original.iva.length - 1; i >= 0; i--) {
        for (const shift of [-1, 1, -2, 2]) {
          for (const sink of sinks) {
            if (sink === i) continue;
            const grosses = [...gross];
            let opEx = impOpEx;
            let conc = impTotConc;
            let trib = tributos;
            grosses[i] = grosses[i].plus(shift);
            if (sink === 'trib') {
              const last = trib.length - 1;
              const moved = cents(trib[last].importe).minus(shift);
              const originalLast = cents(original.tributos[Math.min(last, original.tributos.length - 1)].importe);
              if (moved.isNegative() || moved.greaterThan(originalLast)) continue;
              trib = trib.map((t, k) => (k === last ? { ...t, importe: toAmountString(moved.div(100)) } : t));
            } else if (sink === 'opEx') opEx = opEx.minus(shift);
            else if (sink === 'conc') conc = conc.minus(shift);
            else grosses[sink] = grosses[sink].minus(shift);
            const inRange = (v: Money, max: Money) => !v.isNegative() && v.lessThanOrEqualTo(max);
            if (!grosses.every((g, k) => inRange(g, room[k]))) continue;
            if (!inRange(opEx, cents(original.impOpEx)) || !inRange(conc, cents(original.impTotConc))) continue;
            const attempt = evaluate(grosses);
            if (attempt.every((l) => l.ok)) {
              lines = attempt;
              impOpEx = opEx;
              impTotConc = conc;
              tributos = trib;
              impTrib = tributos.reduce((acc, t) => acc.plus(cents(t.importe)), new Money(0));
              break search;
            }
          }
        }
      }
    }
    lines.forEach(({ base, importe }, index) => {
      iva.push({ id: original.iva[index].id, baseImp: toAmountString(base.div(100)), importe: toAmountString(importe.div(100)) });
    });
    impNeto = iva.reduce((acc, l) => acc.plus(cents(l.baseImp)), new Money(0));
    impIva = iva.reduce((acc, l) => acc.plus(cents(l.importe)), new Money(0));
  }

  return {
    impTotal: toAmountString(total.div(100)),
    impNeto: toAmountString(impNeto.div(100)),
    impIVA: toAmountString(impIva.div(100)),
    impTotConc: toAmountString(impTotConc.div(100)),
    impOpEx: toAmountString(impOpEx.div(100)),
    impTrib: toAmountString(impTrib.div(100)),
    iva,
    tributos,
  };
}
