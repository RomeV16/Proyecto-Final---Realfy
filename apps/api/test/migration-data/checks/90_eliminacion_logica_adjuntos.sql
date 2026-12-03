-- migracion: 20261203025228_eliminacion_logica_adjuntos
-- Eliminación lógica de fotos de propiedad y documentos de persona, sin relleno: hasta acá quitar una foto o un
-- documento borraba la fila, así que no hay nada eliminado que marcar. Ninguna fila (las de las semillas anteriores al
-- almacén incluidas) nace con marca de eliminación, y los únicos de `fileId` siguen siendo los únicos de las dos tablas.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'fila con marca de eliminación tras la migración' AS problema, t.tabla || ' ' || t."id" AS detalle
FROM (
  SELECT 'property_media' AS tabla, "id", "deletedAt", "deletedById" FROM "property_media"
  UNION ALL SELECT 'person_documents', "id", "deletedAt", "deletedById" FROM "person_documents"
) t
WHERE t."deletedAt" IS NOT NULL OR t."deletedById" IS NOT NULL

UNION ALL
SELECT 'falta la columna ' || c.col || ' en ' || c.tabla, ''
FROM (VALUES ('property_media', 'deletedAt'), ('property_media', 'deletedById'),
             ('person_documents', 'deletedAt'), ('person_documents', 'deletedById')) AS c(tabla, col)
WHERE NOT EXISTS (
  SELECT 1 FROM information_schema.columns k WHERE k.table_name = c.tabla AND k.column_name = c.col
)

UNION ALL
SELECT 'único inesperado sobre ' || t.relname, i.relname
FROM pg_index ix
JOIN pg_class i ON i.oid = ix.indexrelid
JOIN pg_class t ON t.oid = ix.indrelid
WHERE t.relname IN ('property_media', 'person_documents')
  AND ix.indisunique
  AND NOT ix.indisprimary
  AND i.relname NOT IN ('property_media_fileId_key', 'property_media_thumbFileId_key', 'person_documents_fileId_key');
