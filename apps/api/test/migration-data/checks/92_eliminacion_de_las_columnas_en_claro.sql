-- migracion: 20261203064100_eliminacion_de_las_columnas_en_claro
-- Eliminación de las columnas en claro de los datos personales (ADR-0027, PR8): ya no existen el CUIT, el DNI, el CBU, el alias,
-- el titular ni las columnas bancarias deprecadas de la persona, ni el único del CUIT, ni el disparador que vaciaba el texto.
-- Las filas de la semilla siguen y conservan lo cifrado (las copias ficticias de seed-zzz-retiro-del-texto-en-claro.sql, con la
-- forma de un sobre: la guarda no tiene atajos). Devuelve filas SOLO si algo salió mal.

SELECT 'sigue existiendo una columna en claro' AS problema, c.table_name || '.' || c.column_name AS detalle
FROM information_schema.columns c
WHERE c.table_schema = 'public'
  AND ((c.table_name = 'persons' AND c.column_name IN ('cuit', 'dni', 'cbu', 'bankAlias', 'bankName'))
    OR (c.table_name = 'person_bank_accounts' AND c.column_name IN ('cbu', 'alias', 'holder')))

UNION ALL
SELECT 'falta una columna cifrada o un índice ciego', v.tabla || '.' || v.columna
FROM (VALUES
  ('persons', 'cuitEnc'), ('persons', 'dniEnc'), ('persons', 'cuitBidx'), ('persons', 'dniBidx'), ('persons', 'cuilDniBidx'),
  ('person_bank_accounts', 'cbuEnc'), ('person_bank_accounts', 'aliasEnc'), ('person_bank_accounts', 'holderEnc'),
  ('person_bank_accounts', 'bankName')
) AS v(tabla, columna)
WHERE NOT EXISTS (
  SELECT 1 FROM information_schema.columns c WHERE c.table_name = v.tabla AND c.column_name = v.columna
)

UNION ALL
SELECT 'sigue el único del CUIT en claro', i.indexname
FROM pg_indexes i
WHERE i.indexname = 'persons_tenantId_cuit_key'

UNION ALL
SELECT 'sigue un disparador del texto en claro', t.tgname
FROM pg_trigger t
WHERE t.tgname IN ('persons_pii_plaintext_null', 'person_bank_accounts_pii_plaintext_null') AND NOT t.tgisinternal

UNION ALL
SELECT 'sigue una función del texto en claro', p.proname
FROM pg_proc p
WHERE p.proname IN ('realfy_pii_plaintext_null', 'realfy_pii_envelope_ok')

UNION ALL
-- Los únicos de identidad sobre los índices ciegos no se tocan.
SELECT 'falta un único de identidad', n.nombre
FROM (VALUES ('persons_cuitBidx_unique'), ('persons_dniBidx_unique')) AS n(nombre)
WHERE NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.relname = n.nombre)

UNION ALL
-- Las filas de la semilla del retiro siguen y conservan su cifrado (inventado a propósito).
SELECT 'la persona con cifrado perdió el cifrado o desapareció', 'persons retiro-1'
WHERE NOT EXISTS (SELECT 1 FROM "persons" p WHERE p.id = 'retiro-1' AND length(p."cuitEnc") = 67 AND length(p."dniEnc") = 67)

UNION ALL
SELECT 'la persona sin cifrado desapareció', 'persons retiro-2'
WHERE NOT EXISTS (SELECT 1 FROM "persons" p WHERE p.id = 'retiro-2')

UNION ALL
SELECT 'la cuenta con cifrado perdió el cifrado o desapareció', 'person_bank_accounts retiro-a1'
WHERE NOT EXISTS (SELECT 1 FROM "person_bank_accounts" a WHERE a.id = 'retiro-a1' AND length(a."cbuEnc") = 67 AND length(a."aliasEnc") = 67)

UNION ALL
SELECT 'la cuenta sin cifrado desapareció', 'person_bank_accounts retiro-a2'
WHERE NOT EXISTS (SELECT 1 FROM "person_bank_accounts" a WHERE a.id = 'retiro-a2');
