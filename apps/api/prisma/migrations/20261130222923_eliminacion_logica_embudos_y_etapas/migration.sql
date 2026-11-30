-- Eliminación lógica de embudos y etapas (ADR-0020).
--
-- Eliminar una etapa o un embudo deja la fila con `deletedAt` y `deletedById` (el usuario, sin clave
-- foránea) en lugar de borrarla; las etapas que caen con su embudo llevan `deletedVia` = el embudo.
-- `isActive` del embudo conserva su sentido de pausa. Lo que se borró antes de esta migración ya no
-- existe: no hay relleno y ninguna fila nace eliminada.
--
-- Los únicos de tipo por inmobiliaria y de orden por embudo pasan a contar solo las filas vivas: se
-- reemplazan por índices parciales con el mismo nombre, para que una etapa eliminada no impida
-- renumerar las vivas, un embudo eliminado no impida crear otro del mismo tipo y el error de tipo
-- repetido (P2002) siga igual. Prisma no modela índices parciales; el esquema lo explica en un
-- comentario de cada modelo.

-- AlterTable
ALTER TABLE "pipeline_stages" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT,
ADD COLUMN     "deletedVia" TEXT;

-- AlterTable
ALTER TABLE "pipelines" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- Únicos parciales: el tipo y el orden se repiten solo entre filas eliminadas.
DROP INDEX "pipelines_tenantId_type_key";
CREATE UNIQUE INDEX "pipelines_tenantId_type_key"
  ON "pipelines"("tenantId", "type") WHERE "deletedAt" IS NULL;

DROP INDEX "pipeline_stages_pipelineId_sortOrder_key";
CREATE UNIQUE INDEX "pipeline_stages_pipelineId_sortOrder_key"
  ON "pipeline_stages"("pipelineId", "sortOrder") WHERE "deletedAt" IS NULL;

-- CreateIndex
CREATE INDEX "pipeline_stages_pipelineId_deletedAt_idx" ON "pipeline_stages"("pipelineId", "deletedAt");

-- CreateIndex
CREATE INDEX "pipelines_tenantId_deletedAt_idx" ON "pipelines"("tenantId", "deletedAt");
