-- Eliminación lógica de los borradores de liquidación (ADR-0020).
--
-- Columnas `deletedAt` y `deletedById` (el usuario, sin clave foránea). Eliminar un borrador (o una liquidación en
-- revisión) deja de borrar la fila y sus renglones: quedan con ella, fuera de todo listado y total, y las partes de
-- boletas, cargos y punitorios que traía vuelven a quedar pendientes. Una liquidación emitida sigue sin poder
-- eliminarse: solo se anula.
--
-- Sin relleno: lo borrado hasta acá ya no existe.
--
-- El único por contrato y período pasa a valer solo entre las vivas: se reemplaza por uno parcial con el mismo
-- nombre, así el mes eliminado se puede volver a generar.

-- AlterTable
ALTER TABLE "liquidaciones" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- Único parcial: el período se repite solo entre liquidaciones eliminadas.
DROP INDEX "liquidaciones_contractId_period_key";
CREATE UNIQUE INDEX "liquidaciones_contractId_period_key"
  ON "liquidaciones"("contractId", "period") WHERE "deletedAt" IS NULL;

-- CreateIndex
CREATE INDEX "liquidaciones_tenantId_deletedAt_idx" ON "liquidaciones"("tenantId", "deletedAt");
