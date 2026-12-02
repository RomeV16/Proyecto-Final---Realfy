-- migracion: 20261202065818_eliminacion_logica_borradores_de_liquidacion
-- Eliminación lógica de los borradores de liquidación, sin relleno: ninguna fila nace eliminada, no se pierde ni se
-- toca ninguna liquidación ni renglón, y el único por contrato y período queda parcial (solo entre las vivas) con el
-- nombre de siempre y ningún único completo. Devuelve filas SOLO si algo salió mal.

SELECT 'liquidación con marca de eliminación tras la migración' AS problema, l."id" AS detalle
FROM "liquidaciones" l
WHERE l."deletedAt" IS NOT NULL OR l."deletedById" IS NOT NULL

UNION ALL
SELECT 'conteo inesperado', c.tabla || ': esperado ' || c.esperado || ', hay ' || c.hay
FROM (
  SELECT 'liquidaciones' AS tabla, 12 AS esperado, (SELECT count(*) FROM "liquidaciones") AS hay
  UNION ALL SELECT 'liquidacion_line_items', 12, (SELECT count(*) FROM "liquidacion_line_items")
) c
WHERE c.esperado <> c.hay

UNION ALL
SELECT 'falta el único parcial de contrato y período', 'liquidaciones_contractId_period_key'
WHERE NOT EXISTS (
  SELECT 1
  FROM pg_index ix
  JOIN pg_class i ON i.oid = ix.indexrelid
  WHERE i.relname = 'liquidaciones_contractId_period_key'
    AND ix.indisunique
    AND pg_get_expr(ix.indpred, ix.indrelid) = '("deletedAt" IS NULL)'
)

UNION ALL
SELECT 'único completo de contrato y período', i.relname
FROM pg_index ix
JOIN pg_class i ON i.oid = ix.indexrelid
JOIN pg_class t ON t.oid = ix.indrelid
WHERE t.relname = 'liquidaciones'
  AND ix.indisunique
  AND NOT ix.indisprimary
  AND ix.indpred IS NULL
  AND pg_get_indexdef(ix.indexrelid) LIKE '%("contractId", period)%';
