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

/** Condición de Prisma para comparar un correo sin distinguir mayúsculas ni espacios de los extremos. */
export function sameEmail(email: string) {
  return { equals: normalizeLoginEmail(email), mode: 'insensitive' as const };
}

/**
 * Entre las cuentas que coinciden con el correo tipeado, la que se escribió
 * exactamente así gana; si no hay, la más antigua. Hace estable el resultado
 * cuando dos cuentas difieren solo en las mayúsculas.
 */
export function pickByTypedEmail<T extends { email: string; createdAt: Date }>(
  matches: T[],
  typed: string,
): T | undefined {
  const exact = typed.trim();
  return (
    matches.find((m) => m.email === exact) ??
    [...matches].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0]
  );
}
