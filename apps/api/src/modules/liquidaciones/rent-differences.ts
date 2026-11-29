import { Money } from '@realfy/shared';

/**
 * La diferencia de alquiler que falta cobrar (o acreditar) por cada mes cubierto por la corrección
 * de un ajuste provisorio. Se lleva mes por mes, no con una marca por liquidación ni con un único
 * sello de «ya cobrada»:
 *
 *   pendiente = lo que corresponde por el definitivo − lo emitido por ese mes
 *               − lo ya cobrado como diferencia de ese mes en liquidaciones posteriores
 *
 * - Lo que corresponde y lo emitido se miden netos: el alquiler menos las bonificaciones que
 *   dependen de él (las de las reglas del contrato, o las cargadas a mano como bonificación). Una
 *   bonificación porcentual baja junto con el alquiler, y el cargo de un ajuste tardío ya es neto
 *   de ella: medir solo el alquiler cobraría además la parte bonificada de la diferencia.
 * - Lo emitido es lo de la liquidación emitida y vigente del mes (Aprobada, Enviada, Vencida o
 *   Pagada): con el provisorio, con el definitivo (restablecida o editada a mano), o con el
 *   importe que alguien confirmó. No depende de los cobros: anular uno no la cambia.
 * - Lo ya cobrado son los renglones de diferencia de ese mes en liquidaciones no anuladas (en
 *   cualquier estado) y los cargos pendientes de ese mes; anular la liquidación que los traía, o
 *   quitar el renglón, los libera.
 * - Un mes sin liquidación emitida no genera ni consume diferencia: queda pendiente hasta que se
 *   emita o hasta que alguien la dé por saldada.
 * - Un mes dado por saldado no lleva diferencia.
 */

/** Alquiler y bonificaciones de un mes, como texto decimal. */
export interface RentAmounts {
  rent: string;
  discounts: string;
}

export interface MonthDifferenceInput {
  /** `YYYY-MM`. */
  period: string;
  /** Lo que corresponde por el definitivo. */
  expected: RentAmounts;
  /** Lo de la liquidación emitida y vigente del mes; null si no hay. */
  emitted: RentAmounts | null;
  /** Diferencia de ese mes ya cobrada (con signo: un crédito resta). */
  charged: string;
  /** Alguien dio por saldada la diferencia de ese mes. */
  settled: boolean;
}

export type MonthDifferenceStatus = 'pending' | 'balanced' | 'waiting' | 'settled';

export interface MonthDifference {
  period: string;
  status: MonthDifferenceStatus;
  /** Lo que falta cobrar (positivo) o acreditar (negativo), con dos decimales; 0 si no corresponde. */
  amount: string;
  /** Lo que corresponde, neto de bonificaciones. */
  expected: string;
  /** Lo emitido, neto de bonificaciones; null si no hay liquidación emitida. */
  emitted: string | null;
}

const net = (a: RentAmounts) => new Money(a.rent).minus(a.discounts);

/** La situación de cada mes y lo que falta cobrar o acreditar por él. */
export function rentDifferences(months: MonthDifferenceInput[]): MonthDifference[] {
  return months.map((m) => {
    const expected = net(m.expected);
    const emitted = m.emitted ? net(m.emitted) : null;
    const base = { period: m.period, expected: expected.toFixed(2), emitted: emitted ? emitted.toFixed(2) : null };
    if (m.settled) return { ...base, status: 'settled', amount: '0.00' };
    if (!emitted) return { ...base, status: 'waiting', amount: '0.00' };
    const amount = expected.minus(emitted).minus(m.charged);
    return { ...base, status: amount.isZero() ? 'balanced' : 'pending', amount: amount.toFixed(2) };
  });
}
