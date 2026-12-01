-- Eliminación lógica de cuentas bancarias, poderes y roles de una persona (ADR-0020).
--
-- Quitar una cuenta, revocar un poder o quitar un rol deja la fila con `deletedAt` y `deletedById` (el usuario, sin
-- clave foránea) en lugar de borrarla. Lo que ya la nombraba se sigue leyendo: un locador de contrato muestra su cuenta
-- de cobro aunque esté quitada. El único (personId, role) sigue completo: asignar otra vez el rol reactiva la misma
-- fila. Lo que se borró antes de esta migración ya no existe: no hay relleno y ninguna fila nace eliminada.

-- AlterTable
ALTER TABLE "person_bank_accounts" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- AlterTable
ALTER TABLE "person_role_assignments" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- AlterTable
ALTER TABLE "powers_of_attorney" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- CreateIndex
CREATE INDEX "person_bank_accounts_tenantId_deletedAt_idx" ON "person_bank_accounts"("tenantId", "deletedAt");

-- CreateIndex
CREATE INDEX "person_role_assignments_tenantId_deletedAt_idx" ON "person_role_assignments"("tenantId", "deletedAt");

-- CreateIndex
CREATE INDEX "powers_of_attorney_tenantId_deletedAt_idx" ON "powers_of_attorney"("tenantId", "deletedAt");
