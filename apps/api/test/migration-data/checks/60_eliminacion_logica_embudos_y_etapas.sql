-- migracion: 20261130222923_eliminacion_logica_embudos_y_etapas
-- Eliminación lógica de embudos y etapas. No hay relleno: ninguna fila nace eliminada ni arrastrada,
-- ninguna se pierde y la pausa del embudo (`isActive`) no cambia. El tipo de embudo por inmobiliaria y
-- el orden de etapa por embudo quedan únicos solo entre los vivos: los índices únicos con el nombre de
-- siempre pasan a ser parciales (`WHERE "deletedAt" IS NULL`) y no queda ningún único completo.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'fila con marca de eliminación tras la migración' AS problema, t.tabla || ' ' || t."id" AS detalle
FROM (
  SELECT 'pipelines' AS tabla, "id", "deletedAt", "deletedById", NULL::text AS "deletedVia" FROM "pipelines"
  UNION ALL SELECT 'pipeline_stages', "id", "deletedAt", "deletedById", "deletedVia" FROM "pipeline_stages"
) t
WHERE t."deletedAt" IS NOT NULL OR t."deletedById" IS NOT NULL OR t."deletedVia" IS NOT NULL

UNION ALL
-- Las filas de la semilla siguen todas, con la misma pausa y el mismo orden.
SELECT 'conteo inesperado', c.tabla || ': esperado ' || c.esperado || ', hay ' || c.hay
FROM (
  SELECT 'pipelines' AS tabla, 2 AS esperado, (SELECT count(*) FROM "pipelines") AS hay
  UNION ALL SELECT 'pipeline_stages', 4, (SELECT count(*) FROM "pipeline_stages")
) c
WHERE c.esperado <> c.hay

UNION ALL
SELECT 'pausa cambiada', "id"
FROM "pipelines"
WHERE "isActive" <> CASE "id" WHEN 'pl-b' THEN false ELSE true END

UNION ALL
SELECT 'orden cambiado', s."id"
FROM "pipeline_stages" s
JOIN (VALUES ('st-a1', 1), ('st-a2', 2), ('st-b1', 0), ('st-b2', 1)) AS esperado(id, orden) ON esperado.id = s."id"
WHERE s."sortOrder" <> esperado.orden

UNION ALL
-- Los únicos existen con su nombre de siempre y son parciales sobre deletedAt.
SELECT 'falta el único parcial', esperado.nombre
FROM (VALUES ('pipelines_tenantId_type_key'), ('pipeline_stages_pipelineId_sortOrder_key')) AS esperado(nombre)
WHERE NOT EXISTS (
  SELECT 1
  FROM pg_index ix
  JOIN pg_class i ON i.oid = ix.indexrelid
  WHERE i.relname = esperado.nombre
    AND ix.indisunique
    AND pg_get_expr(ix.indpred, ix.indrelid) = '("deletedAt" IS NULL)'
)

UNION ALL
-- Ningún único completo (sin predicado) en esas tablas, salvo la clave primaria.
SELECT 'único completo', t.relname || ' ' || i.relname
FROM pg_index ix
JOIN pg_class i ON i.oid = ix.indexrelid
JOIN pg_class t ON t.oid = ix.indrelid
WHERE t.relname IN ('pipelines', 'pipeline_stages')
  AND ix.indisunique
  AND NOT ix.indisprimary
  AND ix.indpred IS NULL;
