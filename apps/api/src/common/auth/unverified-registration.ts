import { sameEmail } from './login-email';

/** Días que una cuenta sin verificar reserva su correo: pasado ese plazo, su dueño real puede registrarse o aceptar una invitación. */
export const UNVERIFIED_RESERVATION_DAYS = 7;

/**
 * Libera el correo que tiene reservado un registro público sin verificar de hace más de `UNVERIFIED_RESERVATION_DAYS`
 * días: una cuenta que nadie probó no puede dejar a la dirección sin su dueño. Solo alcanza a las cuentas creadas por el
 * registro (la única de su inmobiliaria, todavía pendiente de verificar). A la liberada se le cambia el correo por uno
 * inválido, queda desactivada, sin sesiones ni enlaces abiertos. Se llama con el cerrojo del correo tomado. Devuelve
 * cuántas liberó.
 */
export async function releaseStaleUnverifiedRegistrations(tx: any, email: string, now: Date = new Date(), exceptUserId?: string): Promise<number> {
  const cutoff = new Date(now.getTime() - UNVERIFIED_RESERVATION_DAYS * 24 * 60 * 60 * 1000);
  const stale: { id: string; tenantId: string }[] = await tx.user.findMany({
    where: {
      email: sameEmail(email),
      emailVerificationPending: true,
      emailVerifiedAt: null,
      createdAt: { lt: cutoff },
      ...(exceptUserId ? { id: { not: exceptUserId } } : {}),
    },
    select: { id: true, tenantId: true },
  });
  let released = 0;
  for (const u of stale) {
    // Una cuenta que se sumó a una inmobiliaria con más gente la eligió el Admin de esa inmobiliaria: no es un registro público.
    if ((await tx.user.count({ where: { tenantId: u.tenantId } })) !== 1) continue;
    await tx.user.update({
      where: { id: u.id },
      data: { email: `liberado-${u.id}@liberado.invalid`, isActive: false },
    });
    await tx.accessLink.updateMany({
      where: { userId: u.id, usedAt: null, revokedAt: null },
      data: { revokedAt: now },
    });
    await tx.refreshToken.updateMany({ where: { userId: u.id }, data: { isRevoked: true } });
    released++;
  }
  return released;
}
