-- AlterTable
ALTER TABLE "liquidacion_line_items" ADD COLUMN     "forPeriod" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "pending_charges" ADD COLUMN     "forPeriod" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "rent_difference_settlements" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "period" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "settledById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rent_difference_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "rent_difference_settlements_tenantId_idx" ON "rent_difference_settlements"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "rent_difference_settlements_contractId_period_key" ON "rent_difference_settlements"("contractId", "period");

-- AddForeignKey
ALTER TABLE "rent_difference_settlements" ADD CONSTRAINT "rent_difference_settlements_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "contracts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

