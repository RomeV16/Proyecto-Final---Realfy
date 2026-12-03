-- migracion: 20261203035413_alta_unica_datos_enviados_y_avisos
-- Los interesados y las filas de importación que ya existían no cambian: las columnas nuevas quedan en NULL y nada se pierde.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'columna faltante' AS problema, c.col AS detalle
FROM (VALUES ('leads', 'submittedName'), ('leads', 'submittedPhone'), ('import_row_logs', 'notices')) AS c(tbl, col)
WHERE NOT EXISTS (
  SELECT 1 FROM information_schema.columns i
  WHERE i.table_name = c.tbl AND i.column_name = c.col
)

UNION ALL
SELECT 'interesado con datos enviados sin que nadie los enviara', "id"
FROM "leads"
WHERE "submittedName" IS NOT NULL OR "submittedPhone" IS NOT NULL

UNION ALL
SELECT 'fila de importación con avisos antes de que existieran', "id"
FROM "import_row_logs"
WHERE "notices" IS NOT NULL;
