-- migracion: 20261203062700_retiro_del_texto_en_claro
-- Retiro del texto en claro de los datos personales (ADR-0027): desaparecen los disparadores de transición y sus funciones, y
-- la auditoría queda con su versión de clave y sus dos índices parciales. Lo que vacía el texto y el disparador que no deja
-- texto junto al cifrado ya no se puede comprobar acá: la migración eliminacion_de_las_columnas_en_claro (verificación 92) borra
-- las columnas, ese disparador y la función realfy_pii_envelope_ok en el mismo ensayo. Devuelve filas SOLO si algo salió mal.

SELECT 'queda un disparador de transición', t.tgname
FROM pg_trigger t
WHERE t.tgname IN ('persons_pii_stale', 'person_bank_accounts_pii_stale') AND NOT t.tgisinternal

UNION ALL
SELECT 'queda una función de transición', p.proname
FROM pg_proc p
WHERE p.proname IN ('realfy_pii_stale_persons', 'realfy_pii_stale_person_bank_accounts')

UNION ALL
-- Auditoría sellada: la columna existe, es SMALLINT y todas las filas anteriores quedan sin revisar (las sella el relleno).
SELECT 'falta la versión de clave de la auditoría o no es SMALLINT', 'audit_logs.piiKeyVersion'
WHERE NOT EXISTS (
  SELECT 1 FROM information_schema.columns c
  WHERE c.table_name = 'audit_logs' AND c.column_name = 'piiKeyVersion' AND c.data_type = 'smallint' AND c.is_nullable = 'YES'
)

UNION ALL
SELECT 'registro de auditoría anterior ya marcado como revisado', a.id
FROM "audit_logs" a
WHERE a."piiKeyVersion" IS NOT NULL

UNION ALL
SELECT 'falta un índice parcial de la auditoría', i.nombre
FROM (VALUES ('audit_logs_pii_key_version_idx'), ('audit_logs_pii_pending_idx')) AS i(nombre)
WHERE NOT EXISTS (
  SELECT 1 FROM pg_index ix JOIN pg_class c ON c.oid = ix.indexrelid
  WHERE c.relname = i.nombre AND ix.indpred IS NOT NULL AND NOT ix.indisunique
);
