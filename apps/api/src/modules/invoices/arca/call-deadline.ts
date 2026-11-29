/**
 * Plazo TOTAL de una llamada HTTP a ARCA (no solo de inactividad del socket): un servidor que gotea bytes no la deja abierta
 * para siempre. El temporizador tiene un único punto de cierre idempotente: `clear()` lo limpia cuando la llamada termina por
 * cualquier camino (respuesta completa, error, corte, aborto) y, si la llamada ya terminó antes de armarlo (una respuesta que
 * llega dentro de `request()`, antes de que devuelva el `req`), no se arma. Nunca retiene el proceso (`unref`) y, si el
 * callback llegara a ejecutarse con la llamada ya cerrada, no hace nada.
 */
export interface CallDeadline {
  /** Limpia el temporizador; seguro de llamar muchas veces y antes de `arm`. */
  clear(): void;
  /** Arma el plazo; no hace nada si la llamada ya terminó o ya está armado. */
  arm(ms: number, onExpire: () => void): void;
}

export function createCallDeadline(): CallDeadline {
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  return {
    clear() {
      closed = true;
      if (timer) clearTimeout(timer);
      timer = undefined;
    },
    arm(ms, onExpire) {
      if (closed || timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (closed) return;
        closed = true;
        onExpire();
      }, ms);
      timer.unref?.();
    },
  };
}
