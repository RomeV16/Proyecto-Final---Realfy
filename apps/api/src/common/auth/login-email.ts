import { Logger } from '@nestjs/common';
import { escapeLike } from '../validation/search-words';

/**
 * El correo con el que se entra no distingue mayúsculas ni espacios al inicio o
 * al final: `Juan@x.com`, ` juan@x.com ` y `JUAN@X.COM` son la misma cuenta.
 *
 * Se escribe en minúsculas (alta, invitación y aceptación) y se compara sin
 * distinguir mayúsculas, para que las cuentas que ya están guardadas con otra
 * escritura sigan entrando sin tocar sus datos.
 */
export function normalizeLoginEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Condición de Prisma para comparar un correo sin distinguir mayúsculas ni espacios de los extremos.
 * `equals` con `mode: 'insensitive'` se traduce a `ILIKE`: `%` y `_` (válidos en un correo) valdrían
 * como comodines, así que se escapan. Es el único camino de comparación de correos de cuenta.
 */
export function sameEmail(email: string) {
  return { equals: escapeLike(normalizeLoginEmail(email)), mode: 'insensitive' as const };
}

/**
 * Entre las cuentas que comparten un correo gana siempre la más antigua (`createdAt`, después `id`):
 * un correo debería tener una sola cuenta, y mientras eso no se garantice con un índice la elección
 * no puede depender del orden en que la base devuelva las filas. Registra la anomalía sin datos personales.
 */
export function pickOldestAccount<T extends { id: string; createdAt: Date }>(
  matches: T[],
  logger: Logger,
  what: string,
): T | undefined {
  if (matches.length > 1) {
    logger.warn(`${what}: ${matches.length} accounts share one email; the oldest is used`);
  }
  return [...matches].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))[0];
}
