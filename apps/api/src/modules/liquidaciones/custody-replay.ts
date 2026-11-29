import Decimal from 'decimal.js';

/** Origen de los contramovimientos de una anulación. */
export const PAYMENT_VOID_SOURCE = 'PaymentVoid';

/** Un movimiento de una cuenta de custodia, tal como está guardado. */
export interface CustodyRow {
  id: string;
  createdAt: Date;
  direction: 'In' | 'Out' | string;
  amount: Decimal.Value;
  sourceType: string;
  sourceId: string | null;
}

export interface CustodyHistory {
  /** Todos los movimientos de la cuenta, en cualquier orden. */
  rows: CustodyRow[];
  /** Cobro dueño de un movimiento: el del cobro o el de la compensación; `null` si no es de un cobro. */
  paymentOf: (row: CustodyRow) => string | null;
  /** Cobros ya anulados y el momento de su anulación (sus contramovimientos). */
  voided: { paymentId: string; at: Date }[];
}

export interface CustodyVoidPlan {
  /**
   * Por cada entrada del cobro que se anula: lo que sigue en la custodia (sale con el
   * contramovimiento) y lo que ya salió de ella (lo cubre la inmobiliaria y el locador lo debe).
   */
  inflows: Map<string, { held: Decimal; delivered: Decimal }>;
  /**
   * Por cada salida de una compensación del cobro que se anula: lo que vuelve a la custodia (la
   * parte que había tomado de lotes vigentes) y lo que vuelve a la cuenta de la inmobiliaria (la
   * parte que había tomado de lotes ya anulados, que la inmobiliaria cubrió al anularlos).
   */
  outflows: Map<string, { toCustody: Decimal; toCover: Decimal; coverByPayment: Map<string, Decimal> }>;
  /** Lo realmente retenido en la custodia después de la anulación. */
  retainedAfter: Decimal;
}

interface Lot {
  rowId: string;
  paymentId: string | null;
  remaining: Decimal;
  voided: boolean;
}

const ZERO = new Decimal(0);
const byTime = (a: { createdAt: Date; id: string }, b: { createdAt: Date; id: string }) =>
  a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Plan de la anulación de un cobro en UNA cuenta de custodia (N1, R1). La custodia es una por
 * locador y moneda, así que se reconstruye por orden de llegada qué parte de cada cobro sigue en
 * ella: cada entrada es un lote; cada salida (entrega, compensación desde la custodia) consume los
 * lotes vigentes del más viejo al más nuevo; al anular un cobro, su lote deja de estar vigente (lo
 * que ya había salido lo cubrió la inmobiliaria) y lo que sus compensaciones habían sacado vuelve a
 * los lotes de los que salió, si siguen vigentes, o a la inmobiliaria, si ya se anularon. Los
 * contramovimientos de las anulaciones no se repasan: son la consecuencia de esas reglas.
 *
 * Es una función pura sobre los movimientos guardados: el servicio de anulación la usa para saber
 * cuánto sale de la custodia, cuánto cubre o recupera la inmobiliaria y cuánto ya se entregó.
 */
export function planCustodyVoid(history: CustodyHistory, paymentId: string): CustodyVoidPlan {
  const lots: Lot[] = [];
  const allocations = new Map<string, { lot: Lot; cut: Decimal }[]>();
  const rows = history.rows.filter((r) => r.sourceType !== PAYMENT_VOID_SOURCE).sort(byTime);
  const voids = [...history.voided].filter((v) => v.paymentId !== paymentId).sort((a, b) => a.at.getTime() - b.at.getTime());

  // Las salidas de las compensaciones del cobro vuelven a sus lotes vigentes; después sus lotes dejan de estar vigentes.
  const undo = (voidedPayment: string) => {
    const back = new Map<string, { toCustody: Decimal; toCover: Decimal; coverByPayment: Map<string, Decimal> }>();
    for (const row of rows) {
      if (row.direction === 'In' || history.paymentOf(row) !== voidedPayment) continue;
      let toCustody = ZERO;
      let toCover = ZERO;
      const coverByPayment = new Map<string, Decimal>();
      for (const { lot, cut } of allocations.get(row.id) ?? []) {
        if (lot.voided) {
          toCover = toCover.plus(cut);
          const key = lot.paymentId ?? '';
          coverByPayment.set(key, (coverByPayment.get(key) ?? ZERO).plus(cut));
        } else {
          lot.remaining = lot.remaining.plus(cut);
          toCustody = toCustody.plus(cut);
        }
      }
      allocations.set(row.id, []);
      back.set(row.id, { toCustody, toCover, coverByPayment });
    }
    return back;
  };
  const retire = (voidedPayment: string) => {
    for (const lot of lots) {
      if (lot.paymentId === voidedPayment && !lot.voided) {
        lot.voided = true;
        lot.remaining = ZERO;
      }
    }
  };

  let next = 0;
  const applyVoidsUntil = (at: Date | null) => {
    while (next < voids.length && (at === null || voids[next].at.getTime() <= at.getTime())) {
      undo(voids[next].paymentId);
      retire(voids[next].paymentId);
      next += 1;
    }
  };

  for (const row of rows) {
    applyVoidsUntil(new Date(row.createdAt.getTime() - 1));
    const amount = new Decimal(row.amount);
    if (row.direction === 'In') {
      lots.push({ rowId: row.id, paymentId: history.paymentOf(row), remaining: amount, voided: false });
      continue;
    }
    let left = amount;
    const taken: { lot: Lot; cut: Decimal }[] = [];
    for (const lot of lots) {
      if (!left.gt(0)) break;
      if (lot.voided || !lot.remaining.gt(0)) continue;
      const cut = Decimal.min(lot.remaining, left);
      lot.remaining = lot.remaining.minus(cut);
      left = left.minus(cut);
      taken.push({ lot, cut });
    }
    allocations.set(row.id, taken);
  }
  applyVoidsUntil(null);

  // La anulación que se planea: primero vuelven las salidas de sus compensaciones, después su lote.
  const outflows = undo(paymentId);
  const inflows = new Map<string, { held: Decimal; delivered: Decimal }>();
  for (const lot of lots) {
    if (lot.paymentId !== paymentId || lot.voided) continue;
    const row = rows.find((r) => r.id === lot.rowId)!;
    const amount = new Decimal(row.amount);
    inflows.set(lot.rowId, { held: lot.remaining, delivered: amount.minus(lot.remaining) });
  }
  retire(paymentId);
  const retainedAfter = lots.filter((l) => !l.voided).reduce((acc, l) => acc.plus(l.remaining), ZERO);
  return { inflows, outflows, retainedAfter };
}
