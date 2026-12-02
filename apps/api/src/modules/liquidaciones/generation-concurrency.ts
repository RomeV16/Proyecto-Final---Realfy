import { cpus } from 'node:os';

/** Tope de contratos que una generación procesa a la vez. */
const MAX_GENERATION_WORKERS = 4;

/**
 * Conexiones del pool de Prisma de esta réplica: el `connection_limit` de `DATABASE_URL` y, si no lo fija,
 * el valor por defecto de Prisma (`2 × núcleos + 1`).
 */
export function poolConnectionLimit(databaseUrl: string | undefined = process.env.DATABASE_URL): number {
  const raw = /[?&]connection_limit=(\d+)/.exec(databaseUrl ?? '')?.[1];
  const fixed = raw ? Number(raw) : 0;
  return fixed >= 1 ? fixed : 2 * cpus().length + 1;
}

/**
 * Contratos que se liquidan a la vez: un cuarto del pool, entre 1 y 4. Cada uno mantiene una transacción abierta
 * y hace lecturas aparte, así que con el pool chico la generación (manual y del cron a la vez) dejaría a los cobros
 * sin conexión libre.
 */
export function generationConcurrency(limit: number = poolConnectionLimit()): number {
  return Math.max(1, Math.min(MAX_GENERATION_WORKERS, Math.floor(limit / 4)));
}
