-- migracion: 20261202005006_datos_personales_cifrados
-- Datos personales cifrados, fase de expansión (ADR-0027): agrega columnas, índices no únicos y la versión de índice de cada
-- inmobiliaria. El cifrado queda en NULL (lo repone el relleno de la API, que no corre en el ensayo) y las inmobiliarias
-- quedan en la versión 1. Los disparadores de transición que creó esa migración los quita el retiro del texto en claro
-- (verificación 90), así que acá ya no se prueban. Devuelve filas SOLO si algo salió mal.

SELECT 'falta una columna' AS problema, t.tabla || '.' || t.columna AS detalle
FROM (VALUES
  ('persons', 'cuitEnc'), ('persons', 'dniEnc'), ('persons', 'cuitBidx'), ('persons', 'dniBidx'), ('persons', 'cuilDniBidx'),
  ('person_bank_accounts', 'cbuEnc'), ('person_bank_accounts', 'aliasEnc'), ('person_bank_accounts', 'holderEnc'),
  ('tenants', 'piiIndexKeyVersion')
) AS t(tabla, columna)
WHERE NOT EXISTS (
  SELECT 1 FROM information_schema.columns c WHERE c.table_name = t.tabla AND c.column_name = t.columna
)

UNION ALL
SELECT 'el cifrado no es BYTEA', c.table_name || '.' || c.column_name
FROM information_schema.columns c
WHERE c.table_name IN ('persons', 'person_bank_accounts')
  AND c.column_name IN ('cuitEnc', 'dniEnc', 'cbuEnc', 'aliasEnc', 'holderEnc')
  AND c.data_type <> 'bytea'

UNION ALL
SELECT 'falta un índice de búsqueda o es único', i.nombre
FROM (VALUES ('persons_tenantId_cuitBidx_idx'), ('persons_tenantId_dniBidx_idx'), ('persons_tenantId_cuilDniBidx_idx')) AS i(nombre)
WHERE NOT EXISTS (
  SELECT 1 FROM pg_index ix JOIN pg_class c ON c.oid = ix.indexrelid WHERE c.relname = i.nombre AND NOT ix.indisunique
)

UNION ALL
SELECT 'cifrado con datos tras la migración', 'persons ' || p.id
FROM "persons" p
WHERE p.id NOT LIKE 'ident-%' AND p.id NOT LIKE 'retiro-%'  -- las de seed-yz-identidad-cifrada.sql y seed-zzz-retiro-del-texto-en-claro.sql traen cifrado inventado a propósito
  AND (p."cuitEnc" IS NOT NULL OR p."dniEnc" IS NOT NULL OR p."cuitBidx" IS NOT NULL OR p."dniBidx" IS NOT NULL OR p."cuilDniBidx" IS NOT NULL)

UNION ALL
SELECT 'cifrado con datos tras la migración', 'person_bank_accounts ' || a.id
FROM "person_bank_accounts" a
WHERE a.id NOT LIKE 'retiro-%' AND (a."cbuEnc" IS NOT NULL OR a."aliasEnc" IS NOT NULL OR a."holderEnc" IS NOT NULL)

UNION ALL
SELECT 'inmobiliaria fuera de la versión de índice 1', t.id
FROM "tenants" t
WHERE t."piiIndexKeyVersion" <> 1;
