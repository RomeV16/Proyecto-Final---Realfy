-- Filas con archivos anteriores al almacén cifrado que todavía no están migradas, tabla por tabla (ADR-0024, S9).
-- Es la MISMA consulta que usa la guarda de la migración `retira_urls_de_archivos`: se corre en solo lectura contra la base
-- ANTES de desplegar esa versión (`psql "$DATABASE_URL" -f archivos-anteriores-pendientes.sql`) y tiene que dar cero filas.
-- Una prueba (CP-4841) comprueba que el texto de la consulta es idéntico en los dos lugares.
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
) pendientes WHERE cantidad > 0 ORDER BY tabla;
