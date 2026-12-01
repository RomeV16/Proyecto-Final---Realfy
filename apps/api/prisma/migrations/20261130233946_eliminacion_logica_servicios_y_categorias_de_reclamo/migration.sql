-- Eliminación lógica de los servicios de una propiedad y de las categorías de reclamo (ADR-0020).
--
-- Columnas `deletedAt` y `deletedById` (el usuario, sin clave foránea). Desde ahora pausar (`PATCH isActive: false`) y
-- eliminar (`DELETE`, que además pausa por la escritura doble) son dos cosas distintas.
--
-- Sin relleno, a propósito: hasta acá «Dar de baja» llamaba a DELETE, solo apagaba `isActive` y la fila seguía a la
-- vista con su botón «Reactivar». Toda fila existente con `isActive = false` es entonces, para quien la dio de baja,
-- una pausa reversible: queda viva (pausada). Ante la duda, viva. La consulta de solo lectura de `docs/despliegue.md`
-- lista las que el criterio de la auditoría (último evento = DELETE) habría eliminado, para revisarlas con la
-- inmobiliaria.
--
-- El nombre de una categoría pasa a ser único solo entre las vivas: el único se reemplaza por uno parcial con el mismo
-- nombre (el error de nombre repetido no cambia). La referencia externa de un servicio sigue única entre todas.

-- AlterTable
ALTER TABLE "services" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- AlterTable
ALTER TABLE "ticket_categories" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- Único parcial: el nombre se repite solo entre categorías eliminadas.
DROP INDEX "ticket_categories_tenantId_name_key";
CREATE UNIQUE INDEX "ticket_categories_tenantId_name_key"
  ON "ticket_categories"("tenantId", "name") WHERE "deletedAt" IS NULL;

-- CreateIndex
CREATE INDEX "services_tenantId_deletedAt_idx" ON "services"("tenantId", "deletedAt");

-- CreateIndex
CREATE INDEX "ticket_categories_tenantId_deletedAt_idx" ON "ticket_categories"("tenantId", "deletedAt");
