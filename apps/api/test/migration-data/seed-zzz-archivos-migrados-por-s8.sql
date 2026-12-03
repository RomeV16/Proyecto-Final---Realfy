-- Última semilla: lo que deja la migración de los archivos anteriores (S8) sobre todo lo sembrado antes. Cada documento de
-- persona, foto, adjunto, libro de IVA y documento de boleta que todavía guardaba la dirección o la clave de un objeto en
-- claro pasa a tener su archivo cifrado enlazado (con su miniatura, si la tenía) y la clave del original anotada para la
-- purga. Es lo mismo que hace `ops:migrate-files --apply` de la versión anterior, escrito en SQL: sin eso, la migración que
-- retira las direcciones (S9) se niega a correr, a propósito. Todo es inventado. El nombre la deja después de las demás
-- semillas: su ancla no puede ir hacia atrás.
-- esquema: 20261203002122_verificacion_de_correo

BEGIN;

CREATE FUNCTION pg_temp.clave_anterior(direccion text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT regexp_replace(direccion, '^https?://[^/]+/[^/]+/', '')
$$;

CREATE FUNCTION pg_temp.archivo(id text, tenant text, tipo "FileOwnerType", duenio text, proposito "FilePurpose", clase "FileClass",
  variante "FileVariant", padre text, tipo_mime text, anterior text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO "stored_files" ("id","tenantId","ownerType","ownerId","purpose","dataClass","variant","parentId","objectKey","legacyObjectKey",
    "status","mimeType","sizeBytes","storedBytes","storedSha256","dekWrapped","createdAt")
  VALUES (id, tenant, tipo, duenio, proposito, clase, variante, padre, 'v1/' || tenant || '/' || id, anterior,
    'Listo', tipo_mime, 1000, 1034, repeat('b', 64), decode(repeat('00', 67), 'hex'), now() - interval '10 days')
$$;

-- Documentos de persona (sensibles).
SELECT pg_temp.archivo('sf-' || d."id", d."tenantId", 'Person', d."personId", 'PersonDocument', 'Sensible', 'Original', NULL, d."mimeType",
  pg_temp.clave_anterior(d."url"))
FROM "person_documents" d WHERE d."fileId" IS NULL AND d."url" IS NOT NULL;
UPDATE "person_documents" SET "fileId" = 'sf-' || "id" WHERE "fileId" IS NULL AND "url" IS NOT NULL;

-- Fotos de propiedades: original y miniatura.
SELECT pg_temp.archivo('sf-' || m."id", m."tenantId", 'Property', m."propertyId", 'PropertyPhoto', 'Interno', 'Original', NULL, m."mimeType",
  pg_temp.clave_anterior(m."url"))
FROM "property_media" m WHERE m."fileId" IS NULL AND m."url" IS NOT NULL;
SELECT pg_temp.archivo('sf-' || m."id" || '-t', m."tenantId", 'Property', m."propertyId", 'PropertyPhoto', 'Interno', 'Miniatura', 'sf-' || m."id", 'image/jpeg', NULL)
FROM "property_media" m WHERE m."fileId" IS NULL AND m."url" IS NOT NULL AND m."thumbnailUrl" IS NOT NULL;
UPDATE "property_media" SET "fileId" = 'sf-' || "id",
  "thumbFileId" = CASE WHEN "thumbnailUrl" IS NOT NULL THEN 'sf-' || "id" || '-t' END
WHERE "fileId" IS NULL AND "url" IS NOT NULL;

-- Adjuntos de reclamos: original y miniatura.
SELECT pg_temp.archivo('sf-' || a."id", a."tenantId", 'Ticket', c."ticketId", 'TicketPhoto', 'Interno', 'Original', NULL, a."mimeType",
  pg_temp.clave_anterior(a."url"))
FROM "ticket_attachments" a JOIN "ticket_comments" c ON c."id" = a."commentId" WHERE a."fileId" IS NULL AND a."url" IS NOT NULL;
SELECT pg_temp.archivo('sf-' || a."id" || '-t', a."tenantId", 'Ticket', c."ticketId", 'TicketPhoto', 'Interno', 'Miniatura', 'sf-' || a."id", 'image/jpeg', NULL)
FROM "ticket_attachments" a JOIN "ticket_comments" c ON c."id" = a."commentId"
WHERE a."fileId" IS NULL AND a."url" IS NOT NULL AND a."thumbnailUrl" IS NOT NULL;
UPDATE "ticket_attachments" SET "fileId" = 'sf-' || "id",
  "thumbFileId" = CASE WHEN "thumbnailUrl" IS NOT NULL THEN 'sf-' || "id" || '-t' END
WHERE "fileId" IS NULL AND "url" IS NOT NULL;

-- Libros de IVA: la clave o, en los muy viejos, la dirección.
SELECT pg_temp.archivo('sf-' || l."id", l."tenantId", 'Tenant', l."tenantId", 'LibroIva', 'Interno', 'Original', NULL,
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  COALESCE(l."s3Key", pg_temp.clave_anterior(l."fileUrl")))
FROM "libro_iva_exports" l WHERE l."fileId" IS NULL AND (l."s3Key" IS NOT NULL OR l."fileUrl" IS NOT NULL);
UPDATE "libro_iva_exports" SET "fileId" = 'sf-' || "id" WHERE "fileId" IS NULL AND ("s3Key" IS NOT NULL OR "fileUrl" IS NOT NULL);

-- Documentos de boletas.
SELECT pg_temp.archivo('sf-' || b."id", b."tenantId", 'BillDocument', b."id", 'BillPdf', 'Interno', 'Original', NULL, 'application/pdf', b."storageKey")
FROM "bill_documents" b WHERE b."fileId" IS NULL AND b."storageKey" IS NOT NULL;
UPDATE "bill_documents" SET "fileId" = 'sf-' || "id" WHERE "fileId" IS NULL AND "storageKey" IS NOT NULL;

COMMIT;
