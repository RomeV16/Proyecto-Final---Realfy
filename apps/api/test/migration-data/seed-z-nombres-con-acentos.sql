-- Octava semilla: nombres y direcciones con acentos, eñes, mayúsculas y espacios repetidos, para ensayar el relleno de
-- la búsqueda sin acentos. Se carga con el último esquema anterior a la migración, que todavía no tiene `searchText`.
-- esquema: 20261130233946_eliminacion_logica_servicios_y_categorias_de_reclamo

BEGIN;
INSERT INTO "persons" ("id", "firstName", "lastName", "tenantId", "updatedAt") VALUES
  ('p-acento-1', 'José María',  'Gómez',      'tenant-b', now()),
  ('p-acento-2', 'NÚÑEZ',       'Ñandú  Çuñé', 'tenant-b', now()),
  ('p-acento-3', '  Ana ',      'Pérez',      'tenant-b', now());

INSERT INTO "properties" ("id", "title", "type", "street", "number", "city", "tenantId", "updatedAt") VALUES
  ('prop-acento-1', 'Depto  en Güemes', 'Departamento', 'Avenida Córdoba', '1500', 'San Martín de los Andes', 'tenant-a', now()),
  ('prop-acento-2', 'Casa sin dirección', 'Casa', NULL, NULL, NULL, 'tenant-a', now());
COMMIT;
