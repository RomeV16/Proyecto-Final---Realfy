import { Money, sumMoney } from '@realfy/shared';

/**
 * Aritmética de importes en la pantalla, exacta (decimal) y no en coma flotante: los saldos
 * llegan de la API como texto con 2 decimales y las sumas de la pantalla salen igual.
 */
type Amount = string | number | null | undefined;

/** Un importe que no se lee como número: error visible, no un cero silencioso. */
export class InvalidAmountError extends Error {
  constructor(readonly value: unknown) {
    super(`Importe inválido: ${String(value)}`);
    this.name = 'InvalidAmountError';
  }
}

/** Vacío es cero (un dato que falta); un texto que no es número lanza `InvalidAmountError`. */
function toMoney(value: Amount) {
  if (value === null || value === undefined || value === '') return new Money(0);
  try {
    const money = new Money(value);
    if (!money.isFinite()) throw new InvalidAmountError(value);
    return money;
  } catch {
    throw new InvalidAmountError(value);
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
