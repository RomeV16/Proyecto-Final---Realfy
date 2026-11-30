-- migracion: 20261130220843_eliminacion_logica_plantillas_y_envios_programados
-- Eliminación lógica de plantillas de contrato, plantillas de correo y envíos programados. No hay
-- relleno: ninguna fila nace eliminada, ninguna se pierde y la pausa (`isActive`) no cambia. El nombre
-- de una plantilla queda único solo entre las vivas: el índice único con el nombre de siempre pasa a
-- ser parcial (`WHERE "deletedAt" IS NULL`) y no queda ningún único completo sobre (tenantId, name).
-- Devuelve filas SOLO si algo salió mal.

SELECT 'fila con marca de eliminación tras la migración' AS problema, t.tabla || ' ' || t."id" AS detalle
FROM (
  SELECT 'contract_templates' AS tabla, "id", "deletedAt", "deletedById" FROM "contract_templates"
  UNION ALL SELECT 'email_templates', "id", "deletedAt", "deletedById" FROM "email_templates"
  UNION ALL SELECT 'report_schedules', "id", "deletedAt", "deletedById" FROM "report_schedules"
) t
WHERE t."deletedAt" IS NOT NULL OR t."deletedById" IS NOT NULL

UNION ALL
-- Las filas de la semilla siguen todas, con la misma pausa.
SELECT 'conteo inesperado', c.tabla || ': esperado ' || c.esperado || ', hay ' || c.hay
FROM (
  SELECT 'contract_templates' AS tabla, 3 AS esperado, (SELECT count(*) FROM "contract_templates") AS hay
  UNION ALL SELECT 'email_templates', 2, (SELECT count(*) FROM "email_templates")
  UNION ALL SELECT 'report_schedules', 2, (SELECT count(*) FROM "report_schedules")
) c
WHERE c.esperado <> c.hay

UNION ALL
SELECT 'pausa cambiada', x.id
FROM (
  SELECT "id", "isActive", CASE "id" WHEN 'ct-a2' THEN false ELSE true END AS esperado FROM "contract_templates"
  UNION ALL SELECT "id", "isActive", CASE "id" WHEN 'et-a2' THEN false ELSE true END FROM "email_templates"
  UNION ALL SELECT "id", "isActive", CASE "id" WHEN 'rs-a2' THEN false ELSE true END FROM "report_schedules"
) x
WHERE x."isActive" <> x.esperado

UNION ALL
-- El único de nombre existe con su nombre de siempre y es parcial sobre deletedAt.
SELECT 'falta el único parcial de nombre', esperado.nombre
FROM (VALUES ('contract_templates_tenantId_name_key'), ('email_templates_tenantId_name_key')) AS esperado(nombre)
WHERE NOT EXISTS (
  SELECT 1
  FROM pg_index ix
  JOIN pg_class i ON i.oid = ix.indexrelid
  WHERE i.relname = esperado.nombre
    AND ix.indisunique
    AND pg_get_expr(ix.indpred, ix.indrelid) = '("deletedAt" IS NULL)'
)

UNION ALL
-- Ningún único completo (sin predicado) sobre (tenantId, name) en esas tablas.
SELECT 'único completo de nombre', t.relname || ' ' || i.relname
FROM pg_index ix
JOIN pg_class i ON i.oid = ix.indexrelid
JOIN pg_class t ON t.oid = ix.indrelid
WHERE t.relname IN ('contract_templates', 'email_templates')
  AND ix.indisunique
  AND NOT ix.indisprimary
  AND ix.indpred IS NULL;
