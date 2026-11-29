import { Money, round2 } from '@realfy/shared';

/**
 * La diferencia de alquiler que falta cobrar (o acreditar) por cada mes cubierto por la corrección
 * de un ajuste provisorio. Se lleva mes por mes, no con una marca por liquidación ni con un único
 * sello de «ya cobrada»:
 *
 *   pendiente = lo que corresponde hoy por el definitivo − lo que correspondía al aprobar el mes
 *               − lo ya cobrado como diferencia de ese mes
 *
 * - Cada definitivo cubre solo los meses entre la fecha de su ajuste y el siguiente cambio de
 *   alquiler (otro ajuste aplicado o un convenio que fija el alquiler); fuera de ellos la cuenta no
 *   opina. Eso lo decide quien arma los meses, no esta función.
 * - Lo que corresponde se mide neto de las bonificaciones que dependen del alquiler, en la misma
 *   unidad que el cargo de un ajuste tardío: una bonificación porcentual baja junto con el alquiler.
 * - La base es lo que correspondía por contrato (neto) cuando se aprobó la liquidación del mes, no lo
 *   emitido: una bonificación o una rebaja que Admin o Gerente confirmó es una decisión sobre ese
 *   mes y no vuelve como cargo. Solo si al confirmar un provisorio ya corregido se pidió cobrar la
 *   diferencia con el definitivo, la base es el importe confirmado. No depende de los cobros.
 * - Lo ya cobrado son los renglones de diferencia de ese mes en liquidaciones no anuladas (en
 *   cualquier estado) y los cargos de ese mes pendientes o cobrados por adelantado; anular la
 *   liquidación que los traía, o quitar el renglón, los libera.
 * - Un mes sin liquidación emitida no genera ni consume diferencia: espera hasta que se emita o
 *   hasta que alguien la dé por saldada. Si su liquidación se anuló, se informa aparte.
 * - Un mes dado por saldado (a mano, o con un cargo de diferencia anulado) no lleva diferencia.
 */

/** Alquiler y bonificaciones de un mes, como texto decimal. */
export interface RentAmounts {
  rent: string;
  discounts: string;
}

export interface MonthDifferenceInput {
  /** `YYYY-MM`. */
  period: string;
  /** Lo que corresponde hoy por el definitivo. */
  expected: RentAmounts;
  /** Lo que correspondía (neto) al aprobar la liquidación vigente del mes; null si no hay emitida. */
  base: string | null;
  /** Diferencia de ese mes ya cobrada (con signo: un crédito resta). */
  charged: string;
  /** Alguien la dio por saldada. */
  settled: boolean;
  /** La liquidación del mes se anuló (y no hay otra emitida). */
  annulled?: boolean;
}

export type MonthDifferenceStatus = 'pending' | 'balanced' | 'waiting' | 'settled' | 'annulled';

export interface MonthDifference {
  period: string;
  status: MonthDifferenceStatus;
  /** Lo que falta cobrar (positivo) o acreditar (negativo), con dos decimales; 0 si no corresponde. */
  amount: string;
  /** Lo que corresponde hoy, neto de bonificaciones. */
  expected: string;
  /** La base con que se aprobó el mes; null si no hay liquidación emitida. */
  base: string | null;
}

/** Alquiler menos bonificaciones. */
export const netRent = (a: RentAmounts) => new Money(a.rent).minus(a.discounts);

/** La situación de cada mes y lo que falta cobrar o acreditar por él. */
export function rentDifferences(months: MonthDifferenceInput[]): MonthDifference[] {
  return months.map((m) => {
    const expected = netRent(m.expected);
    const base = m.base === null ? null : new Money(m.base);
    const view = { period: m.period, expected: expected.toFixed(2), base: base ? base.toFixed(2) : null };
    if (m.settled) return { ...view, status: 'settled', amount: '0.00' };
    if (!base) return { ...view, status: m.annulled ? 'annulled' : 'waiting', amount: '0.00' };
    // A centavos: una diferencia menor a medio centavo no es una diferencia.
    const amount = round2(expected.minus(base).minus(m.charged));
    return { ...view, status: amount.isZero() ? 'balanced' : 'pending', amount: amount.toFixed(2) };
  });
}
