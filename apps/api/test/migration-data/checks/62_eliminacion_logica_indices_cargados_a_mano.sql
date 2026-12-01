-- migracion: 20261130224413_eliminacion_logica_indices_cargados_a_mano
-- Eliminación lógica de los índices cargados a mano. No hay relleno: ninguna fila nace eliminada,
-- ninguna se pierde y ningún valor cambia (el cálculo de ajustes lee lo mismo). El único
-- (tenantId, indexType, period) sigue completo: cargar otra vez un período eliminado reactiva la fila.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'índice con marca de eliminación tras la migración' AS problema, "id" AS detalle
FROM "index_data"
WHERE "deletedAt" IS NOT NULL OR "deletedById" IS NOT NULL

UNION ALL
SELECT 'conteo inesperado', 'index_data: esperado 3, hay ' || count(*)
FROM "index_data"
HAVING count(*) <> 3

UNION ALL
SELECT 'valor cambiado', i."id"
FROM "index_data" i
JOIN (VALUES ('ix-sys', 2.100000), ('ix-a1', 2.700000), ('ix-b1', 25.123456)) AS esperado(id, valor) ON esperado.id = i."id"
WHERE i."value" <> esperado.valor

UNION ALL
-- El único sigue completo (sin predicado): un período eliminado no se puede cargar como fila nueva.
SELECT 'falta el único completo', 'index_data_tenantId_indexType_period_key'
WHERE NOT EXISTS (
  SELECT 1
  FROM pg_index ix
  JOIN pg_class i ON i.oid = ix.indexrelid
  WHERE i.relname = 'index_data_tenantId_indexType_period_key'
    AND ix.indisunique
    AND ix.indpred IS NULL
);
