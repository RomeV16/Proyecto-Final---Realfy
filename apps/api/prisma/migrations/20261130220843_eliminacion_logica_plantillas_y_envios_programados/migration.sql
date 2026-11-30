-- Eliminación lógica de plantillas de contrato, plantillas de correo y envíos programados de
-- reportes (ADR-0020).
--
-- Eliminar deja la fila con `deletedAt` y `deletedById` (el usuario, sin clave foránea) en lugar de
-- borrarla. `isActive` conserva su sentido de pausa. Lo que se borró antes de esta migración ya no
-- existe: no hay relleno y ninguna fila nace eliminada.
--
-- El nombre de una plantilla deja de ser único entre todas las filas y pasa a serlo entre las
-- vivas: el índice único se reemplaza por uno parcial con el mismo nombre, para que una plantilla
-- eliminada no impida crear otra con su nombre y el error de nombre repetido (P2002) siga igual.
-- Prisma no modela índices parciales; el esquema lo explica en un comentario de cada modelo.

-- AlterTable
ALTER TABLE "contract_templates" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- AlterTable
ALTER TABLE "email_templates" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- AlterTable
ALTER TABLE "report_schedules" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- Único parcial: el nombre se repite solo entre plantillas eliminadas.
DROP INDEX "contract_templates_tenantId_name_key";
CREATE UNIQUE INDEX "contract_templates_tenantId_name_key"
  ON "contract_templates"("tenantId", "name") WHERE "deletedAt" IS NULL;

DROP INDEX "email_templates_tenantId_name_key";
CREATE UNIQUE INDEX "email_templates_tenantId_name_key"
  ON "email_templates"("tenantId", "name") WHERE "deletedAt" IS NULL;

-- CreateIndex
CREATE INDEX "contract_templates_tenantId_deletedAt_idx" ON "contract_templates"("tenantId", "deletedAt");

-- CreateIndex
CREATE INDEX "email_templates_tenantId_deletedAt_idx" ON "email_templates"("tenantId", "deletedAt");

-- CreateIndex
CREATE INDEX "report_schedules_tenantId_deletedAt_idx" ON "report_schedules"("tenantId", "deletedAt");
