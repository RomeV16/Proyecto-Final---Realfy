import { Money } from '@realfy/shared';

/**
 * La diferencia de alquiler que falta cobrar (o acreditar) por cada mes cubierto por la corrección
 * de un ajuste provisorio. Se lleva mes por mes, no con una marca por liquidación ni con un único
 * sello de «ya cobrada»:
 *
 *   pendiente = lo que corresponde por el definitivo − lo emitido como alquiler de ese mes
 *               − lo ya cobrado como diferencia de ese mes en liquidaciones posteriores
 *
 * - Lo emitido es la suma de los renglones de alquiler de la liquidación emitida y vigente del mes
 *   (Aprobada, Enviada, Vencida o Pagada): con el provisorio, con el definitivo (restablecida o
 *   editada a mano), o con el importe que alguien confirmó.
 * - Lo ya cobrado son los renglones de diferencia de ese mes en liquidaciones no anuladas (en
 *   cualquier estado) y los cargos pendientes de ese mes; anular la liquidación que los traía, o
 *   quitar el renglón, los libera.
 * - Un mes sin liquidación emitida no genera ni consume diferencia: queda pendiente hasta que se
 *   emita o hasta que alguien la dé por saldada.
 * - Un mes dado por saldado no lleva diferencia.
 */

export interface MonthDifferenceInput {
  /** `YYYY-MM`. */
  period: string;
  /** Alquiler que corresponde por el definitivo. */
  expected: string;
  /** Alquiler de la liquidación emitida y vigente del mes; null si no hay. */
  emitted: string | null;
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
}

/** La situación de cada mes y lo que falta cobrar o acreditar por él. */
export function rentDifferences(months: MonthDifferenceInput[]): MonthDifference[] {
  return months.map((m) => {
    if (m.settled) return { period: m.period, status: 'settled', amount: '0.00' };
    if (m.emitted === null) return { period: m.period, status: 'waiting', amount: '0.00' };
    const amount = new Money(m.expected).minus(m.emitted).minus(m.charged);
    return { period: m.period, status: amount.isZero() ? 'balanced' : 'pending', amount: amount.toFixed(2) };
  });
}
