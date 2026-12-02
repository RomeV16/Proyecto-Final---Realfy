-- Fotos de propiedades en el almacén cifrado (ADR-0024, S6).
-- Compatible con el código anterior: solo agrega columnas opcionales y deja `url` en blanco para las fotos nuevas.
-- Las filas existentes conservan su dirección y siguen leyéndose; migrarlas es el paso S8.

-- AlterTable
ALTER TABLE "property_media" ADD COLUMN     "fileId" TEXT,
ADD COLUMN     "thumbFileId" TEXT,
ALTER COLUMN "url" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "property_media_fileId_key" ON "property_media"("fileId");

-- CreateIndex
CREATE UNIQUE INDEX "property_media_thumbFileId_key" ON "property_media"("thumbFileId");

-- AddForeignKey
ALTER TABLE "property_media" ADD CONSTRAINT "property_media_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "stored_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "property_media" ADD CONSTRAINT "property_media_thumbFileId_fkey" FOREIGN KEY ("thumbFileId") REFERENCES "stored_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Una foto tiene su dirección anterior o su archivo en el almacén; nunca ninguno de los dos.
ALTER TABLE "property_media" ADD CONSTRAINT "property_media_origen_chk" CHECK ("url" IS NOT NULL OR "fileId" IS NOT NULL);

-- Solo las fotos de propiedades tienen copia pública, y la clave y la fecha de publicación van juntas.
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_copia_publica_chk"
  CHECK (("publicKey" IS NULL AND "publishedAt" IS NULL) OR ("publicKey" IS NOT NULL AND "publishedAt" IS NOT NULL AND "purpose" = 'PropertyPhoto'));
