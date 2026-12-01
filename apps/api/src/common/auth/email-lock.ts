import { Prisma } from '@prisma/client';

/**
 * Cerrojo de transacción por correo: quien lo toma espera a que termine el que lo tenía. Lo toman el registro y la
 * activación de una invitación, así que dos altas del mismo correo se turnan y la segunda ve la cuenta de la primera
 * (no hay un índice único global sobre `lower(email)`).
 */
export async function lockEmail(tx: { $queryRaw: (q: Prisma.Sql) => Promise<unknown> }, email: string): Promise<void> {
  await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`realfy:email:${email}`}))::text AS locked`);
}
