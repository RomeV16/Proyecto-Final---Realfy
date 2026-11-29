import { Prisma } from '@prisma/client';

/**
 * Bloquea la fila de la propiedad hasta el commit (SQL crudo, ADR-0006). Quien cambia el estado de una operación
 * (a mano, al activar o liberar un contrato, al escriturar una venta) o reordena las fotos se turna con los demás.
 * Solo bloquea una propiedad viva: devuelve `false` si no existe, es de otra inmobiliaria (cuando se pasa `tenantId`) o está eliminada; quien llama distingue el 404 del 409.
 */
export async function lockPropertyRow(tx: any, propertyId: string, tenantId?: string): Promise<boolean> {
  const rows: { id: string }[] = tenantId
    ? await tx.$queryRaw(Prisma.sql`SELECT id FROM properties WHERE id = ${propertyId} AND "tenantId" = ${tenantId} AND "deletedAt" IS NULL FOR UPDATE`)
    : await tx.$queryRaw(Prisma.sql`SELECT id FROM properties WHERE id = ${propertyId} AND "deletedAt" IS NULL FOR UPDATE`);
  return rows.length > 0;
}
