/**
 * Protección contra la saturación de la API (DEF-727). Cada valor se lee del ambiente; `0` apaga esa parte.
 * Un valor que no es un entero no arranca la API: un límite mal escrito no tiene que pasar por «sin límite».
 */
export interface LoadShieldConfig {
  /** Pedidos que se atienden a la vez. Con 0 no hay límite ni cola. */
  maxConcurrent: number;
  /** Pedidos esperando lugar; con la cola llena el siguiente se rechaza al instante. */
  maxQueued: number;
  /** Cuánto espera un pedido en la cola antes de rechazarse. */
  queueWaitMs: number;
  /** Tiempo máximo de una lectura (GET/HEAD) antes de responder 503 `REQUEST_TIMEOUT`. Con 0 no hay tope. */
  requestTimeoutMs: number;
  /** Segundos que se sugieren en `Retry-After`. */
  retryAfterSeconds: number;
}

export const LOAD_SHIELD_DEFAULTS: LoadShieldConfig = {
  maxConcurrent: 40,
  maxQueued: 80,
  queueWaitMs: 8_000,
  requestTimeoutMs: 25_000,
  retryAfterSeconds: 5,
};

const VARIABLES: Record<keyof LoadShieldConfig, string> = {
  maxConcurrent: 'MAX_CONCURRENT_REQUESTS',
  maxQueued: 'MAX_QUEUED_REQUESTS',
  queueWaitMs: 'QUEUE_WAIT_MS',
  requestTimeoutMs: 'REQUEST_TIMEOUT_MS',
  retryAfterSeconds: 'RETRY_AFTER_SECONDS',
};

export function loadShieldConfig(env: Record<string, string | undefined>): LoadShieldConfig {
  const out = { ...LOAD_SHIELD_DEFAULTS };
  for (const key of Object.keys(VARIABLES) as (keyof LoadShieldConfig)[]) {
    const raw = env[VARIABLES[key]]?.trim();
    if (raw === undefined || raw === '') continue;
    if (!/^\d{1,9}$/.test(raw)) throw new Error(`${VARIABLES[key]} tiene que ser un entero mayor o igual que 0`);
    out[key] = Number(raw);
  }
  return out;
}
