-- migracion: 20261129051236_testigo_de_clave_maestra
-- Testigo de la clave maestra de datos (ADR-0021). La migración solo crea la tabla: el
-- testigo lo escribe la API al arrancar, con la clave de su ambiente, así que la tabla
-- queda vacía, y su clave primaria es la versión (un testigo por versión).
-- Devuelve filas SOLO si algo salió mal.

SELECT 'la migración dejó testigos escritos' AS problema, count(*)::text AS detalle
FROM "encryption_key_checks"
HAVING count(*) > 0
UNION ALL
SELECT 'la clave primaria no es solo la versión' AS problema, string_agg(a.attname, ',') AS detalle
FROM pg_index i
JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
WHERE i.indrelid = '"encryption_key_checks"'::regclass AND i.indisprimary
HAVING string_agg(a.attname, ',') <> 'version';
