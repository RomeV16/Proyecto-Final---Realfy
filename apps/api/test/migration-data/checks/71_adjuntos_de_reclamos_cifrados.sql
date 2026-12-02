-- migracion: 20261202073500_adjuntos_de_reclamos_cifrados
-- Adjuntos de reclamos en el almacén cifrado: la dirección anterior pasa a ser opcional y aparecen `fileId` y
-- `thumbFileId`, únicos, sin tocar ningún adjunto existente (todos conservan su dirección y quedan sin archivo cifrado).
-- Devuelve filas SOLO si algo salió mal.

SELECT 'columna con otra nulabilidad' AS problema, c.column_name AS detalle
FROM information_schema.columns c
WHERE c.table_name = 'ticket_attachments'
  AND ((c.column_name = 'url' AND c.is_nullable <> 'YES')
    OR (c.column_name IN ('fileId', 'thumbFileId') AND c.is_nullable <> 'YES'))

UNION ALL
SELECT 'columna que falta', x.nombre
FROM (VALUES ('url'), ('fileId'), ('thumbFileId')) AS x(nombre)
WHERE NOT EXISTS (
  SELECT 1 FROM information_schema.columns c WHERE c.table_name = 'ticket_attachments' AND c.column_name = x.nombre
)

UNION ALL
SELECT 'índice único que falta', x.nombre
FROM (VALUES ('ticket_attachments_fileId_key'), ('ticket_attachments_thumbFileId_key')) AS x(nombre)
WHERE NOT EXISTS (SELECT 1 FROM pg_indexes i WHERE i.tablename = 'ticket_attachments' AND i.indexname = x.nombre)

UNION ALL
SELECT 'adjunto existente tocado por la migración', a."id"
FROM "ticket_attachments" a
WHERE a."fileId" IS NOT NULL OR a."thumbFileId" IS NOT NULL OR a."url" IS NULL
