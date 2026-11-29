-- DropIndex
DROP INDEX "rent_difference_settlements_contractId_period_key";

-- AlterTable
ALTER TABLE "pending_charges" ADD COLUMN     "creditReason" TEXT;

-- AlterTable
ALTER TABLE "rent_difference_settlements" ADD COLUMN     "pendingChargeId" TEXT,
ADD COLUMN     "revokeReason" TEXT,
ADD COLUMN     "revokedAt" TIMESTAMP(3),
ADD COLUMN     "revokedById" TEXT;

-- CreateIndex
CREATE INDEX "rent_difference_settlements_contractId_period_idx" ON "rent_difference_settlements"("contractId", "period");

