-- Libro IVA y boletas en el almacén cifrado (ADR-0024): cada libro y cada boleta apuntan al archivo cifrado. La clave y
-- la dirección del libro anterior pasan a ser opcionales: los libros nuevos no las tienen y los viejos las conservan
-- hasta que se migren.
ALTER TABLE "libro_iva_exports" ALTER COLUMN "s3Key" DROP NOT NULL;
ALTER TABLE "libro_iva_exports" ALTER COLUMN "fileUrl" DROP NOT NULL;
ALTER TABLE "libro_iva_exports" ADD COLUMN "fileId" TEXT;
CREATE UNIQUE INDEX "libro_iva_exports_fileId_key" ON "libro_iva_exports"("fileId");
ALTER TABLE "bill_documents" ADD COLUMN "fileId" TEXT;
CREATE UNIQUE INDEX "bill_documents_fileId_key" ON "bill_documents"("fileId");
