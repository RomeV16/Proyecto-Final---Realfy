-- Novena semilla: documentos de persona anteriores al almacén de archivos cifrados (con su `url` en claro y sin tipo),
-- para ensayar que la migración que agrega el tipo y el vínculo al archivo los deja como estaban. Todo es inventado. El
-- nombre la deja después de las demás: su ancla no puede ir hacia atrás.
-- esquema: 20261201193822_enlaces_de_acceso

BEGIN;
INSERT INTO "person_documents" ("id", "personId", "tenantId", "fileName", "url", "mimeType", "sizeBytes") VALUES
  ('doc-ens-1', 'p01', 'tenant-a', 'dni-ficticio.jpg',  'http://almacen.ejemplo.invalid/realfy-media/tenant-a/persons/p01/doc-ens-1/original.jpg', 'image/jpeg',      2048),
  ('doc-ens-2', 'p01', 'tenant-a', 'recibo-ficticio.pdf', 'http://almacen.ejemplo.invalid/realfy-media/tenant-a/persons/p01/doc-ens-2.pdf',          'application/pdf', 10240),
  ('doc-ens-3', 'p02', 'tenant-a', 'garantia-ficticia.pdf', 'http://almacen.ejemplo.invalid/realfy-media/tenant-a/persons/p02/doc-ens-3.pdf',        'application/pdf', NULL);
COMMIT;
