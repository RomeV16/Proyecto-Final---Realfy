import { ConflictException, UnprocessableEntityException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { IVA_RATES } from '@realfy/shared';

/** Una alícuota de un comprobante: base e IVA, como se informan a ARCA. */
export interface IvaLine {
  Id: number;
  BaseImp: number | string;
  Importe: number | string;
}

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

/** Los componentes que el tope controla uno por uno (los de `CreditedAmount`, con el nombre de ARCA). */
export type CreditComponent = 'neto' | 'ivaTotal' | 'conc' | 'opEx' | 'trib';

/**
 * Lo que queda por acreditar de un comprobante: el total y cada alícuota (`remainingToCredit`, la misma cuenta que el tope) y
 * cada componente que el original informa. La usan el tope de las notas de crédito, «Anular» (la nota por lo pendiente) y la
 * decisión de si un comprobante sigue vigente: ninguno suma por su cuenta.
 */
export function outstandingCredit(
  original: CreditedAmount,
  credited: CreditedAmount[],
): { total: Decimal; iva: Map<number, { base: Decimal; iva: Decimal }>; components: Partial<Record<CreditComponent, Decimal>> } {
  const { total, iva } = remainingToCredit(original, credited);
  const components: Partial<Record<CreditComponent, Decimal>> = {};
  for (const [key] of COMPONENTS) {
    const base = original[key];
    if (base === undefined || base === null) continue;
    components[key] = credited.reduce((acc, c) => acc.minus(c[key] ?? 0), new Decimal(base));
  }
  return { total, iva, components };
}

/**
 * ¿El comprobante sigue vigente? Mientras quede algo por acreditar. El tope no deja acreditar un componente por encima del
 * original y cada nota suma en sus componentes su total, así que «el total ya se acreditó» es lo mismo que «cada componente
 * quedó en el original»; con el total acreditado no se puede emitir ninguna nota más, así que tampoco queda nada que pedir.
 */
export function isFullyCredited(original: CreditedAmount, credited: CreditedAmount[]): boolean {
  return !outstandingCredit(original, credited).total.greaterThan(0);
}

/** Lo que un comprobante guardado (original o nota) informa, en el formato del tope. */
export function creditedOfVoucher(row: {
  impTotal: unknown;
  impNeto?: unknown;
  impIva?: unknown;
  impTotConc?: unknown;
  impOpEx?: unknown;
  impTrib?: unknown;
  ivaArray?: unknown;
  tributos?: unknown;
}): CreditedAmount {
  const text = (value: unknown) => (value === undefined || value === null ? undefined : String(value));
  return {
    total: String(row.impTotal),
    iva: Array.isArray(row.ivaArray) ? (row.ivaArray as IvaLine[]) : null,
    neto: text(row.impNeto),
    ivaTotal: text(row.impIva),
    conc: text(row.impTotConc),
    opEx: text(row.impOpEx),
    trib: text(row.impTrib),
    tributos: tributosOf(row.tributos),
  };
}

/** Lo que acredita una nota todavía sin guardar (en curso), a partir de su pedido. */
export function creditedOfRequest(
  total: string,
  dto: { impNeto?: string; impIVA?: string; impTotConc?: string; impOpEx?: string; impTrib?: string; tributos?: unknown },
  iva: IvaLine[] | null,
): CreditedAmount {
  return {
    total,
    iva,
    neto: dto.impNeto,
    ivaTotal: dto.impIVA,
    conc: dto.impTotConc,
    opEx: dto.impOpEx,
    trib: dto.impTrib,
    tributos: tributosOf(dto.tributos),
  };
}

/** Un tributo tal como se guarda en el comprobante (y se informa a ARCA). */
export interface TributoLine {
  id: number;
  desc?: string;
  baseImp: string | number;
  alic: string | number;
  importe: string | number;
}

/** La nota de crédito por todo lo pendiente de un comprobante («Anular»), componente por componente. */
export interface PendingCreditNote {
  total: string;
  impNeto: string;
  impIVA: string;
  impTotConc: string;
  impOpEx: string;
  impTrib: string;
  iva: Array<{ id: number; baseImp: string; importe: string }>;
  tributos: TributoLine[];
}

/**
 * Lo pendiente de un comprobante armado como nota de crédito, con la misma cuenta que el tope (`outstandingCredit`): el total,
 * cada componente y cada alícuota. `null` si ya no queda nada por acreditar. `credited` son las notas emitidas y en curso, con
 * su detalle de tributos.
 */
export function pendingCreditNote(
  original: Parameters<typeof creditedOfVoucher>[0],
  credited: Array<{ amount: CreditedAmount; tributos?: unknown }>,
): PendingCreditNote | null {
  const remaining = outstandingCredit(creditedOfVoucher(original), credited.map((c) => c.amount));
  if (!remaining.total.greaterThan(0)) return null;
  const fixed = (value: Decimal) => value.toDecimalPlaces(2).toFixed(2);
  const left = (component: CreditComponent) => remaining.components[component] ?? new Decimal(0);
  const iva = [...remaining.iva.entries()]
    .filter(([, v]) => v.base.greaterThan(0) || v.iva.greaterThan(0))
    .map(([ivaId, v]) => ({ id: ivaId, baseImp: fixed(v.base), importe: fixed(v.iva) }));
  const impTrib = left('trib');
  const tributos = pendingTributos(original.tributos, credited.map((c) => c.tributos));
  return {
    total: fixed(remaining.total),
    impNeto: fixed(left('neto')),
    impIVA: fixed(left('ivaTotal')),
    impTotConc: fixed(left('conc')),
    impOpEx: fixed(left('opEx')),
    impTrib: fixed(impTrib),
    iva,
    tributos,
  };
}

/**
 * Lo pendiente de cada tributo del original, cada código con lo suyo (importe y base), menos lo que acreditaron las notas en
 * ese mismo código. Ninguno se junta en otro: el tope controla cada tributo por separado. La suma de los importes es lo
 * pendiente de `impTrib`.
 */
function pendingTributos(originalList: unknown, creditedLists: unknown[]): TributoLine[] {
  const lines = (list: unknown) => (Array.isArray(list) ? (list as TributoLine[]) : []);
  const left = new Map<number, { src: TributoLine; base: Decimal; importe: Decimal }>();
  for (const t of lines(originalList)) {
    const id = Number(t.id);
    const current = left.get(id) ?? { src: t, base: new Decimal(0), importe: new Decimal(0) };
    left.set(id, { src: current.src, base: current.base.plus(t.baseImp ?? 0), importe: current.importe.plus(t.importe ?? 0) });
  }
  for (const list of creditedLists) {
    for (const t of lines(list)) {
      const current = left.get(Number(t.id));
      if (!current) continue;
      current.base = current.base.minus(t.baseImp ?? 0);
      current.importe = current.importe.minus(t.importe ?? 0);
    }
  }
  const zero = new Decimal(0);
  return [...left.values()]
    .filter((t) => t.importe.greaterThan(0))
    .map((t) => ({ ...t.src, baseImp: Decimal.max(zero, t.base).toFixed(2), importe: t.importe.toFixed(2) }));
}

function tributosOf(list: unknown): TributoAmount[] {
  return Array.isArray(list) ? (list as Array<{ id: number; importe: string | number }>).map((t) => ({ id: Number(t.id), importe: t.importe })) : [];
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
  const left = outstandingCredit(original, credited).components;
  for (const [key, name] of COMPONENTS) {
    const base = original[key];
    const remaining = left[key];
    if (base === undefined || base === null || !remaining) continue;
    if (new Decimal(note[key] ?? 0).greaterThan(remaining)) {
      exceeds(name, new Decimal(base).minus(remaining).plus(note[key] ?? 0), new Decimal(base), remainingTotal);
    }
  }
  const ids = new Set<number>([...(original.tributos ?? []).map((t) => Number(t.id)), ...(note.tributos ?? []).map((t) => Number(t.id))]);
  for (const id of ids) {
    const sum = (list: TributoAmount[] | null | undefined) => (list ?? []).filter((t) => Number(t.id) === id).reduce((acc, t) => acc.plus(t.importe), zero);
    const base = sum(original.tributos);
    const total = credited.reduce((acc, c) => acc.plus(sum(c.tributos)), zero).plus(sum(note.tributos));
    if (original.tributos !== undefined && original.tributos !== null && total.greaterThan(base)) exceeds(`tributo ${id}`, total, base, remainingTotal);
  }
}
