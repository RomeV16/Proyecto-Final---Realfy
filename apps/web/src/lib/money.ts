import { Money, sumMoney } from '@realfy/shared';

/**
 * Aritmética de importes en la pantalla, exacta (decimal) y no en coma flotante: los saldos
 * llegan de la API como texto con 2 decimales y las sumas de la pantalla salen igual.
 */
type Amount = string | number | null | undefined;

function toMoney(value: Amount) {
  if (value === null || value === undefined || value === '') return new Money(0);
  try {
    return new Money(value);
  } catch {
    return new Money(0);
  }
}

/** Suma exacta, como texto con 2 decimales. */
export function sumAmounts(values: readonly Amount[]): string {
  return sumMoney(values.map(toMoney)).toFixed(2);
}

/** `a - b` exacto, como texto con 2 decimales. */
export function subtractAmounts(a: Amount, b: Amount): string {
  return toMoney(a).minus(toMoney(b)).toFixed(2);
}

/** El importe es mayor que cero. */
export function isPositiveAmount(value: Amount): boolean {
  return toMoney(value).gt(0);
}

/** Clave de idempotencia de un envío (una por cobro que se arma en el formulario). */
export function newRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.trunc(Math.random() * 16);
    return (c === 'x' ? r : (r % 4) + 8).toString(16);
  });
}
