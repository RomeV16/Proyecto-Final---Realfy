-- CreateEnum
CREATE TYPE "ArcaEnvironment" AS ENUM ('simulado', 'homologacion', 'produccion');

-- CreateEnum
CREATE TYPE "EmissionAttemptStatus" AS ENUM ('EnCurso', 'Autorizado', 'Liberado');

-- DropIndex
DROP INDEX "comprobantes_tenantId_issuerId_puntoDeVenta_cbteTipo_numero_key";

-- DropIndex
DROP INDEX "libro_iva_exports_tenantId_period_key";

-- AlterTable
ALTER TABLE "arca_certificates" ADD COLUMN     "keyDekWrapped" BYTEA;

-- AlterTable
ALTER TABLE "comprobantes" ADD COLUMN     "cbteFch" DATE,
ADD COLUMN     "environment" "ArcaEnvironment",
ADD COLUMN     "issuerAddress" TEXT,
ADD COLUMN     "issuerCuit" TEXT,
ADD COLUMN     "issuerFiscalCondition" "FiscalCondition",
ADD COLUMN     "issuerIibb" TEXT,
ADD COLUMN     "issuerName" TEXT,
ADD COLUMN     "items" JSONB;

-- Relleno de los comprobantes que ya existen.
-- cbteFch: el día de emisión en hora de Argentina (hasta ahora el comprobante usaba la fecha de emisión).
UPDATE "comprobantes"
SET "cbteFch" = (("emittedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Argentina/Buenos_Aires')::date;

-- environment: simulado si su CAE es el que devuelve el simulador; si no, según el certificado vigente de su
-- inmobiliaria (producción o homologación); sin certificado no pudo emitirse contra ARCA y se marca simulado.
UPDATE "comprobantes" c
SET "environment" = (CASE
  WHEN c."cae" = '12345678901234' THEN 'simulado'
  WHEN EXISTS (SELECT 1 FROM "arca_certificates" k WHERE k."tenantId" = c."tenantId" AND k."isProduction") THEN 'produccion'
  WHEN EXISTS (SELECT 1 FROM "arca_certificates" k WHERE k."tenantId" = c."tenantId") THEN 'homologacion'
  ELSE 'simulado'
END)::"ArcaEnvironment";

-- Copia de los datos del emisor tal como están hoy.
UPDATE "comprobantes" c
SET "issuerCuit" = i."cuit",
    "issuerName" = i."businessName",
    "issuerFiscalCondition" = i."fiscalCondition",
    "issuerAddress" = i."businessAddress",
    "issuerIibb" = i."ingresosBrutos"
FROM "arca_issuers" i
WHERE i."id" = c."issuerId";

ALTER TABLE "comprobantes" ALTER COLUMN "cbteFch" SET NOT NULL;
ALTER TABLE "comprobantes" ALTER COLUMN "environment" SET NOT NULL;

-- AlterTable
ALTER TABLE "libro_iva_exports" ADD COLUMN     "environment" "ArcaEnvironment" NOT NULL DEFAULT 'produccion',
ADD COLUMN     "issuerId" TEXT,
ADD COLUMN     "presentedAt" TIMESTAMP(3),
ADD COLUMN     "presentedById" TEXT,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "emission_attempts" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "issuerId" TEXT NOT NULL,
    "clientRequestId" TEXT NOT NULL,
    "puntoDeVenta" INTEGER NOT NULL,
    "cbteTipo" INTEGER NOT NULL,
    "environment" "ArcaEnvironment" NOT NULL,
    "numero" INTEGER,
    "requestHash" TEXT NOT NULL,
    "status" "EmissionAttemptStatus" NOT NULL DEFAULT 'EnCurso',
    "payload" JSONB NOT NULL,
    "originalComprobanteId" TEXT,
    "impTotal" DECIMAL(15,2) NOT NULL,
    "cae" TEXT,
    "comprobanteId" TEXT,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "emission_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "emission_attempts_comprobanteId_key" ON "emission_attempts"("comprobanteId");

-- CreateIndex
CREATE INDEX "emission_attempts_status_updatedAt_idx" ON "emission_attempts"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "emission_attempts_originalComprobanteId_idx" ON "emission_attempts"("originalComprobanteId");

-- CreateIndex
CREATE UNIQUE INDEX "emission_attempts_tenantId_clientRequestId_key" ON "emission_attempts"("tenantId", "clientRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "emission_attempts_tenantId_issuerId_puntoDeVenta_cbteTipo_e_key" ON "emission_attempts"("tenantId", "issuerId", "puntoDeVenta", "cbteTipo", "environment", "numero");

-- CreateIndex
CREATE UNIQUE INDEX "comprobantes_tenantId_issuerId_puntoDeVenta_cbteTipo_enviro_key" ON "comprobantes"("tenantId", "issuerId", "puntoDeVenta", "cbteTipo", "environment", "numero");

-- CreateIndex
CREATE UNIQUE INDEX "libro_iva_exports_tenantId_issuerId_period_environment_vers_key" ON "libro_iva_exports"("tenantId", "issuerId", "period", "environment", "version");

-- AddForeignKey
ALTER TABLE "libro_iva_exports" ADD CONSTRAINT "libro_iva_exports_issuerId_fkey" FOREIGN KEY ("issuerId") REFERENCES "arca_issuers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emission_attempts" ADD CONSTRAINT "emission_attempts_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emission_attempts" ADD CONSTRAINT "emission_attempts_issuerId_fkey" FOREIGN KEY ("issuerId") REFERENCES "arca_issuers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

