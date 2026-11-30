-- migracion: 20261130093700_almacen_de_archivos_cifrados
-- La migración solo agrega: las dos tablas nacen vacías y ninguna otra tabla cambia (los conteos de las
-- verificaciones 02 y 39 no se tocan). Cada restricción se prueba por su comportamiento, no por su nombre: una fila
-- que la viola tiene que fallar con esa restricción, y una fila válida tiene que entrar. Lo que se escribe para
-- probar queda dentro de una transacción que se deshace.
BEGIN;

-- Ejecuta la sentencia y devuelve la restricción que la rechazó ('' si entró, 'otro error' si falló por otra cosa).
CREATE FUNCTION pg_temp.rechazo(sentencia text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  restriccion text;
BEGIN
  EXECUTE sentencia;
  RETURN '';
EXCEPTION
  WHEN check_violation OR unique_violation OR foreign_key_violation THEN
    GET STACKED DIAGNOSTICS restriccion = CONSTRAINT_NAME;
    RETURN restriccion;
  WHEN raise_exception THEN
    RETURN CASE WHEN SQLERRM LIKE '%es de solo inserción%' THEN 'solo inserción' ELSE 'otro error' END;
  WHEN OTHERS THEN
    RETURN 'otro error';
END
$$;

-- La sentencia que inserta una fila de stored_files; cada caso cambia un valor de una fila válida.
CREATE FUNCTION pg_temp.archivo(
  id text, owner_type text DEFAULT 'Person', purpose text DEFAULT 'PersonDocument', data_class text DEFAULT 'Sensible',
  variant text DEFAULT 'Original', parent text DEFAULT NULL, object_key text DEFAULT NULL,
  sha text DEFAULT repeat('a', 64), dek_bytes int DEFAULT 67
) RETURNS text LANGUAGE sql AS $$
  SELECT format(
    'INSERT INTO "stored_files" ("id","tenantId","ownerType","ownerId","purpose","dataClass","variant","parentId",'
    '"objectKey","mimeType","sizeBytes","storedBytes","storedSha256","dekWrapped") '
    'VALUES (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L, 1, 34, %L, decode(repeat(%L, %s), %L))',
    id, 'ensayo-55', owner_type, 'duenio', purpose, data_class, variant, parent,
    COALESCE(object_key, 'v1/ensayo-55/' || id), 'application/pdf', sha, '00', dek_bytes, 'hex')
$$;

-- Las tablas nacen vacías (antes de escribir nada para probar).
SELECT 'tabla nueva con filas', t.tabla
FROM (
  SELECT 'stored_files' AS tabla, (SELECT count(*) FROM "stored_files") AS hay
  UNION ALL SELECT 'sensitive_access_logs', (SELECT count(*) FROM "sensitive_access_logs")
) t
WHERE t.hay <> 0;

INSERT INTO "sensitive_access_logs" ("id", "tenantId", "resource", "actorType", "action", "outcome")
VALUES ('ensayo-55', 'ensayo', 'file', 'System', 'View', 'Granted');

SELECT 'restricción que no rechaza lo que debe', c.caso || ': esperado ' || c.esperado || ', hubo «' || c.hubo || '»'
FROM (
  SELECT 'fila válida' AS caso, '' AS esperado, pg_temp.rechazo(pg_temp.archivo('f-ok')) AS hubo
  UNION ALL SELECT 'sobre de 66 bytes', 'stored_files_dekWrapped_check', pg_temp.rechazo(pg_temp.archivo('f-1', dek_bytes => 66))
  UNION ALL SELECT 'clave de otra fila', 'stored_files_objectKey_check', pg_temp.rechazo(pg_temp.archivo('f-2', object_key => 'v1/ensayo-55/f-ok'))
  UNION ALL SELECT 'clave de otra inmobiliaria', 'stored_files_objectKey_check', pg_temp.rechazo(pg_temp.archivo('f-3', object_key => 'v1/otra/f-3'))
  UNION ALL SELECT 'hash en mayúsculas', 'stored_files_storedSha256_check', pg_temp.rechazo(pg_temp.archivo('f-4', sha => repeat('A', 64)))
  UNION ALL SELECT 'hash corto', 'stored_files_storedSha256_check', pg_temp.rechazo(pg_temp.archivo('f-5', sha => repeat('a', 63)))
  UNION ALL SELECT 'documento de clase B', 'stored_files_purpose_class_check', pg_temp.rechazo(pg_temp.archivo('f-6', data_class => 'Interno'))
  UNION ALL SELECT 'foto de clase A', 'stored_files_purpose_class_check', pg_temp.rechazo(pg_temp.archivo('f-7', owner_type => 'Property', purpose => 'PropertyPhoto'))
  UNION ALL SELECT 'documento de un reclamo', 'stored_files_purpose_owner_check', pg_temp.rechazo(pg_temp.archivo('f-8', owner_type => 'Ticket'))
  UNION ALL SELECT 'miniatura sin original', 'stored_files_variant_parent_check', pg_temp.rechazo(pg_temp.archivo('f-9', variant => 'Miniatura'))
  UNION ALL SELECT 'original con padre', 'stored_files_variant_parent_check', pg_temp.rechazo(pg_temp.archivo('f-10', parent => 'f-ok'))
  UNION ALL SELECT 'padre que no existe', 'stored_files_parentId_fkey', pg_temp.rechazo(pg_temp.archivo('f-11', variant => 'Miniatura', parent => 'no-existe'))
) c
WHERE c.hubo <> c.esperado

UNION ALL
SELECT 'clave foránea de la miniatura sin RESTRICT', ''
WHERE NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stored_files_parentId_fkey' AND confdeltype = 'r')

UNION ALL
SELECT 'valores de un tipo distintos de los esperados', e.tipo
FROM (VALUES
  ('FileClass', 'Sensible,Interno'),
  ('FileOwnerType', 'Person,Contract,Property,Ticket,Tenant,BillDocument'),
  ('FilePurpose', 'PersonDocument,ContractDocument,PropertyPhoto,TicketPhoto,LibroIva,BillPdf'),
  ('FileVariant', 'Original,Miniatura'),
  ('FileStatus', 'Pendiente,Listo'),
  ('PortalAudience', 'Inquilino,Propietario')
) e(tipo, valores)
WHERE e.valores IS DISTINCT FROM (
  SELECT string_agg(en.enumlabel, ',' ORDER BY en.enumsortorder)
  FROM pg_enum en JOIN pg_type ty ON ty.oid = en.enumtypid WHERE ty.typname = e.tipo
)

UNION ALL
SELECT 'falta el índice', i.nombre
FROM (VALUES
  ('stored_files_parentId_key'),
  ('stored_files_tenantId_ownerType_ownerId_idx'),
  ('sensitive_access_logs_tenantId_actorId_createdAt_idx'),
  ('sensitive_access_logs_tenantId_subjectId_idx')
) i(nombre)
WHERE NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = i.nombre)

UNION ALL
SELECT 'falta el disparador', d.nombre
FROM (VALUES ('sensitive_access_logs_no_update'), ('sensitive_access_logs_no_truncate')) d(nombre)
WHERE NOT EXISTS (
  SELECT 1 FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid
  WHERE c.relname = 'sensitive_access_logs' AND g.tgname = d.nombre AND NOT g.tgisinternal AND g.tgenabled <> 'D'
)

UNION ALL
SELECT 'el registro acepta UPDATE', ''
WHERE pg_temp.rechazo($$UPDATE "sensitive_access_logs" SET "outcome" = 'Denied' WHERE "id" = 'ensayo-55'$$) <> 'solo inserción'

UNION ALL
SELECT 'el registro acepta DELETE', ''
WHERE pg_temp.rechazo($$DELETE FROM "sensitive_access_logs" WHERE "id" = 'ensayo-55'$$) <> 'solo inserción';

-- Aparte: TRUNCATE no se puede probar en una sentencia que además lee la tabla.
SELECT 'el registro acepta TRUNCATE', ''
WHERE pg_temp.rechazo($$TRUNCATE "sensitive_access_logs"$$) <> 'solo inserción';

ROLLBACK;
