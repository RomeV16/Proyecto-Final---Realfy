import { CashDirection, type NumberLocale } from '@realfy/shared';
import { MONEY, readAmountResult, withCurrency } from '@/lib/amount-input';
import type { CashMovementRow } from '@/lib/cash';

/** Centavos de un importe de la API: los saldos se arrastran en enteros. */
export function toCents(amount: string | number | null | undefined): number {
  const text = String(amount ?? 0).trim();
  // Un importe de 2 decimales (lo normal) se pasa a centavos por sus cifras, sin multiplicar en coma flotante.
  const exact = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (exact) {
    const cents = Number(exact[2]) * 100 + Number((exact[3] ?? '').padEnd(2, '0'));
    return exact[1] ? -cents : cents;
  }
  const value = Number(text);
  return Number.isFinite(value) ? Math.round(value * 100) : 0;
}

export const fromCents = (cents: number): string => (cents / 100).toFixed(2);

/** Centavos con signo de un movimiento: la salida resta. */
export function signedCents(row: Pick<CashMovementRow, 'direction' | 'amount'>): number {
  const cents = toCents(row.amount);
  return row.direction === CashDirection.Out ? -cents : cents;
}

export interface LedgerBalances {
  /** Saldo de la cuenta después de cada movimiento, en el orden de las filas. */
  after: string[];
  /** Saldo antes del movimiento más viejo de la lista. */
  opening: string;
}

/**
 * Saldo fila por fila de un libro ordenado del movimiento más nuevo al más viejo: `closing` es el saldo después
 * del primero de la lista y cada fila descuenta la anterior.
 */
export function runningBalances(rows: readonly Pick<CashMovementRow, 'direction' | 'amount'>[], closing: number): LedgerBalances {
  const after: string[] = [];
  let balance = closing;
  for (const row of rows) {
    after.push(fromCents(balance));
    balance -= signedCents(row);
  }
  return { after, opening: fromCents(balance) };
}

export interface LedgerTotals {
  currency: string;
  in: string;
  out: string;
}

/** Ingresos y egresos de las filas, por moneda. */
export function ledgerTotals(rows: readonly Pick<CashMovementRow, 'direction' | 'amount' | 'currency'>[]): LedgerTotals[] {
  const byCurrency = new Map<string, { in: number; out: number }>();
  for (const row of rows) {
    const entry = byCurrency.get(row.currency) ?? { in: 0, out: 0 };
    if (row.direction === CashDirection.Out) entry.out += toCents(row.amount);
    else entry.in += toCents(row.amount);
    byCurrency.set(row.currency, entry);
  }
  return [...byCurrency.entries()]
    .map(([currency, t]) => ({ currency, in: fromCents(t.in), out: fromCents(t.out) }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
}

export type CountResult = { state: 'empty' } | { state: 'invalid' } | { state: 'match' | 'over' | 'short'; difference: string };

/** Arqueo: compara lo contado (escrito como en el idioma de la interfaz) con el saldo del sistema. */
export function compareCount(counted: string, systemBalance: string, locale: NumberLocale, currency?: string): CountResult {
  const read = readAmountResult(counted, locale, withCurrency(MONEY, currency));
  if (read.ok === 'empty') return { state: 'empty' };
  if (read.ok !== true) return { state: 'invalid' };
  const normalized = read.value;
  const difference = toCents(normalized) - toCents(systemBalance);
  if (difference === 0) return { state: 'match', difference: '0.00' };
  return { state: difference > 0 ? 'over' : 'short', difference: fromCents(Math.abs(difference)) };
}
