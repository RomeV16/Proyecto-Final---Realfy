-- Un saldo vigente por mes: `active` es true mientras el saldo vale y nulo cuando se deshace; el
-- índice único sobre (contrato, mes, active) no deja dos vigentes del mismo mes y los deshechos (nulo)
-- no chocan. La restricción ata `active` a `revokedAt`, así un saldo vigente no puede quedar fuera del
-- índice. Los saldos que ya había quedan vigentes o deshechos según `revokedAt`.

-- AlterTable
ALTER TABLE "rent_difference_settlements" ADD COLUMN     "active" BOOLEAN;

UPDATE "rent_difference_settlements" SET "active" = true WHERE "revokedAt" IS NULL;

ALTER TABLE "rent_difference_settlements" ADD CONSTRAINT "rent_difference_settlements_active_check"
  CHECK (("revokedAt" IS NULL AND "active" IS TRUE) OR ("revokedAt" IS NOT NULL AND "active" IS NULL));

-- CreateIndex
CREATE UNIQUE INDEX "rent_difference_settlements_contractId_period_active_key" ON "rent_difference_settlements"("contractId", "period", "active");
