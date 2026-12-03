-- Retira las direcciones y claves de los archivos anteriores al almacén cifrado (ADR-0024, S9). Desde acá el archivo de
-- cada fila es su `fileId`: la columna pasa a ser obligatoria donde el archivo es el contenido de la fila (documentos de
-- persona, fotos de propiedades, adjuntos de reclamos y libros de IVA) y se quitan `url`, `thumbnailUrl`, `s3Key`,
-- `fileUrl`, `storageKey` y los `pdfUrl` que nunca se escribieron. El objeto en claro del bucket anterior no se toca: su
-- clave queda en `stored_files.legacyObjectKey` hasta que `ops:purge-legacy-files` lo borre.
--
-- Esta migración NO corre si quedó algo sin migrar: una fila con dirección anterior y sin archivo cifrado listo, o una
-- fila obligatoria sin archivo. La base queda intacta (la migración entera se deshace), PERO Prisma la deja registrada como
-- fallida (P3009) y ningún arranque, tampoco el de la imagen anterior, aplica migraciones hasta resolverlo. Por eso la
-- consulta de la guarda (`prisma/pre-deploy/archivos-anteriores-pendientes.sql`) se corre en solo lectura ANTES de
-- desplegar, y si igual se negó: `prisma migrate resolve --rolled-back <esta carpeta>`, completar `ops:migrate-files
-- --apply` (S8) y redesplegar. Orden completo en docs/operacion-piloto.md.
DO $guarda$
DECLARE
  pendiente record;
  detalle text := '';
BEGIN
  FOR pendiente IN
SELECT tabla, cantidad FROM (
  SELECT 'person_documents' AS tabla, count(*) AS cantidad FROM "person_documents" t
    WHERE t."fileId" IS NULL OR (t."url" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "stored_files" f WHERE f."id" = t."fileId" AND f."status" = 'Listo'))
  UNION ALL SELECT 'property_media', count(*) FROM "property_media" t
    WHERE t."fileId" IS NULL
       OR (t."url" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "stored_files" f WHERE f."id" = t."fileId" AND f."status" = 'Listo'))
       OR (t."thumbnailUrl" IS NOT NULL AND (t."thumbFileId" IS NULL OR NOT EXISTS (SELECT 1 FROM "stored_files" f WHERE f."id" = t."thumbFileId" AND f."status" = 'Listo')))
  UNION ALL SELECT 'ticket_attachments', count(*) FROM "ticket_attachments" t
    WHERE t."fileId" IS NULL
       OR (t."url" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "stored_files" f WHERE f."id" = t."fileId" AND f."status" = 'Listo'))
       OR (t."thumbnailUrl" IS NOT NULL AND (t."thumbFileId" IS NULL OR NOT EXISTS (SELECT 1 FROM "stored_files" f WHERE f."id" = t."thumbFileId" AND f."status" = 'Listo')))
  UNION ALL SELECT 'libro_iva_exports', count(*) FROM "libro_iva_exports" t
    WHERE t."fileId" IS NULL OR ((t."s3Key" IS NOT NULL OR t."fileUrl" IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM "stored_files" f WHERE f."id" = t."fileId" AND f."status" = 'Listo'))
  UNION ALL SELECT 'bill_documents', count(*) FROM "bill_documents" t
    WHERE t."storageKey" IS NOT NULL AND (t."fileId" IS NULL OR NOT EXISTS (SELECT 1 FROM "stored_files" f WHERE f."id" = t."fileId" AND f."status" = 'Listo'))
) pendientes WHERE cantidad > 0 ORDER BY tabla
  LOOP
    detalle := detalle || format(' %s=%s', pendiente.tabla, pendiente.cantidad);
  END LOOP;
  IF detalle <> '' THEN
    RAISE EXCEPTION 'Archivos anteriores sin migrar al almacén cifrado (filas sin archivo listo):%. Corré ops:migrate-files --apply (S8), verificá que no quede nada pendiente, resolvé la migración fallida con prisma migrate resolve --rolled-back y recién después desplegá esta versión.', detalle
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
