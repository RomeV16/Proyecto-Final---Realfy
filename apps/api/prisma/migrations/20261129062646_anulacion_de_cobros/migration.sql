-- AlterEnum
ALTER TYPE "LessorInvoiceStatus" ADD VALUE 'EnCurso';

-- AlterTable
ALTER TABLE "liquidaciones" ADD COLUMN     "closedWithoutPaymentAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "clientRequestId" TEXT,
ADD COLUMN     "penaltyLineItemId" TEXT,
ADD COLUMN     "requestHash" TEXT,
ADD COLUMN     "settledPenaltyIds" JSONB,
ADD COLUMN     "voidReason" TEXT,
ADD COLUMN     "voidedAt" TIMESTAMP(3),
ADD COLUMN     "voidedById" TEXT;

-- AlterTable
ALTER TABLE "receipts" ADD COLUMN     "voidedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "compensations" ADD COLUMN     "voidedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "comprobantes" ADD COLUMN     "requiresCreditNote" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "requiresCreditNoteReason" TEXT;

-- CreateTable
CREATE TABLE "payment_invoicing_claims" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "authorizedAt" TIMESTAMP(3),
    "cae" TEXT,
    "cbteTipo" INTEGER,
    "puntoDeVenta" INTEGER,
    "numero" INTEGER,
    "caeRequestedAt" TIMESTAMP(3),
    "issuerId" TEXT,
    "draft" JSONB,
    "finishedAt" TIMESTAMP(3),
    "outcome" TEXT,

    CONSTRAINT "payment_invoicing_claims_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payment_invoicing_claims_tenantId_idx" ON "payment_invoicing_claims"("tenantId");

-- CreateIndex
CREATE INDEX "payment_invoicing_claims_paymentId_idx" ON "payment_invoicing_claims"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "payments_tenantId_clientRequestId_key" ON "payments"("tenantId", "clientRequestId");

-- AddForeignKey
ALTER TABLE "payment_invoicing_claims" ADD CONSTRAINT "payment_invoicing_claims_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

