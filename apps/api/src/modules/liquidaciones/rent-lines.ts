import { createHash } from 'node:crypto';
import {
  LINE_SOURCE_CLASS,
  LineItemType,
  Money,
  RentLineOrigin,
  addMonthsClamped,
  calculateLineItemsTotal,
  periodKey,
  sumMoney,
} from '@realfy/shared';
import type { BuiltLine, LineSourceClass } from '@realfy/shared';

/**
 * El alquiler de un borrador frente a lo que corresponde por contrato.
 *
 * La regla es un invariante sobre el estado completo, no una marca en un renglón:
 * - Lo esperado (A): los renglones que dependen del alquiler que el generador armaría hoy para
 *   ese contrato y período (alquiler en uno o dos tramos, primer mes diferido, bonificaciones de
 *   las reglas).
 * - Lo que hay (B): los renglones del borrador que son alquiler o bonificación por su naturaleza:
 *   los que nacieron del alquiler o se cargaron a mano como alquiler o bonificación (aunque después
 *   se editen o se les cambie el tipo), todo renglón de tipo Alquiler y las bonificaciones que no
 *   aportan otros módulos. Ninguna edición saca un renglón de B: solo quitarlo.
 * - El borrador es conforme si A y B coinciden como multiconjunto de (tipo, mes, importe, moneda).
 *   La descripción no cuenta.
 */

/** `sourceType` de un renglón cargado a mano, o generado y editado a mano. */
export const MANUAL_SOURCE = 'Manual';

/** Código del 409 al aprobar o enviar un borrador cuyo alquiler no coincide con el contrato sin confirmarlo. */
export const RENT_LINES_NOT_CONFORMING = 'RENT_LINES_NOT_CONFORMING';

/** Código del 409 cuando la moneda del contrato ya no es la de la liquidación (se vuelve a generar). */
export const CONTRACT_CURRENCY_CHANGED = 'CONTRACT_CURRENCY_CHANGED';

/** Código del 409 cuando no se pudo calcular lo que corresponde por contrato: la liquidación no avanza. */
export const RENT_CHECK_FAILED = 'RENT_CHECK_FAILED';

/** Código del 409 al enviar una liquidación aprobada cuyos renglones ya no son los que se aprobaron. */
export const LINES_CHANGED_AFTER_APPROVAL = 'LINES_CHANGED_AFTER_APPROVAL';

/**
 * Qué es cada tipo de renglón frente al contrato. Exhaustiva: un tipo nuevo no compila sin
 * clasificarse (y `rent-lines.spec.ts` lo comprueba también en ejecución).
 * - `rent`: alquiler o diferencia de alquiler. Un `Ajuste` o `AjusteRetroactivo` cargado a mano es
 *   alquiler cobrado aparte; los que aportan otros módulos (correcciones de provisorios, diferencias
 *   de un ajuste tardío) no lo son.
 * - `discount`: bonificación del alquiler, salvo la que aporta otro módulo (un crédito por ajuste,
 *   la devolución de un cargo, la diferencia de una boleta).
 * - `charge`: cargo ajeno al alquiler; nunca entra en la comparación.
 */
export type LineTypeClass = 'rent' | 'discount' | 'charge';
export const LINE_TYPE_CLASS: Readonly<Record<LineItemType, LineTypeClass>> = {
  [LineItemType.Alquiler]: 'rent',
  [LineItemType.Ajuste]: 'rent',
  [LineItemType.AjusteRetroactivo]: 'rent',
  [LineItemType.Descuento]: 'discount',
  [LineItemType.Extra]: 'charge',
  [LineItemType.Multa]: 'charge',
  [LineItemType.Impuesto]: 'charge',
  [LineItemType.Servicio]: 'charge',
  [LineItemType.Cargo]: 'charge',
  [LineItemType.Honorario]: 'charge',
};

/**
 * De dónde sale un renglón, por su `sourceType` (sin valor: el alquiler generado o un renglón
 * cargado a mano antes de existir la marca `Manual`). Exhaustiva: `rent-lines.spec.ts` busca en el
 * código cada `sourceType` que se escribe y falla si alguno no está acá.
 * - `contract`: lo arma el generador a partir del contrato (primer mes diferido, bonificaciones).
 * - `manual`: cargado o editado a mano.
 * - `module`: lo aporta otro módulo (correcciones de ajustes, boletas, punitorios, cargos).
 */
export type SourceTypeClass = LineSourceClass;
export const SOURCE_TYPE_CLASS = LINE_SOURCE_CLASS;

const fromModule = (sourceType: string | null | undefined) => SOURCE_TYPE_CLASS[sourceType ?? ''] === 'module';

const ORIGINS = new Set<string>(Object.values(RentLineOrigin));

/** Naturaleza de lo cargado a mano como alquiler o como bonificación (en la misma columna `rentOrigin`). */
export const MANUAL_RENT = 'ManualRent';
export const MANUAL_DISCOUNT = 'ManualDiscount';
const MANUAL_NATURES = new Set([MANUAL_RENT, MANUAL_DISCOUNT]);

export interface LineLike {
  id?: string;
  type: string;
  description?: string;
  amount: unknown;
  currency: string;
  sourceType?: string | null;
  rentOrigin?: string | null;
}

/** Lo que hace falta de un renglón para saber su naturaleza. */
type NatureLike = Pick<LineLike, 'type' | 'sourceType' | 'rentOrigin'>;

/** De dónde viene un renglón de alquiler: calculado del contrato, editado, cargado a mano o de otro módulo. */
export type LineProvenance = 'generated' | 'edited' | 'manual' | 'other';

export interface RentEntry {
  lineItemId: string | null;
  type: string;
  /** Mes al que corresponde (`YYYY-MM`): el del período, o el de inicio para el primer mes diferido. */
  period: string;
  /** Importe con dos decimales. */
  amount: string;
  currency: string;
  description: string;
  rentOrigin: RentLineOrigin | null;
  provenance: LineProvenance;
}

/**
 * La naturaleza de un renglón que salió del alquiler. La guarda `rentOrigin`; los renglones
 * anteriores a esa columna se reconocen por cómo los dejaba el generador.
 */
export function rentOriginOf(line: NatureLike): RentLineOrigin | null {
  if (line.rentOrigin && ORIGINS.has(line.rentOrigin)) return line.rentOrigin as RentLineOrigin;
  if (line.sourceType === 'DeferredFirstMonth') return RentLineOrigin.DeferredFirstMonth;
  if (line.sourceType === 'ContractTermsVersion') return RentLineOrigin.ContractDiscount;
  if (line.sourceType == null && line.type === LineItemType.Alquiler) return RentLineOrigin.Rent;
  return null;
}

/** Un renglón que cuenta como alquiler o bonificación del contrato (participa de la comparación). */
export function isRentLine(line: NatureLike): boolean {
  if (rentOriginOf(line) || MANUAL_NATURES.has(line.rentOrigin ?? '')) return true;
  if (line.type === LineItemType.Alquiler) return true;
  const cls = LINE_TYPE_CLASS[line.type as LineItemType] ?? 'charge';
  return cls !== 'charge' && !fromModule(line.sourceType);
}

/**
 * La naturaleza que un renglón guarda al cargarse o editarse: la que ya tenía o, si hoy cuenta
 * como alquiler o bonificación, la de lo cargado a mano. Así una edición (otro tipo, otro importe)
 * nunca lo saca de la comparación.
 */
export function natureToKeep(line: NatureLike): string | null {
  const origin = rentOriginOf(line);
  if (origin) return origin;
  if (line.rentOrigin && MANUAL_NATURES.has(line.rentOrigin)) return line.rentOrigin;
  if (!isRentLine(line)) return null;
  return LINE_TYPE_CLASS[line.type as LineItemType] === 'discount' ? MANUAL_DISCOUNT : MANUAL_RENT;
}

/** Renglón que armó el generador y nadie tocó: es el que reemplaza el recálculo tras un ajuste. */
export function isGeneratedRentLine(line: NatureLike): boolean {
  return rentOriginOf(line) !== null && line.sourceType !== MANUAL_SOURCE;
}

export function provenanceOf(line: NatureLike): LineProvenance {
  if (rentOriginOf(line)) return line.sourceType === MANUAL_SOURCE ? 'edited' : 'generated';
  return fromModule(line.sourceType) ? 'other' : 'manual';
}

const amountOf = (value: unknown) => new Money(String(value)).toFixed(2);

function periodFor(origin: RentLineOrigin | null, period: Date): string {
  return periodKey(origin === RentLineOrigin.DeferredFirstMonth ? addMonthsClamped(period, -1) : period);
}

/** Un renglón del borrador como entrada de la comparación. */
export function entryOf(line: LineLike, period: Date): RentEntry {
  const origin = rentOriginOf(line);
  return {
    lineItemId: line.id ?? null,
    type: line.type,
    period: periodFor(origin, period),
    amount: amountOf(line.amount),
    currency: line.currency,
    description: line.description ?? '',
    rentOrigin: origin,
    provenance: provenanceOf(line),
  };
}

/** Lo que corresponde por contrato (A), a partir de los renglones que arma el generador. */
export function expectedEntries(built: Pick<BuiltLine, 'type' | 'description' | 'amount' | 'rentOrigin'>[], period: Date, currency: string): RentEntry[] {
  return built
    .filter((l) => l.rentOrigin !== null)
    .map((l) => ({
      lineItemId: null,
      type: l.type,
      period: periodFor(l.rentOrigin, period),
      amount: amountOf(l.amount),
      currency,
      description: l.description,
      rentOrigin: l.rentOrigin,
      provenance: 'generated' as const,
    }));
}

/** Lo que hay en el borrador (B). */
export function actualEntries(lines: LineLike[], period: Date): RentEntry[] {
  return lines.filter(isRentLine).map((l) => entryOf(l, period));
}

/** Lo que se compara de cada renglón: la descripción, el orden y el id no cuentan. */
export function entryKey(e: Pick<RentEntry, 'type' | 'period' | 'amount' | 'currency'>): string {
  return [e.type, e.period, e.amount, e.currency].join('|');
}

export interface RentComparison {
  conforming: boolean;
  /** En el borrador y no en lo que corresponde (en el orden del borrador). */
  surplus: RentEntry[];
  /** En lo que corresponde y no en el borrador (en el orden del contrato). */
  missing: RentEntry[];
}

/** Compara A y B como multiconjuntos. */
export function compareRentLines(expected: RentEntry[], actual: RentEntry[]): RentComparison {
  const pending = new Map<string, number>();
  for (const e of expected) pending.set(entryKey(e), (pending.get(entryKey(e)) ?? 0) + 1);
  const surplus: RentEntry[] = [];
  for (const a of actual) {
    const left = pending.get(entryKey(a)) ?? 0;
    if (left > 0) pending.set(entryKey(a), left - 1);
    else surplus.push(a);
  }
  const missing: RentEntry[] = [];
  for (const e of expected) {
    const left = pending.get(entryKey(e)) ?? 0;
    if (left > 0) {
      missing.push(e);
      pending.set(entryKey(e), left - 1);
    }
  }
  return { conforming: surplus.length === 0 && missing.length === 0, surplus, missing };
}

const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
/** Orden por código de carácter, independiente del idioma: la huella es la misma en cualquier servidor. */
function byCodeUnit(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
const sortedKeys = (entries: RentEntry[]) => entries.map(entryKey).sort(byCodeUnit);

/** Huella de A y B: determinista, sin la descripción ni el orden. La confirmación queda atada a ella. */
export function rentFingerprint(expected: RentEntry[], actual: RentEntry[]): string {
  return sha256({ v: 1, expected: sortedKeys(expected), actual: sortedKeys(actual) });
}

/** Huella de lo que corresponde por contrato, sola: el recálculo no rehace nada si no cambió. */
export function expectedHash(entries: RentEntry[]): string {
  return sha256({ v: 1, expected: sortedKeys(entries) });
}

/** Huella de todos los renglones (con su id): lo aprobado es lo que se envía. */
export function linesHash(lines: LineLike[]): string {
  return sha256({
    v: 1,
    lines: lines.map((l) => [l.id ?? '', l.type, amountOf(l.amount), l.currency].join('|')).sort(byCodeUnit),
  });
}

/** Total de un conjunto de renglones (los de tipo Descuento restan). */
export function totalOf(lines: { type: string; amount: unknown }[]): string {
  return calculateLineItemsTotal(lines.map((l) => ({ type: l.type as LineItemType, amount: String(l.amount) }))).total.toFixed(2);
}

export interface RentState {
  expected: RentEntry[];
  actual: RentEntry[];
  comparison: RentComparison;
  fingerprint: string;
  currentTotal: string;
  /** El total si se restablece lo calculado: los demás renglones más lo que corresponde. */
  restoredTotal: string;
  /** El contrato liquida el período; si no, lo que corresponde es no cobrar alquiler. */
  contractBillsPeriod: boolean;
  /** La moneda del contrato ya no es la de la liquidación: no se compara, se vuelve a generar. */
  currencyMismatch: boolean;
  /**
   * La liquidación salió con un ajuste provisorio y el mes está en el tramo de su definitivo: lo que
   * corresponde hoy es el definitivo. Restablecer cobra el definitivo ahora y no queda diferencia;
   * confirmar deja el importe como decisión del mes, salvo que se pida cobrar la diferencia.
   */
  provisionalCorrection: boolean;
  /** Con un provisorio corregido: lo que correspondía con el provisorio (neto), base de esa diferencia. */
  provisionalNet: string | null;
}

/** El estado de un borrador frente a lo que corresponde por contrato. */
export function rentStateOf(input: {
  period: Date;
  lines: LineLike[];
  expected: RentEntry[];
  contractBillsPeriod: boolean;
  currencyMismatch?: boolean;
  provisionalCorrection?: boolean;
  provisionalNet?: string | null;
}): RentState {
  const actual = actualEntries(input.lines, input.period);
  const others = input.lines.filter((l) => !isRentLine(l));
  return {
    expected: input.expected,
    actual,
    comparison: compareRentLines(input.expected, actual),
    fingerprint: rentFingerprint(input.expected, actual),
    currentTotal: totalOf(input.lines),
    restoredTotal: totalOf([...others, ...input.expected]),
    contractBillsPeriod: input.contractBillsPeriod,
    currencyMismatch: input.currencyMismatch ?? false,
    provisionalCorrection: input.provisionalCorrection ?? false,
    provisionalNet: input.provisionalNet ?? null,
  };
}

export interface RentConfirmationRow {
  rentConfirmationHash?: string | null;
  rentConfirmationReason?: string | null;
  rentConfirmedById?: string | null;
  rentConfirmedAt?: Date | null;
  rentConfirmationCollectsDifference?: boolean | null;
}

/** Alquiler menos bonificaciones de un lado de la comparación (lo que corresponde o lo que hay). */
export function netOf(entries: { type: string; amount: string }[]): Money {
  const sum = (cls: string) => sumMoney(entries.filter((e) => LINE_TYPE_CLASS[e.type as LineItemType] === cls).map((e) => e.amount));
  return sum('rent').minus(sum('discount'));
}

/** Una confirmación vale solo para el estado exacto que se confirmó. */
export function hasValidConfirmation(row: RentConfirmationRow, state: RentState): boolean {
  return !!row.rentConfirmationHash && row.rentConfirmationHash === state.fingerprint;
}

/** Se puede aprobar o enviar: el alquiler coincide con el contrato, o alguien confirmó estos importes. */
export function isApprovable(row: RentConfirmationRow, state: RentState): boolean {
  if (state.currencyMismatch) return false;
  return state.comparison.conforming || hasValidConfirmation(row, state);
}

/**
 * Lo que la API expone de un borrador (`rentCheck`): si coincide con el contrato, la diferencia
 * renglón por renglón, los totales y la confirmación, si la hay (con `valid` si sigue vigente).
 */
export function rentCheckView(
  row: RentConfirmationRow,
  state: RentState,
  users: { id: string; firstName: string; lastName: string }[] = [],
) {
  const valid = hasValidConfirmation(row, state);
  const user = users.find((u) => u.id === row.rentConfirmedById);
  return {
    conforming: state.comparison.conforming && !state.currencyMismatch,
    approvable: isApprovable(row, state),
    checkFailed: false,
    fingerprint: state.fingerprint,
    contractBillsPeriod: state.contractBillsPeriod,
    currencyMismatch: state.currencyMismatch,
    provisionalCorrection: state.provisionalCorrection,
    /** Con un provisorio corregido: el definitivo menos el provisorio (neto), lo que cobra la casilla. */
    provisionalDifference:
      state.provisionalCorrection && state.provisionalNet !== null ? netOf(state.expected).minus(state.provisionalNet).toFixed(2) : null,
    expected: state.expected,
    actual: state.actual,
    surplus: state.comparison.surplus,
    missing: state.comparison.missing,
    currentTotal: state.currentTotal,
    restoredTotal: state.restoredTotal,
    confirmation: row.rentConfirmationHash
      ? {
          valid,
          reason: row.rentConfirmationReason ?? null,
          confirmedAt: row.rentConfirmedAt ?? null,
          collectsDifference: !!row.rentConfirmationCollectsDifference,
          confirmedBy: row.rentConfirmedById
            ? { id: row.rentConfirmedById, name: user ? `${user.firstName} ${user.lastName}`.trim() : null }
            : null,
        }
      : null,
  };
}

/** La vista de una liquidación cuyo alquiler no se pudo comparar con el contrato: no se aprueba. */
export function failedRentCheckView(): ReturnType<typeof rentCheckView> {
  return {
    conforming: false,
    approvable: false,
    checkFailed: true,
    fingerprint: '',
    contractBillsPeriod: false,
    currencyMismatch: false,
    provisionalCorrection: false,
    provisionalDifference: null,
    expected: [],
    actual: [],
    surplus: [],
    missing: [],
    currentTotal: '0.00',
    restoredTotal: '0.00',
    confirmation: null,
  };
}
