-- migracion: 20261201224300_documentos_de_persona_con_tipo
-- Los documentos de persona anteriores al almacén quedan como estaban: mismo nombre, misma `url` y mismo tamaño, tipo
-- `Otro`, sin archivo vinculado. La `url` admite nulo (lo que se sube desde ahora no la lleva), el vínculo al archivo
-- es único y apunta a `stored_files`, y ninguna fila queda sin archivo y sin `url` a la vez.
SELECT 'documento anterior cambiado' AS problema, e.id AS detalle
FROM (VALUES
  ('doc-ens-1', 'dni-ficticio.jpg',    'image/jpeg',      2048),
  ('doc-ens-2', 'recibo-ficticio.pdf', 'application/pdf', 10240),
  ('doc-ens-3', 'garantia-ficticia.pdf', 'application/pdf', NULL)
) AS e(id, nombre, tipo, tamano)
LEFT JOIN "person_documents" d ON d."id" = e.id
WHERE d."id" IS NULL
   OR d."fileName" <> e.nombre
   OR d."mimeType" <> e.tipo
   OR d."sizeBytes" IS DISTINCT FROM e.tamano
   OR d."url" IS NULL
   OR d."url" NOT LIKE 'http://almacen.ejemplo.invalid/realfy-media/tenant-a/persons/%'
   OR d."kind" <> 'Otro'
   OR d."fileId" IS NOT NULL

UNION ALL
SELECT 'cantidad de documentos', count(*)::text
FROM "person_documents"
HAVING count(*) <> 3

UNION ALL
SELECT 'documento sin archivo ni url', d."id"
FROM "person_documents" d
WHERE d."fileId" IS NULL AND d."url" IS NULL

UNION ALL
SELECT 'enumerado de tipos incompleto', count(*)::text
FROM unnest(enum_range(NULL::"PersonDocumentKind"))
HAVING count(*) <> 8

UNION ALL
-- La url ya no es obligatoria.
SELECT 'url sigue siendo obligatoria', c.column_name
FROM information_schema.columns c
WHERE c.table_name = 'person_documents' AND c.column_name = 'url' AND c.is_nullable = 'NO'

UNION ALL
-- El vínculo al archivo es único y con clave foránea.
SELECT 'falta el índice único del archivo', 'person_documents_fileId_key'
WHERE NOT EXISTS (SELECT 1 FROM pg_indexes WHERE tablename = 'person_documents' AND indexname = 'person_documents_fileId_key')

UNION ALL
SELECT 'falta la clave foránea al archivo', 'person_documents_fileId_fkey'
WHERE NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'person_documents_fileId_fkey' AND contype = 'f')
;
