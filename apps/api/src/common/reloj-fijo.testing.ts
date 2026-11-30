/**
 * Hora conflictiva para el «hoy» de negocio: en UTC ya es 1 de diciembre, en Buenos Aires todavía es el 30 de
 * noviembre a las 22:30.
 */
export const NOCHE_BUENOS_AIRES = new Date('2026-12-01T01:30:00Z');

/** Día de Buenos Aires de `NOCHE_BUENOS_AIRES`. */
export const DIA_BUENOS_AIRES = '2026-11-30';

/**
 * Fija solo `Date`: los temporizadores siguen siendo los reales, así que el reloj falso no deja ninguno armado
 * ni adelanta nada asíncrono.
 */
function instalar(now: Date): void {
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

function restaurar(): void {
  jest.useRealTimers();
}

/**
 * Corre `fn` con `Date` fijo en `now` y lo restaura siempre, también si `fn` lanza o rechaza.
 * Es la forma de usar el reloj dentro de un solo caso.
 */
export async function conRelojFijo<T>(now: Date, fn: () => T | Promise<T>): Promise<T> {
  instalar(now);
  try {
    return await fn();
  } finally {
    restaurar();
  }
}

/**
 * Fija `Date` en `now` antes de cada prueba del bloque donde se llama y lo restaura después de cada una,
 * pase o falle. Se registra solo: quien lo usa no puede olvidarse de restaurar.
 */
export function relojFijoEnCadaPrueba(now: Date): void {
  beforeEach(() => instalar(now));
  afterEach(() => restaurar());
}
