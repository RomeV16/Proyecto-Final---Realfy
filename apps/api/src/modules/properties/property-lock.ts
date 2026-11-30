import { Prisma } from '@prisma/client';
import { lockTimeoutMs } from '../../common/prisma/lock-timeout';

/**
 * Bloquea la fila de la propiedad hasta el commit (SQL crudo, ADR-0006). Quien cambia el estado de una operación
 * (a mano, al activar o liberar un contrato, al escriturar una venta) o reordena las fotos se turna con los demás.
 * Solo bloquea una propiedad viva: devuelve `false` si no existe, es de otra inmobiliaria (cuando se pasa `tenantId`) o está eliminada; quien llama distingue el 404 del 409.
 */
export async function lockPropertyRow(tx: any, propertyId: string, tenantId?: string): Promise<boolean> {
  // No se espera sin fin: pasado el tiempo máximo Postgres aborta el pedido y el filtro global lo responde 409 LOCK_CONFLICT.
  await tx.$queryRaw(Prisma.sql`SELECT set_config('lock_timeout', ${`${lockTimeoutMs()}ms`}, true)`);
  const rows: { id: string }[] = tenantId
    ? await tx.$queryRaw(Prisma.sql`SELECT id FROM properties WHERE id = ${propertyId} AND "tenantId" = ${tenantId} AND "deletedAt" IS NULL FOR UPDATE`)
    : await tx.$queryRaw(Prisma.sql`SELECT id FROM properties WHERE id = ${propertyId} AND "deletedAt" IS NULL FOR UPDATE`);
  return rows.length > 0;
}

/**
 * Bloquea la fila de la propiedad aunque esté eliminada (FOR UPDATE, sin la condición de `deletedAt`). Lo usa la
 * liberación de la operación al registrar la entrega, que también corre sobre una propiedad eliminada.
 */
export async function lockPropertyRowEvenIfDeleted(tx: any, propertyId: string): Promise<void> {
  await tx.$queryRaw(Prisma.sql`SELECT set_config('lock_timeout', ${`${lockTimeoutMs()}ms`}, true)`);
  await tx.$queryRaw(Prisma.sql`-- incluye eliminados: la entrega libera también la operación de una propiedad eliminada.
    SELECT id FROM properties WHERE id = ${propertyId} FOR UPDATE`);
}
