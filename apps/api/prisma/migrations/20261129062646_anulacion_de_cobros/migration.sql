-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "clientRequestId" TEXT,
ADD COLUMN     "voidReason" TEXT,
ADD COLUMN     "voidedAt" TIMESTAMP(3),
ADD COLUMN     "voidedById" TEXT;

-- AlterTable
ALTER TABLE "receipts" ADD COLUMN     "voidedAt" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "payments_tenantId_clientRequestId_key" ON "payments"("tenantId", "clientRequestId");

