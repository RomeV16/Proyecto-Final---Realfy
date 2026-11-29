import { sumAmounts } from '@/lib/money';

/**
 * Un inquilino en mora con su deuda vencida en una moneda (`GET /penalties/delinquent-tenants`):
 * una deuda en dólares y otra en pesos del mismo inquilino son dos filas.
 */
export interface DelinquentTenant {
  personId: string;
  fullName: string;
  propertyId?: string;
  propertyLabel?: string;
  /** Moneda de la deuda; sin ella, pesos. */
  currency?: string;
  totalDebt: string;
  totalPenalty: string;
  daysOverdueMax: number;
}

/** Tramos de antigüedad de la deuda, del más reciente al más viejo. */
export const AGING_KEYS = ['d30', 'd60', 'd90', 'over'] as const;

export type AgingKey = (typeof AGING_KEYS)[number];

/** Color de cada tramo: del ámbar (primer mes) al rojo (más de 90 días). */
export const AGING_COLOR: Record<AgingKey, string> = {
  d30: 'var(--color-warning)',
  d60: 'color-mix(in oklab, var(--color-warning) 62%, var(--color-danger))',
  d90: 'color-mix(in oklab, var(--color-warning) 28%, var(--color-danger))',
  over: 'var(--color-danger)',
};

/** Tramo al que pertenece una deuda según los días del vencimiento impago más viejo. */
export function agingKeyOf(days: number): AgingKey {
  if (days <= 30) return 'd30';
  if (days <= 60) return 'd60';
  return days <= 90 ? 'd90' : 'over';
}

export interface AgingBucket {
  key: AgingKey;
  /** Importe exacto, texto con 2 decimales. */
  amount: string;
  count: number;
  /** Parte del total, de 0 a 100 (solo para dibujar la barra). */
  share: number;
}

export interface AgingSummary {
  currency: string;
  total: string;
  penalty: string;
  oldestDays: number;
  debtors: number;
  buckets: AgingBucket[];
}

/** Moneda de una deuda (pesos si la API no la manda). */
export const currencyOf = (item: DelinquentTenant) => item.currency || 'ARS';

const amountOf = (value: string) => Number(value) || 0;

/** Monedas con deuda, primero los pesos. */
export function currenciesOf(items: readonly DelinquentTenant[]): string[] {
  return [...new Set(items.map(currencyOf))].sort((a, b) => (a === 'ARS' ? -1 : b === 'ARS' ? 1 : a.localeCompare(b)));
}

/**
 * Reparte la deuda de una moneda en los tramos de antigüedad, con sumas exactas. Nunca suma
 * monedas distintas: hay un resumen por moneda.
 */
export function summarizeAging(items: readonly DelinquentTenant[], currency = 'ARS'): AgingSummary {
  const rows = items.filter((i) => currencyOf(i) === currency);
  const total = sumAmounts(rows.map((i) => i.totalDebt));
  const buckets = AGING_KEYS.map((key) => {
    const inBucket = rows.filter((i) => agingKeyOf(i.daysOverdueMax) === key);
    const amount = sumAmounts(inBucket.map((i) => i.totalDebt));
    return { key, amount, count: inBucket.length, share: Number(total) > 0 ? (Number(amount) / Number(total)) * 100 : 0 };
  });
  return {
    currency,
    total,
    penalty: sumAmounts(rows.map((i) => i.totalPenalty)),
    oldestDays: rows.reduce((max, i) => Math.max(max, i.daysOverdueMax), 0),
    debtors: rows.length,
    buckets,
  };
}

/** Los deudores del más atrasado al menos; a igual atraso, primero el que más debe. */
export function rankDebtors(items: readonly DelinquentTenant[]): DelinquentTenant[] {
  return [...items].sort(
    (a, b) =>
      b.daysOverdueMax - a.daysOverdueMax ||
      amountOf(b.totalDebt) - amountOf(a.totalDebt) ||
      a.fullName.localeCompare(b.fullName),
  );
}
