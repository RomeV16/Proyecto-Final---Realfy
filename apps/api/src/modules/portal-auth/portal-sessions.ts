/**
 * Revoca en bloque las sesiones del portal que cumplen `where` (de una persona): las vivas quedan revocadas y TODAS
 * quedan vencidas en este momento, también las ya rotadas. La gracia del refresco (`reuseOrRevoke`) solo vale para un
 * token rotado que todavía no venció, así que después de una revocación en bloque ningún token viejo recibe la sesión
 * nueva. Devuelve cuántas sesiones vivas se revocaron.
 */
export async function revokePortalSessions(db: any, where: Record<string, unknown>): Promise<number> {
  const now = new Date();
  const revoked = await db.portalRefreshToken.updateMany({
    where: { ...where, isRevoked: false },
    data: { isRevoked: true, expiresAt: now },
  });
  await db.portalRefreshToken.updateMany({
    where: { ...where, expiresAt: { gt: now } },
    data: { expiresAt: now },
  });
  return revoked.count as number;
}
