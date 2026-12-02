-- Verificación que corre siempre. S8 no cambia el esquema: lo que se verifica es el estado desde el que parte `ops:migrate-files` y el que deja. Vale igual
-- antes de correrlo (las filas anteriores conservan su dirección y no tienen archivo) que después (cada fila enlazada
-- apunta a un archivo listo de su inmobiliaria, y ningún archivo queda a medias). Lo que se escribe para probar queda
-- dentro de una transacción que se deshace.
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

CREATE FUNCTION pg_temp.archivo(id text, legacy text, status text DEFAULT 'Listo') RETURNS text LANGUAGE sql AS $$
  SELECT format(
    'INSERT INTO "stored_files" ("id","tenantId","ownerType","ownerId","purpose","dataClass","variant","objectKey","legacyObjectKey",'
    '"status","mimeType","sizeBytes","storedBytes","storedSha256","dekWrapped") '
    'VALUES (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L::"FileStatus", %L, 1, 34, %L, decode(repeat(%L, 67), %L))',
    id, 'ensayo-88', 'Property', 'duenio', 'PropertyPhoto', 'Interno', 'Original', 'v1/ensayo-88/' || id, legacy,
    status, 'image/jpeg', repeat('a', 64), '00', 'hex')
$$;

-- Los objetos anteriores que todavía no se migraron no tienen archivo; los migrados lo tienen listo y de su inmobiliaria.
WITH enlaces AS (
  SELECT 'person_documents' AS tabla, "id", "tenantId", "fileId", "url" AS direccion FROM "person_documents"
  UNION ALL SELECT 'property_media', "id", "tenantId", "fileId", "url" FROM "property_media"
  UNION ALL SELECT 'property_media', "id", "tenantId", "thumbFileId", "thumbnailUrl" FROM "property_media" WHERE "thumbFileId" IS NOT NULL
  UNION ALL SELECT 'ticket_attachments', "id", "tenantId", "fileId", "url" FROM "ticket_attachments"
  UNION ALL SELECT 'ticket_attachments', "id", "tenantId", "thumbFileId", "thumbnailUrl" FROM "ticket_attachments" WHERE "thumbFileId" IS NOT NULL
  UNION ALL SELECT 'libro_iva_exports', "id", "tenantId", "fileId", COALESCE("s3Key", "fileUrl") FROM "libro_iva_exports"
  UNION ALL SELECT 'bill_documents', "id", "tenantId", "fileId", "storageKey" FROM "bill_documents"
)
SELECT 'fila enlazada a un archivo que no está listo o es de otra inmobiliaria', e.tabla || ' ' || e."id"
FROM enlaces e
LEFT JOIN "stored_files" f ON f."id" = e."fileId"
WHERE e."fileId" IS NOT NULL AND (f."id" IS NULL OR f."status" <> 'Listo' OR f."tenantId" <> e."tenantId")

UNION ALL
-- `Pendiente` solo existe mientras la migración copia un objeto, y cada copia termina en su transacción.
SELECT 'archivo a medias', "id" FROM "stored_files" WHERE "status" = 'Pendiente'

UNION ALL
-- Un archivo con objeto anterior de origen tiene que estar enlazado a una fila de negocio: si no, quedó huérfano.
SELECT 'archivo migrado sin fila de negocio', f."id"
FROM "stored_files" f
WHERE f."legacyObjectKey" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "person_documents" d WHERE d."fileId" = f."id")
  AND NOT EXISTS (SELECT 1 FROM "property_media" m WHERE m."fileId" = f."id" OR m."thumbFileId" = f."id")
  AND NOT EXISTS (SELECT 1 FROM "ticket_attachments" a WHERE a."fileId" = f."id" OR a."thumbFileId" = f."id")
  AND NOT EXISTS (SELECT 1 FROM "libro_iva_exports" l WHERE l."fileId" = f."id")
  AND NOT EXISTS (SELECT 1 FROM "bill_documents" b WHERE b."fileId" = f."id")

UNION ALL
-- Una fila de documento, foto o adjunto siempre tiene dirección anterior o archivo.
SELECT 'fila sin dirección ni archivo', 'person_documents ' || "id" FROM "person_documents" WHERE "url" IS NULL AND "fileId" IS NULL
UNION ALL
SELECT 'fila sin dirección ni archivo', 'property_media ' || "id" FROM "property_media" WHERE "url" IS NULL AND "fileId" IS NULL
UNION ALL
SELECT 'fila sin dirección ni archivo', 'ticket_attachments ' || "id" FROM "ticket_attachments" WHERE "url" IS NULL AND "fileId" IS NULL;

-- La reanudación depende de que el mismo objeto anterior no pueda tener dos archivos: la clave de origen es única.
INSERT INTO "stored_files" ("id","tenantId","ownerType","ownerId","purpose","dataClass","variant","objectKey","status","mimeType","sizeBytes","storedBytes","storedSha256","dekWrapped","legacyObjectKey")
VALUES ('f-88-a', 'ensayo-88', 'Property', 'duenio', 'PropertyPhoto', 'Interno', 'Original', 'v1/ensayo-88/f-88-a', 'Pendiente', 'image/jpeg', 1, 34, repeat('a', 64), decode(repeat('00', 67), 'hex'), 'ensayo-88/properties/p/f/original.jpg');

SELECT 'restricción que no rechaza lo que debe', c.caso || ': esperado «' || c.esperado || '», hubo «' || c.hubo || '»'
FROM (
  SELECT 'segundo archivo para el mismo objeto anterior' AS caso, 'stored_files_legacyObjectKey_key' AS esperado,
         pg_temp.rechazo(pg_temp.archivo('f-88-b', 'ensayo-88/properties/p/f/original.jpg')) AS hubo
  UNION ALL SELECT 'otro objeto anterior', '', pg_temp.rechazo(pg_temp.archivo('f-88-c', 'ensayo-88/properties/p/g/original.jpg'))
  UNION ALL SELECT 'estado que no existe', 'otro error', pg_temp.rechazo(pg_temp.archivo('f-88-d', 'ensayo-88/x.jpg', 'Inventado'))
) c
WHERE c.hubo <> c.esperado;

ROLLBACK;
