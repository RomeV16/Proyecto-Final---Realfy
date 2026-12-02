-- Documentos de persona sobre el almacén de archivos cifrados (ADR-0024): tipo de documento, vínculo al archivo
-- guardado y `url` opcional. Solo agrega: el código anterior sigue funcionando con las filas que ya existen, que
-- quedan en `Otro` y sin archivo hasta que las migre el procedimiento de S8.

CREATE TYPE "PersonDocumentKind" AS ENUM ('DniFrente', 'DniDorso', 'Pasaporte', 'ConstanciaCuil', 'ComprobanteIngresos', 'Garantia', 'ContratoFirmado', 'Otro');

ALTER TABLE "person_documents"
  ADD COLUMN "kind" "PersonDocumentKind" NOT NULL DEFAULT 'Otro',
  ADD COLUMN "fileId" TEXT,
  ALTER COLUMN "url" DROP NOT NULL;

CREATE UNIQUE INDEX "person_documents_fileId_key" ON "person_documents"("fileId");

ALTER TABLE "person_documents" ADD CONSTRAINT "person_documents_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "stored_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
