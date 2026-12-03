-- migracion: 20261203040500_retira_urls_de_archivos
-- La migración que retira las direcciones y claves de los archivos anteriores al almacén cifrado: las columnas ya no
-- existen, `fileId` es obligatorio donde el archivo es el contenido de la fila, ninguna fila se perdió y la clave del
-- original en claro quedó en `stored_files.legacyObjectKey` para la purga. Devuelve filas SOLO si algo salió mal. Lo que se
-- escribe para probar queda dentro de una transacción que se deshace.
BEGIN;

CREATE FUNCTION pg_temp.rechazo(sentencia text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  restriccion text;
BEGIN
  EXECUTE sentencia;
  RETURN '';
EXCEPTION
  WHEN not_null_violation THEN
    GET STACKED DIAGNOSTICS restriccion = COLUMN_NAME;
    RETURN 'nulo:' || restriccion;
  WHEN OTHERS THEN
    RETURN 'otro error';
END
$$;

SELECT 'columna que debía haberse retirado', c.table_name || '.' || c.column_name
FROM information_schema.columns c
WHERE c.table_schema = 'public' AND (
     (c.table_name = 'person_documents' AND c.column_name = 'url')
  OR (c.table_name IN ('property_media', 'ticket_attachments') AND c.column_name IN ('url', 'thumbnailUrl'))
  OR (c.table_name = 'libro_iva_exports' AND c.column_name IN ('s3Key', 'fileUrl'))
  OR (c.table_name = 'bill_documents' AND c.column_name = 'storageKey')
  OR (c.table_name IN ('liquidaciones', 'owner_statements', 'owner_rendiciones', 'comprobantes') AND c.column_name = 'pdfUrl')
)

UNION ALL
-- `fileId` obligatorio donde corresponde; en las boletas sigue siendo opcional (un mensaje puede no traer adjunto).
SELECT 'fileId con la obligatoriedad equivocada', c.table_name || ' (anulable: ' || c.is_nullable || ')'
FROM information_schema.columns c
WHERE c.table_schema = 'public' AND c.column_name = 'fileId' AND (
     (c.table_name IN ('person_documents', 'property_media', 'ticket_attachments', 'libro_iva_exports') AND c.is_nullable <> 'NO')
  OR (c.table_name = 'bill_documents' AND c.is_nullable <> 'YES')
)

UNION ALL
-- La miniatura de una foto o adjunto sigue siendo opcional (solo las imágenes la tienen).
SELECT 'thumbFileId obligatorio', c.table_name
FROM information_schema.columns c
WHERE c.table_schema = 'public' AND c.column_name = 'thumbFileId' AND c.table_name IN ('property_media', 'ticket_attachments') AND c.is_nullable <> 'YES'

UNION ALL
-- Ninguna fila se perdió (las que sembró seed-zzz-archivos-migrados-por-s8.sql más las de las semillas anteriores).
SELECT 'conteo inesperado', t.tabla || ': esperado ' || t.esperado || ', hay ' || t.hay
FROM (
  SELECT 'person_documents' AS tabla, 3 AS esperado, (SELECT count(*) FROM "person_documents") AS hay
  UNION ALL SELECT 'property_media', 2, (SELECT count(*) FROM "property_media")
  UNION ALL SELECT 'libro_iva_exports', 1, (SELECT count(*) FROM "libro_iva_exports")
) t
WHERE t.esperado <> t.hay

UNION ALL
-- La clave del original en claro se conserva para la purga: una por cada archivo original que migró S8.
SELECT 'claves de origen que no se conservaron', 'esperadas 6, hay ' || count(*)
FROM "stored_files" WHERE "legacyObjectKey" IS NOT NULL
HAVING count(*) <> 6

UNION ALL
SELECT 'clave de origen con la forma de una dirección', "id"
FROM "stored_files" WHERE "legacyObjectKey" ~ '^[a-z]+://'

UNION ALL
-- Las filas siguen enlazadas a su archivo y la miniatura de cada foto conserva su original.
SELECT 'foto sin archivo o sin su miniatura', m."id"
FROM "property_media" m
LEFT JOIN "stored_files" f ON f."id" = m."fileId"
LEFT JOIN "stored_files" t ON t."id" = m."thumbFileId"
WHERE f."id" IS NULL OR t."parentId" IS DISTINCT FROM f."id"

UNION ALL
SELECT 'documento sin archivo de la misma persona', d."id"
FROM "person_documents" d
LEFT JOIN "stored_files" f ON f."id" = d."fileId"
WHERE f."id" IS NULL OR f."ownerId" <> d."personId" OR f."tenantId" <> d."tenantId";

-- Una fila nueva sin archivo se rechaza por el `NOT NULL`, no por ningún otro motivo.
SELECT 'restricción que no rechaza lo que debe', c.caso || ': esperado «' || c.esperado || '», hubo «' || c.hubo || '»'
FROM (
  SELECT 'documento de persona sin archivo' AS caso, 'nulo:fileId' AS esperado,
         pg_temp.rechazo('INSERT INTO "person_documents" ("id","personId","tenantId","fileName","mimeType") VALUES (''pd-93'', ''p01'', ''tenant-a'', '''', ''image/jpeg'')') AS hubo
  UNION ALL SELECT 'foto sin archivo', 'nulo:fileId',
         pg_temp.rechazo('INSERT INTO "property_media" ("id","propertyId","mimeType","sortOrder","isPrimary","tenantId") VALUES (''pm-93'', ''prop-1'', ''image/jpeg'', 9, false, ''tenant-a'')')
  UNION ALL SELECT 'libro de IVA sin archivo', 'nulo:fileId',
         pg_temp.rechazo('INSERT INTO "libro_iva_exports" ("id","tenantId","period","rowCount") VALUES (''li-93'', ''tenant-a'', ''2026-09'', 0)')
) c
WHERE c.hubo <> c.esperado;

ROLLBACK;
