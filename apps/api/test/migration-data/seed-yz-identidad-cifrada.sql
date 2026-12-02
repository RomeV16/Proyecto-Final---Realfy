-- Décima semilla: personas con índices ciegos ya rellenados (inventados, en hexadecimal) que repiten el CUIT o el DNI, para
-- ensayar que la migración que crea los únicos parciales marca los conflictos antes de crearlos y no falla por datos
-- viejos: un CUIT repetido (con una eliminada), un par de libreta de enrolamiento y cívica (mismo DNI, CUIT distintos),
-- un DNI repetido sin CUIT, una ficha repetida en el CUIT y en el DNI a la vez, una unida con otra (que no conserva
-- documento), una fila todavía sin índices y el mismo valor en otra inmobiliaria. Todo es inventado. El nombre la deja
-- después de las demás: su ancla no puede ir hacia atrás.
-- esquema: 20261202005006_datos_personales_cifrados

BEGIN;
INSERT INTO "persons" ("id", "firstName", "lastName", "tenantId", "cuitBidx", "dniBidx", "cuilDniBidx", "deletedAt", "isActive", "createdAt", "updatedAt") VALUES
  -- CUIT repetido en tres fichas (la tercera eliminada): queda sin marcar la más antigua.
  ('ident-cuit-1', 'Ident', 'CuitUno',   'tenant-a', 'a1000000000000000000000000000001', NULL, NULL, NULL,                  true,  '2026-01-01 10:00:00', now()),
  ('ident-cuit-2', 'Ident', 'CuitDos',   'tenant-a', 'a1000000000000000000000000000001', NULL, NULL, NULL,                  true,  '2026-01-02 10:00:00', now()),
  ('ident-cuit-3', 'Ident', 'CuitTres',  'tenant-a', 'a1000000000000000000000000000001', NULL, NULL, '2026-03-01 10:00:00', false, '2026-01-03 10:00:00', now()),
  -- Mismo valor en otra inmobiliaria: no es un conflicto (los índices son por inmobiliaria).
  ('ident-otra-t', 'Ident', 'OtraInmo',  'tenant-b', 'a1000000000000000000000000000001', NULL, NULL, NULL,                  true,  '2026-01-04 10:00:00', now()),
  -- Mismo DNI con CUIT distintos: el segundo es un par de libreta de enrolamiento y cívica.
  ('ident-le-1',   'Ident', 'LibretaUno', 'tenant-a', 'b2000000000000000000000000000001', 'd3000000000000000000000000000001', 'd3000000000000000000000000000001', NULL, true, '2026-02-01 10:00:00', now()),
  ('ident-le-2',   'Ident', 'LibretaDos', 'tenant-a', 'b2000000000000000000000000000002', 'd3000000000000000000000000000001', 'd3000000000000000000000000000001', NULL, true, '2026-02-02 10:00:00', now()),
  -- Mismo DNI sin CUIT: conflicto de identidad en la más nueva.
  ('ident-dni-1',  'Ident', 'DniUno',    'tenant-a', NULL, 'd3000000000000000000000000000002', NULL, NULL, true, '2026-02-03 10:00:00', now()),
  ('ident-dni-2',  'Ident', 'DniDos',    'tenant-a', NULL, 'd3000000000000000000000000000002', NULL, NULL, true, '2026-02-04 10:00:00', now()),
  -- Repetida en el CUIT y en el DNI: la marca por CUIT la saca del paso del DNI (no queda como par compartido).
  ('ident-x-1',    'Ident', 'DobleUno',  'tenant-a', 'b2000000000000000000000000000003', 'd3000000000000000000000000000003', NULL, NULL, true, '2026-02-05 10:00:00', now()),
  ('ident-x-2',    'Ident', 'DobleDos',  'tenant-a', 'b2000000000000000000000000000003', 'd3000000000000000000000000000003', NULL, NULL, true, '2026-02-06 10:00:00', now()),
  -- Todavía sin índices (el relleno no la tocó): queda fuera de los únicos y sin marcas.
  ('ident-pend',   'Ident', 'Pendiente', 'tenant-a', NULL, NULL, NULL, NULL, true, '2026-02-07 10:00:00', now());
-- Unida con otra: la migración le saca el documento, así su índice no choca con el de la que quedó. Va en un alta aparte
-- porque cambiar el DNI de una fila ya cargada vaciaría sus índices (disparador de transición).
INSERT INTO "persons" ("id", "firstName", "lastName", "tenantId", "dni", "cuitBidx", "dniBidx", "mergedIntoId", "deletedAt", "isActive", "createdAt", "updatedAt") VALUES
  ('ident-unida', 'Ident', 'Unida', 'tenant-a', '12345678', 'b2000000000000000000000000000004', 'd3000000000000000000000000000002', 'ident-dni-1', '2026-03-02 10:00:00', false, '2026-01-30 10:00:00', now());
COMMIT;
