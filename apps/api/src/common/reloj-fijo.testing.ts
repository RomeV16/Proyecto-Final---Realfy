/**
 * Hora conflictiva para el «hoy» de negocio: en UTC ya es 1 de diciembre, en Buenos Aires todavía es el 30 de
 * noviembre a las 22:30.
 */
export const NOCHE_BUENOS_AIRES = new Date('2026-12-01T01:30:00Z');

/** Día de Buenos Aires de `NOCHE_BUENOS_AIRES`. */
export const DIA_BUENOS_AIRES = '2026-11-30';

/** Fija solo `Date`: los temporizadores siguen siendo los reales, así que no queda ninguno armado por el reloj falso. */
export function fijarReloj(now: Date): void {
  jest.useFakeTimers({
    now,
    doNotFake: [
      'nextTick',
      'setImmediate',
      'clearImmediate',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'queueMicrotask',
      'hrtime',
      'performance',
    ],
  });
}

export function restaurarReloj(): void {
  jest.useRealTimers();
}
