-- AlterTable
ALTER TABLE "report_schedules" ADD COLUMN     "lastAttemptAt" TIMESTAMP(3),
ADD COLUMN     "lastError" TEXT,
ADD COLUMN     "lastStatus" TEXT;

