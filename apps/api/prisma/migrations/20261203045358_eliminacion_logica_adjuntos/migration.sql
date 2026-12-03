-- Eliminación lógica de las fotos de propiedad y de los documentos de persona (ADR-0020).
--
-- Columnas `deletedAt` y `deletedById` (el usuario, sin clave foránea). Sin relleno: hasta acá quitar una foto o un
-- documento borraba la fila, así que no hay nada eliminado que marcar y toda fila existente sigue viva. Los únicos de
-- `fileId` quedan como están: una fila eliminada conserva su archivo (también dado de baja) y nadie más lo reclama.

-- AlterTable
ALTER TABLE "property_media" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- AlterTable
ALTER TABLE "person_documents" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- CreateIndex
CREATE INDEX "property_media_tenantId_deletedAt_idx" ON "property_media"("tenantId", "deletedAt");

-- CreateIndex
CREATE INDEX "person_documents_tenantId_deletedAt_idx" ON "person_documents"("tenantId", "deletedAt");
