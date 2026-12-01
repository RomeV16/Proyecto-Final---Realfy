-- Novena semilla: fotos de propiedades anteriores al almacén cifrado (con su dirección directa y sin archivo), para
-- ensayar que la migración de las fotos privadas las deja como están y que siguen conviviendo con las nuevas. Todo es
-- inventado. El nombre la deja última entre las semillas: su ancla no puede ir hacia atrás.
-- esquema: 20261201193822_enlaces_de_acceso

BEGIN;
INSERT INTO "property_media" ("id", "propertyId", "url", "thumbnailUrl", "mimeType", "sizeBytes", "sortOrder", "isPrimary", "tenantId") VALUES
  ('media-vieja-1', 'prop-1', 'https://archivos.ejemplo.invalid/tenant-a/properties/prop-1/media-vieja-1/original.jpg', 'https://archivos.ejemplo.invalid/tenant-a/properties/prop-1/media-vieja-1/thumb.jpg', 'image/jpeg', 120000, 0, true,  'tenant-a'),
  ('media-vieja-2', 'prop-1', 'https://archivos.ejemplo.invalid/tenant-a/properties/prop-1/media-vieja-2/original.jpg', 'https://archivos.ejemplo.invalid/tenant-a/properties/prop-1/media-vieja-2/thumb.jpg', 'image/jpeg',  98000, 1, false, 'tenant-a');
COMMIT;
