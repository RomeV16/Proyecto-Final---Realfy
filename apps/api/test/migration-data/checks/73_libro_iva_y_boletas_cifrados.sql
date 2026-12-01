-- migracion: 20261201145259_libro_iva_y_boletas_cifrados
-- Libro IVA y boletas en el almacén cifrado: la clave y la dirección del libro pasan a ser opcionales, y el libro y el
-- documento de boleta suman `fileId`, único, sin tocar nada existente (todo conserva su clave y queda sin archivo
-- cifrado: lo mueve la migración de archivos, S8). Devuelve filas SOLO si algo salió mal.

SELECT 'columna con otra nulabilidad' AS problema, c.table_name || '.' || c.column_name AS detalle
FROM information_schema.columns c
WHERE (c.table_name = 'libro_iva_exports' AND c.column_name IN ('s3Key', 'fileUrl', 'fileId') AND c.is_nullable <> 'YES')
   OR (c.table_name = 'bill_documents' AND c.column_name IN ('storageKey', 'fileId') AND c.is_nullable <> 'YES')

UNION ALL
SELECT 'columna que falta', x.tabla || '.' || x.nombre
FROM (VALUES ('libro_iva_exports', 's3Key'), ('libro_iva_exports', 'fileUrl'), ('libro_iva_exports', 'fileId'),
             ('bill_documents', 'storageKey'), ('bill_documents', 'fileId')) AS x(tabla, nombre)
WHERE NOT EXISTS (
  SELECT 1 FROM information_schema.columns c WHERE c.table_name = x.tabla AND c.column_name = x.nombre
)

UNION ALL
SELECT 'índice único que falta', x.nombre
FROM (VALUES ('libro_iva_exports_fileId_key'), ('bill_documents_fileId_key')) AS x(nombre)
WHERE NOT EXISTS (SELECT 1 FROM pg_indexes i WHERE i.indexname = x.nombre AND i.indexdef LIKE 'CREATE UNIQUE INDEX%')

UNION ALL
SELECT 'libro existente tocado por la migración', l."id"
FROM "libro_iva_exports" l
WHERE l."fileId" IS NOT NULL OR l."s3Key" IS NULL

UNION ALL
SELECT 'documento de boleta existente con archivo cifrado', d."id"
FROM "bill_documents" d
WHERE d."fileId" IS NOT NULL
