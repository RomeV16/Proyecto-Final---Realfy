-- Retira las direcciones y claves de los archivos anteriores al almacén cifrado (ADR-0024, S9). Desde acá el archivo de
-- cada fila es su `fileId`: la columna pasa a ser obligatoria donde el archivo es el contenido de la fila (documentos de
-- persona, fotos de propiedades, adjuntos de reclamos y libros de IVA) y se quitan `url`, `thumbnailUrl`, `s3Key`,
-- `fileUrl`, `storageKey` y los `pdfUrl` que nunca se escribieron. El objeto en claro del bucket anterior no se toca: su
-- clave queda en `stored_files.legacyObjectKey` hasta que `ops:purge-legacy-files` lo borre.
--
-- Esta migración NO corre si quedó algo sin migrar: una fila con dirección anterior y sin archivo cifrado, o una fila
-- obligatoria sin archivo. Se corrige corriendo `ops:migrate-files --apply` de la versión anterior (S8), verificando y
-- recién después desplegando esta versión. No se pierde nada: la migración entera se deshace.
DO $guarda$
DECLARE
  pendiente record;
  detalle text := '';
BEGIN
  FOR pendiente IN
    SELECT 'person_documents' AS tabla, count(*) AS cantidad FROM "person_documents" WHERE "fileId" IS NULL
    UNION ALL SELECT 'property_media', count(*) FROM "property_media" WHERE "fileId" IS NULL OR ("thumbnailUrl" IS NOT NULL AND "thumbFileId" IS NULL)
    UNION ALL SELECT 'ticket_attachments', count(*) FROM "ticket_attachments" WHERE "fileId" IS NULL OR ("thumbnailUrl" IS NOT NULL AND "thumbFileId" IS NULL)
    UNION ALL SELECT 'libro_iva_exports', count(*) FROM "libro_iva_exports" WHERE "fileId" IS NULL
    UNION ALL SELECT 'bill_documents', count(*) FROM "bill_documents" WHERE "storageKey" IS NOT NULL AND "fileId" IS NULL
  LOOP
    IF pendiente.cantidad > 0 THEN
      detalle := detalle || format(' %s=%s', pendiente.tabla, pendiente.cantidad);
    END IF;
  END LOOP;
  IF detalle <> '' THEN
    RAISE EXCEPTION 'Archivos anteriores sin migrar al almacén cifrado (filas sin fileId):%. Corré ops:migrate-files --apply (S8), verificá que no quede nada pendiente y recién después desplegá esta versión.', detalle
      USING ERRCODE = 'P0001';
  END IF;
END
$guarda$;

-- AlterTable
ALTER TABLE "person_documents" DROP COLUMN "url", ALTER COLUMN "fileId" SET NOT NULL;

-- AlterTable
ALTER TABLE "property_media" DROP COLUMN "url", DROP COLUMN "thumbnailUrl", ALTER COLUMN "fileId" SET NOT NULL;

-- AlterTable
ALTER TABLE "ticket_attachments" DROP COLUMN "url", DROP COLUMN "thumbnailUrl", ALTER COLUMN "fileId" SET NOT NULL;

-- AlterTable
ALTER TABLE "libro_iva_exports" DROP COLUMN "s3Key", DROP COLUMN "fileUrl", ALTER COLUMN "fileId" SET NOT NULL;

-- AlterTable
ALTER TABLE "bill_documents" DROP COLUMN "storageKey";

-- AlterTable
ALTER TABLE "liquidaciones" DROP COLUMN "pdfUrl";

-- AlterTable
ALTER TABLE "owner_statements" DROP COLUMN "pdfUrl";

-- AlterTable
ALTER TABLE "owner_rendiciones" DROP COLUMN "pdfUrl";

-- AlterTable
ALTER TABLE "comprobantes" DROP COLUMN "pdfUrl";
