-- Eliminación lógica del perfil de proveedor (ADR-0020).
--
-- Quitar el rol Proveedor a una persona que sigue activa con otros roles marca el perfil con
-- `deletedAt` y `deletedById` (el usuario, sin clave foránea) en lugar de borrarlo o de dejarlo
-- pausado: la persona deja de figurar como proveedor y volver a darla de alta lo reactiva.
-- Los perfiles existentes quedan vivos (sin marca).

-- AlterTable
ALTER TABLE "provider_profiles" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- CreateIndex
CREATE INDEX "provider_profiles_tenantId_deletedAt_idx" ON "provider_profiles"("tenantId", "deletedAt");
