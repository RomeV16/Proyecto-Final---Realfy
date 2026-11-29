-- Recuperación de emisiones: estado "autorizado sin guardar", plazos por intento, cobro del intento, clave de
-- idempotencia por ambiente, origen del comprobante, ticket de acceso guardado y libros anteriores marcados.

-- CreateEnum
CREATE TYPE "ComprobanteOrigin" AS ENUM ('plataforma', 'externo');

-- AlterEnum
ALTER TYPE "EmissionAttemptStatus" ADD VALUE 'SinGuardar';

-- DropIndex
DROP INDEX "comprobantes_tenantId_clientRequestId_key";

-- DropIndex
DROP INDEX "emission_attempts_tenantId_clientRequestId_key";

-- AlterTable
ALTER TABLE "comprobantes" ADD COLUMN     "origin" "ComprobanteOrigin" NOT NULL DEFAULT 'plataforma',
ADD COLUMN     "requiresCreditNote" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "receptorName" DROP NOT NULL,
ALTER COLUMN "receptorFiscalCondition" DROP NOT NULL;

-- AlterTable
ALTER TABLE "emission_attempts" ADD COLUMN     "alertedAt" TIMESTAMP(3),
ADD COLUMN     "caeFchVto" TEXT,
ADD COLUMN     "claimedUntil" TIMESTAMP(3),
ADD COLUMN     "firstNotFoundAt" TIMESTAMP(3),
ADD COLUMN     "inFlightUntil" TIMESTAMP(3),
ADD COLUMN     "paymentId" TEXT,
ADD COLUMN     "sentAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "libro_iva_exports" ADD COLUMN     "legacy" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "arca_access_tickets" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "environment" "ArcaEnvironment" NOT NULL,
    "ticketEncrypted" BYTEA NOT NULL,
    "dekWrapped" BYTEA NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "arca_access_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "arca_access_tickets_tenantId_service_environment_key" ON "arca_access_tickets"("tenantId", "service", "environment");

-- CreateIndex
CREATE UNIQUE INDEX "comprobantes_tenantId_environment_clientRequestId_key" ON "comprobantes"("tenantId", "environment", "clientRequestId");

-- CreateIndex
CREATE INDEX "emission_attempts_paymentId_idx" ON "emission_attempts"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "emission_attempts_tenantId_environment_clientRequestId_key" ON "emission_attempts"("tenantId", "environment", "clientRequestId");

-- AddForeignKey
ALTER TABLE "arca_access_tickets" ADD CONSTRAINT "arca_access_tickets_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Los libros IVA que ya existen son anteriores al cambio: mezclaban emisores (y, desde la migración anterior, su
-- ambiente figura como producción por defecto aunque no se sabe cuál era). Se marcan para no tomarlos por libros de producción.
UPDATE "libro_iva_exports" SET "legacy" = true;
