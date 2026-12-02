-- migracion: 20261202012200_fotos_de_propiedades_cifradas
-- La migración solo agrega columnas opcionales y restricciones a `property_media` y `stored_files`: las fotos que ya
-- había (con su dirección directa y sin archivo) quedan como estaban y siguen siendo válidas. Cada restricción nueva se
-- prueba por su comportamiento: una fila que la viola tiene que fallar con esa restricción y una válida tiene que
-- entrar. Lo que se escribe para probar queda dentro de una transacción que se deshace.
BEGIN;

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
  WHEN OTHERS THEN
    RETURN 'otro error';
END
$$;

-- Una foto de propiedad del almacén: original y miniatura (clase B, dueño Property).
CREATE FUNCTION pg_temp.archivo(id text, variant text DEFAULT 'Original', parent text DEFAULT NULL, public_key text DEFAULT NULL,
                                published text DEFAULT NULL, purpose text DEFAULT 'PropertyPhoto') RETURNS text LANGUAGE sql AS $$
  SELECT format(
    'INSERT INTO "stored_files" ("id","tenantId","ownerType","ownerId","purpose","dataClass","variant","parentId","objectKey",'
    '"mimeType","sizeBytes","storedBytes","storedSha256","dekWrapped","publicKey","publishedAt") '
    'VALUES (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L, 1, 34, %L, decode(repeat(%L, 67), %L), %L, %L)',
    id, 'ensayo-78', CASE WHEN purpose = 'PropertyPhoto' THEN 'Property' ELSE 'Person' END, 'duenio', purpose,
    CASE WHEN purpose = 'PropertyPhoto' THEN 'Interno' ELSE 'Sensible' END, variant, parent, 'v1/ensayo-78/' || id,
    'image/jpeg', repeat('a', 64), '00', 'hex', public_key, published)
$$;

CREATE FUNCTION pg_temp.foto(id text, url text DEFAULT NULL, file_id text DEFAULT NULL, thumb_id text DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
  SELECT format(
    'INSERT INTO "property_media" ("id","propertyId","url","fileId","thumbFileId","mimeType","sortOrder","isPrimary","tenantId") '
    'VALUES (%L, %L, %L, %L, %L, %L, 0, false, %L)', id, 'prop-1', url, file_id, thumb_id, 'image/jpeg', 'tenant-a')
$$;

-- Las fotos de la semilla (anteriores al almacén) conservan su dirección y no tienen archivo.
SELECT 'foto anterior cambiada', m.id
FROM (VALUES ('media-vieja-1'), ('media-vieja-2')) m(id)
LEFT JOIN "property_media" p ON p."id" = m.id
WHERE p."id" IS NULL OR p."url" IS NULL OR p."thumbnailUrl" IS NULL OR p."fileId" IS NOT NULL OR p."thumbFileId" IS NOT NULL

UNION ALL
SELECT 'foto sin dirección ni archivo', "id" FROM "property_media" WHERE "url" IS NULL AND "fileId" IS NULL

UNION ALL
SELECT 'foto con copia pública antes de publicar', "id" FROM "stored_files" WHERE "publicKey" IS NOT NULL OR "publishedAt" IS NOT NULL;

INSERT INTO "stored_files" ("id","tenantId","ownerType","ownerId","purpose","dataClass","variant","objectKey","mimeType","sizeBytes","storedBytes","storedSha256","dekWrapped")
VALUES ('f-78-a', 'ensayo-78', 'Property', 'prop-1', 'PropertyPhoto', 'Interno', 'Original', 'v1/ensayo-78/f-78-a', 'image/jpeg', 1, 34, repeat('a', 64), decode(repeat('00', 67), 'hex'));

SELECT 'restricción que no rechaza lo que debe', c.caso || ': esperado «' || c.esperado || '», hubo «' || c.hubo || '»'
FROM (
  SELECT 'foto del almacén' AS caso, '' AS esperado, pg_temp.rechazo(pg_temp.foto('m-ok', file_id => 'f-78-a')) AS hubo
  UNION ALL SELECT 'foto anterior con dirección', '', pg_temp.rechazo(pg_temp.foto('m-ok-2', url => 'https://ejemplo.invalid/a.jpg'))
  UNION ALL SELECT 'foto sin dirección ni archivo', 'property_media_origen_chk', pg_temp.rechazo(pg_temp.foto('m-1'))
  UNION ALL SELECT 'archivo que no existe', 'property_media_fileId_fkey', pg_temp.rechazo(pg_temp.foto('m-2', file_id => 'no-existe'))
  UNION ALL SELECT 'miniatura que no existe', 'property_media_thumbFileId_fkey', pg_temp.rechazo(pg_temp.foto('m-3', url => 'https://ejemplo.invalid/b.jpg', thumb_id => 'no-existe'))
  UNION ALL SELECT 'el mismo archivo en dos fotos', 'property_media_fileId_key', pg_temp.rechazo(pg_temp.foto('m-4', file_id => 'f-78-a'))
  UNION ALL SELECT 'copia pública válida', '', pg_temp.rechazo(pg_temp.archivo('f-78-b', public_key => 'm/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg', published => now()::text))
  UNION ALL SELECT 'clave pública sin fecha', 'stored_files_copia_publica_chk', pg_temp.rechazo(pg_temp.archivo('f-78-c', public_key => 'm/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg'))
  UNION ALL SELECT 'fecha sin clave pública', 'stored_files_copia_publica_chk', pg_temp.rechazo(pg_temp.archivo('f-78-d', published => now()::text))
  UNION ALL SELECT 'copia pública de un documento', 'stored_files_copia_publica_chk', pg_temp.rechazo(pg_temp.archivo('f-78-e', purpose => 'PersonDocument', public_key => 'm/cccccccc-cccc-4ccc-8ccc-cccccccccccc.jpg', published => now()::text))
  UNION ALL SELECT 'clave pública repetida', 'stored_files_publicKey_key', pg_temp.rechazo(pg_temp.archivo('f-78-f', public_key => 'm/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg', published => now()::text))
) c
WHERE c.hubo <> c.esperado

UNION ALL
SELECT 'clave foránea de la foto sin RESTRICT', k.nombre
FROM (VALUES ('property_media_fileId_fkey'), ('property_media_thumbFileId_fkey')) k(nombre)
WHERE NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = k.nombre AND confdeltype = 'r')

UNION ALL
SELECT 'url sigue siendo obligatoria', 'property_media.url'
WHERE EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'property_media' AND column_name = 'url' AND is_nullable = 'NO');

ROLLBACK;
