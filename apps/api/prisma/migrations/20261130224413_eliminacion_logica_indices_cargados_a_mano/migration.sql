-- Eliminación lógica de los valores de índice cargados a mano (ADR-0020).
--
-- Eliminar un valor propio deja la fila con `deletedAt` y `deletedById` (el usuario, sin clave
-- foránea) en lugar de borrarla; el cálculo de ajustes vuelve a usar el valor del sistema para ese
-- período. Los valores del sistema no se eliminan. El único (tenantId, indexType, period) sigue
-- completo: cargar otra vez el período reactiva la misma fila. Lo que se borró antes de esta
-- migración ya no existe: no hay relleno y ninguna fila nace eliminada.

-- AlterTable
ALTER TABLE "index_data" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- CreateIndex
CREATE INDEX "index_data_tenantId_deletedAt_idx" ON "index_data"("tenantId", "deletedAt");
