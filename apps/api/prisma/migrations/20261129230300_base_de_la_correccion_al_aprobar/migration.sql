-- AlterTable
ALTER TABLE "liquidaciones" ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "approvedRentNet" DECIMAL(15,2),
ADD COLUMN     "rentConfirmationCollectsDifference" BOOLEAN NOT NULL DEFAULT false;

