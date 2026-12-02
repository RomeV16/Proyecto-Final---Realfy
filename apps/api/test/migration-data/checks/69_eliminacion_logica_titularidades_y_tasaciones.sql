-- migracion: 20261202012257_eliminacion_logica_titularidades_y_tasaciones
-- Eliminación lógica de titularidades y tasaciones, sin relleno: hasta acá quitar un titular o una tasación borraba la
-- fila, así que no hay nada eliminado que marcar. Ninguna fila nace con marca de eliminación, no se pierde ni se
-- duplica ninguna (las tres titularidades y las tres tasaciones sembradas siguen),
-- y las dos tablas siguen sin índice único que impida volver a cargar lo mismo.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'fila con marca de eliminación tras la migración' AS problema, t.tabla || ' ' || t."id" AS detalle
FROM (
  SELECT 'property_ownerships' AS tabla, "id", "deletedAt", "deletedById" FROM "property_ownerships"
  UNION ALL SELECT 'property_valuations', "id", "deletedAt", "deletedById" FROM "property_valuations"
) t
WHERE t."deletedAt" IS NOT NULL OR t."deletedById" IS NOT NULL

UNION ALL
SELECT 'tasaciones: conteo inesperado', 'esperado 3, hay ' || (SELECT count(*) FROM "property_valuations")
WHERE (SELECT count(*) FROM "property_valuations") <> 3

UNION ALL
SELECT 'titularidades: conteo inesperado', 'esperado 3, hay ' || (SELECT count(*) FROM "property_ownerships")
WHERE (SELECT count(*) FROM "property_ownerships") <> 3

UNION ALL
SELECT 'tasación movida de propiedad', v."id"
FROM "property_valuations" v
WHERE (v."id", v."propertyId", v."tenantId") NOT IN (
  VALUES ('val-a1', 'prop-1', 'tenant-a'), ('val-a2', 'prop-1', 'tenant-a'), ('val-b1', 'prop-b1', 'tenant-b')
)

UNION ALL
SELECT 'único sobre ' || t.relname, i.relname
FROM pg_index ix
JOIN pg_class i ON i.oid = ix.indexrelid
JOIN pg_class t ON t.oid = ix.indrelid
WHERE t.relname IN ('property_ownerships', 'property_valuations')
  AND ix.indisunique
  AND NOT ix.indisprimary;
