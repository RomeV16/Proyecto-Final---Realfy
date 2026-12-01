-- migracion: 20261130233946_eliminacion_logica_servicios_y_categorias_de_reclamo
-- Eliminación lógica de servicios y categorías de reclamo, sin relleno: hasta acá «Dar de baja» llamaba a DELETE y la
-- fila seguía a la vista y reactivable, así que todo lo apagado queda vivo y pausado (ante la duda, viva). Ninguna
-- fila nace eliminada, la pausa no cambia (tampoco la de svc-2, apagado por DELETE con su auditoría) y el nombre de
-- una categoría queda único solo entre las vivas: único parcial con el nombre de siempre y ningún único completo.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'fila con marca de eliminación tras la migración' AS problema, t.tabla || ' ' || t."id" AS detalle
FROM (
  SELECT 'services' AS tabla, "id", "deletedAt", "deletedById" FROM "services"
  UNION ALL SELECT 'ticket_categories', "id", "deletedAt", "deletedById" FROM "ticket_categories"
) t
WHERE t."deletedAt" IS NOT NULL OR t."deletedById" IS NOT NULL

UNION ALL
SELECT 'pausa cambiada', x.id
FROM (
  SELECT "id", "isActive", CASE "id" WHEN 'svc-2' THEN false ELSE true END AS esperado FROM "services"
  UNION ALL SELECT "id", "isActive", CASE "id" WHEN 'tc-a2' THEN false ELSE true END FROM "ticket_categories"
) x
WHERE x."isActive" <> x.esperado

UNION ALL
SELECT 'conteo inesperado', c.tabla || ': esperado ' || c.esperado || ', hay ' || c.hay
FROM (
  SELECT 'services' AS tabla, 3 AS esperado, (SELECT count(*) FROM "services") AS hay
  UNION ALL SELECT 'ticket_categories', 3, (SELECT count(*) FROM "ticket_categories")
) c
WHERE c.esperado <> c.hay

UNION ALL
SELECT 'falta el único parcial de nombre', 'ticket_categories_tenantId_name_key'
WHERE NOT EXISTS (
  SELECT 1
  FROM pg_index ix
  JOIN pg_class i ON i.oid = ix.indexrelid
  WHERE i.relname = 'ticket_categories_tenantId_name_key'
    AND ix.indisunique
    AND pg_get_expr(ix.indpred, ix.indrelid) = '("deletedAt" IS NULL)'
)

UNION ALL
SELECT 'único completo de nombre', i.relname
FROM pg_index ix
JOIN pg_class i ON i.oid = ix.indexrelid
JOIN pg_class t ON t.oid = ix.indrelid
WHERE t.relname = 'ticket_categories'
  AND ix.indisunique
  AND NOT ix.indisprimary
  AND ix.indpred IS NULL;
