-- Almacén de archivos cifrados (ADR-0024): la tabla de los objetos del almacenamiento privado y el registro de
-- accesos de solo inserción. Solo agrega: tipos, dos tablas nuevas, restricciones y disparadores. Ninguna fila
-- existente cambia, así que el código anterior sigue funcionando si esta migración se aplica antes de que el
-- código nuevo pase el chequeo de salud.

-- CreateEnum
CREATE TYPE "FileClass" AS ENUM ('Sensible', 'Interno');

-- CreateEnum
CREATE TYPE "FileOwnerType" AS ENUM ('Person', 'Contract', 'Property', 'Ticket', 'Tenant', 'BillDocument');

-- CreateEnum
CREATE TYPE "FilePurpose" AS ENUM ('PersonDocument', 'ContractDocument', 'PropertyPhoto', 'TicketPhoto', 'LibroIva', 'BillPdf');

-- CreateEnum
CREATE TYPE "FileVariant" AS ENUM ('Original', 'Miniatura');

-- CreateEnum
CREATE TYPE "FileStatus" AS ENUM ('Pendiente', 'Listo');

-- CreateEnum
CREATE TYPE "PortalAudience" AS ENUM ('Inquilino', 'Propietario');

-- CreateTable
CREATE TABLE "stored_files" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "ownerType" "FileOwnerType" NOT NULL,
    "ownerId" TEXT NOT NULL,
    "purpose" "FilePurpose" NOT NULL,
    "dataClass" "FileClass" NOT NULL,
    "variant" "FileVariant" NOT NULL DEFAULT 'Original',
    "parentId" TEXT,
    "status" "FileStatus" NOT NULL DEFAULT 'Listo',
    "objectKey" TEXT NOT NULL,
    "legacyObjectKey" TEXT,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storedBytes" INTEGER NOT NULL,
    "storedSha256" TEXT NOT NULL,
    "dekWrapped" BYTEA NOT NULL,
    "nameEnc" BYTEA,
    "width" INTEGER,
    "height" INTEGER,
    "sharedWith" "PortalAudience"[] DEFAULT ARRAY[]::"PortalAudience"[],
    "publicKey" TEXT,
    "publishedAt" TIMESTAMP(3),
    "uploadedById" TEXT,
    "uploadedByPersonId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),
    "deletedById" TEXT,

    CONSTRAINT "stored_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sensitive_access_logs" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "resource" TEXT NOT NULL,
    "subjectId" TEXT,
    "actorType" TEXT NOT NULL,
    "actorId" TEXT,
    "actorRole" TEXT,
    "action" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "reason" TEXT,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sensitive_access_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stored_files_objectKey_key" ON "stored_files"("objectKey");

-- CreateIndex
CREATE UNIQUE INDEX "stored_files_legacyObjectKey_key" ON "stored_files"("legacyObjectKey");

-- CreateIndex
CREATE UNIQUE INDEX "stored_files_publicKey_key" ON "stored_files"("publicKey");

-- CreateIndex
CREATE INDEX "stored_files_tenantId_ownerType_ownerId_idx" ON "stored_files"("tenantId", "ownerType", "ownerId");

-- CreateIndex
CREATE INDEX "stored_files_tenantId_purpose_idx" ON "stored_files"("tenantId", "purpose");

-- CreateIndex
CREATE UNIQUE INDEX "stored_files_parentId_key" ON "stored_files"("parentId");

-- CreateIndex
CREATE INDEX "sensitive_access_logs_tenantId_createdAt_idx" ON "sensitive_access_logs"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "sensitive_access_logs_tenantId_subjectId_idx" ON "sensitive_access_logs"("tenantId", "subjectId");

-- CreateIndex
CREATE INDEX "sensitive_access_logs_tenantId_actorId_createdAt_idx" ON "sensitive_access_logs"("tenantId", "actorId", "createdAt");

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "stored_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Restricciones que Prisma no describe (no generan deriva): la clave del objeto es siempre la de su propia fila y
-- su inmobiliaria, el sobre tiene el largo fijo del formato 1 y el hash es un SHA-256 en hexadecimal.
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_objectKey_check"
  CHECK ("objectKey" = 'v1/' || "tenantId" || '/' || "id");
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_dekWrapped_check"
  CHECK (octet_length("dekWrapped") = 67);
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_storedSha256_check"
  CHECK ("storedSha256" ~ '^[0-9a-f]{64}$');

-- La clase y el tipo de dueño los fija el propósito (como `PURPOSE_RULES` en el código): con escritura en la base no se
-- puede sacar un documento de su clase. Una miniatura tiene siempre un original, un original nunca tiene padre, y el
-- índice único de "parentId" deja a lo sumo una miniatura por original. Un propósito que se sume al tipo sin su dueño
-- acá no se puede guardar (el CASE da NULL y COALESCE lo vuelve falso).
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_purpose_class_check"
  CHECK (("purpose" IN ('PersonDocument', 'ContractDocument')) = ("dataClass" = 'Sensible'));
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_purpose_owner_check"
  CHECK (COALESCE("ownerType" = CASE "purpose"
    WHEN 'PersonDocument' THEN 'Person'::"FileOwnerType"
    WHEN 'ContractDocument' THEN 'Contract'::"FileOwnerType"
    WHEN 'PropertyPhoto' THEN 'Property'::"FileOwnerType"
    WHEN 'TicketPhoto' THEN 'Ticket'::"FileOwnerType"
    WHEN 'LibroIva' THEN 'Tenant'::"FileOwnerType"
    WHEN 'BillPdf' THEN 'BillDocument'::"FileOwnerType"
  END, false));
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_variant_parent_check"
  CHECK (("variant" = 'Miniatura') = ("parentId" IS NOT NULL));

-- Registro de solo inserción: la base rechaza cambiar o borrar una fila, y vaciar la tabla. El dueño de la base
-- puede quitar el disparador; por eso el registro también sale del proveedor (docs/despliegue.md).
CREATE FUNCTION realfy_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% es de solo inserción', TG_TABLE_NAME;
END
$$;

CREATE TRIGGER sensitive_access_logs_no_update BEFORE UPDATE OR DELETE ON "sensitive_access_logs"
  FOR EACH ROW EXECUTE FUNCTION realfy_append_only();
CREATE TRIGGER sensitive_access_logs_no_truncate BEFORE TRUNCATE ON "sensitive_access_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION realfy_append_only();
