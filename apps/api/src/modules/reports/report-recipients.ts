import type { PrismaService } from '../../common/prisma/prisma.service';

/** Código con que la API rechaza un destinatario que no es un usuario activo de la inmobiliaria. */
export const RECIPIENT_NOT_ALLOWED = 'REPORT_RECIPIENT_NOT_ALLOWED';

/**
 * De las direcciones dadas, las que NO son el correo de un usuario activo de la inmobiliaria del contexto (sin
 * distinguir mayúsculas). Un reporte programado lleva datos de la inmobiliaria: solo sale a su propio personal.
 */
export async function recipientsOutsideTeam(prisma: Pick<PrismaService, 'client'>, recipients: readonly string[]): Promise<string[]> {
  const users = await prisma.client.user.findMany({ where: { isActive: true }, select: { email: true } });
  const team = new Set(users.map((u: { email: string }) => u.email.trim().toLowerCase()));
  return recipients.filter((r) => !team.has(r.trim().toLowerCase()));
}
