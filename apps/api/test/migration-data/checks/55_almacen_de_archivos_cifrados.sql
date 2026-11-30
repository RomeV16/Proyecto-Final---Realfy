-- migracion: 20261130093700_almacen_de_archivos_cifrados
-- La migración solo agrega: las dos tablas nacen vacías, con sus restricciones y los disparadores de solo inserción,
-- y ninguna otra tabla cambia (los conteos de las verificaciones 02 y 39 no se tocan).
-- Lo que se escribe para probar los disparadores queda dentro de una transacción que se deshace.
BEGIN;

CREATE FUNCTION pg_temp.rechaza(sentencia text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sentencia;
  RETURN false;
EXCEPTION WHEN raise_exception THEN
  RETURN SQLERRM LIKE '%es de solo inserción%';
END
$$;

INSERT INTO "sensitive_access_logs" ("id", "tenantId", "resource", "actorType", "action", "outcome")
VALUES ('ensayo-55', 'ensayo', 'file', 'System', 'View', 'Granted');

SELECT 'tabla nueva con filas', t.tabla
FROM (
  SELECT 'stored_files' AS tabla, (SELECT count(*) FROM "stored_files") AS hay
  UNION ALL SELECT 'sensitive_access_logs (sin la de prueba)', (SELECT count(*) - 1 FROM "sensitive_access_logs")
) t
WHERE t.hay <> 0

UNION ALL
SELECT 'falta el disparador', d.nombre
FROM (VALUES ('sensitive_access_logs_no_update'), ('sensitive_access_logs_no_truncate')) d(nombre)
WHERE NOT EXISTS (
  SELECT 1 FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid
  WHERE c.relname = 'sensitive_access_logs' AND g.tgname = d.nombre AND NOT g.tgisinternal AND g.tgenabled <> 'D'
)

UNION ALL
SELECT 'falta la restricción', r.nombre
FROM (VALUES ('stored_files_objectKey_check'), ('stored_files_dekWrapped_check'), ('stored_files_storedSha256_check')) r(nombre)
WHERE NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = r.nombre AND contype = 'c')

UNION ALL
SELECT 'el registro acepta UPDATE', ''
WHERE NOT pg_temp.rechaza($$UPDATE "sensitive_access_logs" SET "outcome" = 'Denied' WHERE "id" = 'ensayo-55'$$)

UNION ALL
SELECT 'el registro acepta DELETE', ''
WHERE NOT pg_temp.rechaza($$DELETE FROM "sensitive_access_logs" WHERE "id" = 'ensayo-55'$$)

UNION ALL
SELECT 'stored_files acepta una clave de objeto ajena', ''
WHERE NOT EXISTS (
  SELECT 1 FROM pg_constraint
  WHERE conname = 'stored_files_objectKey_check'
    AND pg_get_constraintdef(oid) LIKE '%v1/%tenantId%id%'
);

-- Aparte: TRUNCATE no se puede probar en una sentencia que además lee la tabla.
SELECT 'el registro acepta TRUNCATE', ''
WHERE NOT pg_temp.rechaza($$TRUNCATE "sensitive_access_logs"$$);

ROLLBACK;
