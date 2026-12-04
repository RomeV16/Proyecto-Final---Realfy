-- migracion: 20261204054400_retira_is_active_de_personas_propiedades_interesados_y_emisores
-- Retiro de `isActive` de personas, propiedades, interesados y emisores ARCA: las columnas y los índices ya no están, siguen
-- en las tablas donde `isActive` es una pausa o un interruptor, y ninguna fila cambió de vida o de eliminada (la guarda que
-- rechaza perder información se prueba aparte, CP-4881 y CP-4882). Devuelve filas SOLO si algo salió mal.
SELECT 'sigue una columna isActive retirada' AS problema, c.table_name || '.' || c.column_name AS detalle
FROM information_schema.columns c
WHERE c.table_schema = 'public' AND c.column_name = 'isActive'
  AND c.table_name IN ('persons', 'properties', 'leads', 'arca_issuers')

UNION ALL
SELECT 'sigue un índice sobre isActive', i.indexname
FROM pg_indexes i
WHERE i.schemaname = 'public' AND i.tablename IN ('persons', 'properties', 'leads', 'arca_issuers') AND i.indexdef ILIKE '%isActive%'

UNION ALL
-- Se conservan donde significa otra cosa (pausa, interruptor, vencido o cuenta de acceso).
SELECT 'falta isActive donde significa otra cosa', v.tabla
FROM (VALUES
  ('provider_profiles'), ('services'), ('ticket_categories'), ('contract_templates'), ('email_templates'), ('pipelines'),
  ('report_schedules'), ('key_sets'), ('financial_accounts'), ('inquilino_credentials'), ('arca_certificates'), ('contracts'),
  ('users'), ('tenants')
) AS v(tabla)
WHERE NOT EXISTS (
  SELECT 1 FROM information_schema.columns c WHERE c.table_name = v.tabla AND c.column_name = 'isActive'
)

UNION ALL
-- Lo eliminado sigue eliminado: las personas, propiedades y emisores de la semilla que tenían la baja la conservan.
SELECT 'cambió la eliminación de una persona', e.id
FROM (VALUES ('p11', true), ('p12', true), ('p13', false), ('p14', true), ('p15', true), ('p16', false), ('p17', true), ('p18', true)) AS e(id, eliminada)
LEFT JOIN "persons" p ON p."id" = e.id
WHERE p."id" IS NULL OR (p."deletedAt" IS NOT NULL) <> e.eliminada

UNION ALL
SELECT 'cambió la eliminación de un emisor', e.id
FROM (VALUES ('iss-a', false), ('iss-b', false), ('iss-a2', true), ('iss-a3', true)) AS e(id, eliminado)
LEFT JOIN "arca_issuers" i ON i."id" = e.id
WHERE i."id" IS NULL OR (i."deletedAt" IS NOT NULL) <> e.eliminado;
