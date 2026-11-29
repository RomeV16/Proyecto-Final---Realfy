-- AlterTable
ALTER TABLE "liquidaciones" ADD COLUMN     "approvedLinesHash" TEXT,
ADD COLUMN     "expectedRentHash" TEXT,
ADD COLUMN     "rentConfirmationHash" TEXT,
ADD COLUMN     "rentConfirmationReason" TEXT,
ADD COLUMN     "rentConfirmedAt" TIMESTAMP(3),
ADD COLUMN     "rentConfirmedById" TEXT;

-- AlterTable
ALTER TABLE "liquidacion_line_items" ADD COLUMN     "rentOrigin" TEXT;

