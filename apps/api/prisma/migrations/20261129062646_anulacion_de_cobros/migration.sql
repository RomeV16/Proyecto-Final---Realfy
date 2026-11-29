-- AlterEnum
ALTER TYPE "LessorInvoiceStatus" ADD VALUE 'EnCurso';

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "clientRequestId" TEXT,
ADD COLUMN     "invoicingStartedAt" TIMESTAMP(3),
ADD COLUMN     "penaltyLineItemId" TEXT,
ADD COLUMN     "settledPenaltyIds" JSONB,
ADD COLUMN     "voidReason" TEXT,
ADD COLUMN     "voidedAt" TIMESTAMP(3),
ADD COLUMN     "voidedById" TEXT;

-- AlterTable
ALTER TABLE "receipts" ADD COLUMN     "voidedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "compensations" ADD COLUMN     "voidedAt" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "payments_tenantId_clientRequestId_key" ON "payments"("tenantId", "clientRequestId");

