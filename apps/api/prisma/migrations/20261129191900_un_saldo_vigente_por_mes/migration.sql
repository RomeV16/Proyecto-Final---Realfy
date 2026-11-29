-- Un saldo vigente por mes: `active` es true mientras el saldo vale y nulo cuando se deshace; el
-- índice único sobre (contrato, mes, active) no deja dos vigentes del mismo mes y los deshechos (nulo)
-- no chocan. Los saldos que ya había quedan vigentes o deshechos según `revokedAt`.

-- AlterTable
ALTER TABLE "rent_difference_settlements" ADD COLUMN     "active" BOOLEAN;

UPDATE "rent_difference_settlements" SET "active" = true WHERE "revokedAt" IS NULL;

-- CreateIndex
CREATE UNIQUE INDEX "rent_difference_settlements_contractId_period_active_key" ON "rent_difference_settlements"("contractId", "period", "active");
