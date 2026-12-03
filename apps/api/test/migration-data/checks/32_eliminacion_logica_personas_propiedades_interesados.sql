-- migracion: 20261129051805_eliminacion_logica_personas_propiedades_interesados
-- Eliminación lógica de personas, propiedades e interesados. Lo eliminado sale del estado
-- actual (`isActive = false`) y las dos columnas quedan coherentes; la auditoría solo da fecha
-- y autor. Una persona activa con el DELETE de una parte suya en la auditoría sigue viva, la
-- unida queda con su destino, y los interesados abiertos de una persona eliminada caen con ella
-- (los convertidos y los perdidos no). Ninguna fecha es futura ni anterior a la creación.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'persona con isActive y deletedAt incoherentes' AS problema, "id" AS detalle
FROM "persons" WHERE ("isActive" = false) <> ("deletedAt" IS NOT NULL)
UNION ALL
SELECT 'propiedad con isActive y deletedAt incoherentes', "id"
FROM "properties" WHERE ("isActive" = false) <> ("deletedAt" IS NOT NULL)
UNION ALL
SELECT 'interesado con isActive y deletedAt incoherentes', "id"
FROM "leads" WHERE ("isActive" = false) <> ("deletedAt" IS NOT NULL)
UNION ALL
SELECT 'fecha de eliminación imposible', t.tabla || ' ' || t."id"
FROM (
  SELECT 'persons' AS tabla, "id", "deletedAt", "createdAt" FROM "persons"
  UNION ALL SELECT 'properties', "id", "deletedAt", "createdAt" FROM "properties"
  UNION ALL SELECT 'leads', "id", "deletedAt", "createdAt" FROM "leads"
) t
WHERE t."deletedAt" > now() OR t."deletedAt" < t."createdAt"
UNION ALL
-- Unida: tiene el registro de la unión con un destino válido de su inmobiliaria.
SELECT 'persona unida sin mergedIntoId', p."id"
FROM "persons" p
WHERE p."mergedIntoId" IS NULL
  AND EXISTS (
    SELECT 1 FROM "audit_logs" a
    JOIN "persons" t ON t."id" = a."changes" -> 'after' ->> 'mergedInto' AND t."tenantId" = p."tenantId"
    WHERE a."entityId" = p."id" AND a."tenantId" = p."tenantId"
      AND a."changes" ->> 'operation' = 'persons.merge'
  )
UNION ALL
SELECT 'mergedIntoId sin destino en la misma inmobiliaria', p."id"
FROM "persons" p
LEFT JOIN "persons" t ON t."id" = p."mergedIntoId"
WHERE p."mergedIntoId" IS NOT NULL AND (t."id" IS NULL OR t."tenantId" <> p."tenantId" OR p."deletedAt" IS NULL)
UNION ALL
SELECT 'interesado abierto vivo de una persona eliminada', l."id"
FROM "leads" l JOIN "persons" p ON p."id" = l."personId"
WHERE p."deletedAt" IS NOT NULL AND l."deletedAt" IS NULL AND l."status" NOT IN ('Convertido', 'Perdido')
UNION ALL
SELECT 'interesado cerrado arrastrado', l."id"
FROM "leads" l
WHERE l."deletedVia" IS NOT NULL AND l."status" IN ('Convertido', 'Perdido')
UNION ALL
SELECT 'interesado arrastrado sin la fecha de su persona', l."id"
FROM "leads" l JOIN "persons" p ON p."id" = l."deletedVia"
WHERE l."deletedAt" IS DISTINCT FROM p."deletedAt" OR l."personId" <> p."id"

-- Casos de la semilla, por id.
UNION ALL
SELECT 'persona activa que quedó eliminada', "id"
FROM "persons" WHERE "id" IN ('p13', 'p16', 'p01', 'p07', 'p08') AND ("deletedAt" IS NOT NULL OR "isActive" = false)
UNION ALL
SELECT 'propiedad activa que quedó eliminada', "id"
FROM "properties" WHERE "id" IN ('prop-1', 'prop-2', 'prop-3') AND ("deletedAt" IS NOT NULL OR "isActive" = false)
UNION ALL
SELECT 'proveedor pausado que cambió', "id"
FROM "provider_profiles" WHERE "id" = 'prv-16' AND "isActive" <> false
UNION ALL
SELECT 'fecha o autor inesperados', e."id" || ': ' || coalesce(x."deletedAt"::text, 'null') || ' / ' || coalesce(x."deletedById", 'null')
FROM (VALUES
  ('p11',    timestamp '2026-06-01 10:00:00', 'user-a'),
  ('p12',    timestamp '2026-06-15 12:00:00', NULL),
  ('p14',    timestamp '2026-07-01 10:00:00', 'user-a'),
  ('p15',    timestamp '2026-08-01 16:30:00', NULL),
  ('p17',    timestamp '2026-08-03 11:00:00', NULL),
  ('p18',    timestamp '2026-08-04 09:00:00', NULL),
  ('prop-4', timestamp '2026-05-05 10:00:00', 'user-a'),
  ('prop-5', timestamp '2026-05-20 10:00:00', NULL),
  ('lead-1', timestamp '2026-08-01 16:30:00', NULL),
  ('lead-2', timestamp '2026-07-15 09:00:00', 'user-a'),
  ('lead-4', timestamp '2026-07-22 10:00:00', NULL)
) AS e("id", "deletedAt", "deletedById")
LEFT JOIN (
  SELECT "id", "deletedAt", "deletedById" FROM "persons"
  UNION ALL SELECT "id", "deletedAt", "deletedById" FROM "properties"
  UNION ALL SELECT "id", "deletedAt", "deletedById" FROM "leads"
) x ON x."id" = e."id"
WHERE x."deletedAt" IS DISTINCT FROM e."deletedAt" OR x."deletedById" IS DISTINCT FROM e."deletedById"
UNION ALL
SELECT 'destino de la unión inesperado', "id" || ': ' || coalesce("mergedIntoId", 'null')
FROM "persons"
WHERE ("id" = 'p14' AND "mergedIntoId" IS DISTINCT FROM 'p01')
   OR ("id" = 'p17' AND "mergedIntoId" IS NOT NULL)
UNION ALL
SELECT 'arrastre inesperado', "id" || ': ' || coalesce("deletedVia", 'null')
FROM "leads"
WHERE ("id" = 'lead-1' AND "deletedVia" IS DISTINCT FROM 'p15')
   OR ("id" IN ('lead-2', 'lead-3', 'lead-4', 'lead-5') AND "deletedVia" IS NOT NULL)
   OR ("id" IN ('lead-3', 'lead-5') AND ("deletedAt" IS NOT NULL OR "isActive" = false))

-- Ninguna fila se pierde ni se duplica. Se cuentan solo las filas de seed.sql (p01..p18, pb1, pb2, prop-1..prop-5, prop-b1):
-- las semillas posteriores insertan personas y propiedades después de que esta migración ya corrió.
UNION ALL
SELECT 'conteo inesperado', c.tabla || ': esperado ' || c.esperado || ', hay ' || c.hay
FROM (
  SELECT 'persons' AS tabla, 20 AS esperado, (SELECT count(*) FROM "persons" WHERE "id" ~ '^pb?[0-9]{1,2}$') AS hay
  UNION ALL SELECT 'properties', 6, (SELECT count(*) FROM "properties" WHERE "id" ~ '^prop-b?[0-9]$')
  UNION ALL SELECT 'leads', 5, (SELECT count(*) FROM "leads")
  UNION ALL SELECT 'eliminadas', 6, (SELECT count(*) FROM "persons" WHERE "id" ~ '^pb?[0-9]{1,2}$' AND "deletedAt" IS NOT NULL)
  UNION ALL SELECT 'propiedades eliminadas', 2, (SELECT count(*) FROM "properties" WHERE "id" ~ '^prop-b?[0-9]$' AND "deletedAt" IS NOT NULL)
  UNION ALL SELECT 'interesados eliminados', 3, (SELECT count(*) FROM "leads" WHERE "deletedAt" IS NOT NULL)
) c
WHERE c.esperado <> c.hay;
