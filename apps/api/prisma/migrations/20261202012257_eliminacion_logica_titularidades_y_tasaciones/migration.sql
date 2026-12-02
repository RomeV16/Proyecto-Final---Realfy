-- Eliminación lógica de las titularidades de una propiedad y de las tasaciones (ADR-0020).
--
-- Columnas `deletedAt` y `deletedById` (el usuario, sin clave foránea). Sin relleno: hasta acá quitar un titular o una
-- tasación borraba la fila, así que no hay nada eliminado que marcar y toda fila existente sigue viva. Ninguna de las
-- dos tablas tiene índice único, de modo que no hay nada que volver parcial.

-- AlterTable
ALTER TABLE "property_ownerships" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- AlterTable
ALTER TABLE "property_valuations" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- CreateIndex
CREATE INDEX "property_ownerships_tenantId_deletedAt_idx" ON "property_ownerships"("tenantId", "deletedAt");

-- CreateIndex
CREATE INDEX "property_valuations_tenantId_deletedAt_idx" ON "property_valuations"("tenantId", "deletedAt");
