-- migracion: 20261203062700_retiro_del_texto_en_claro
-- Retiro del texto en claro de los datos personales (ADR-0027): el texto se vacía solo donde hay cifrado, las columnas
-- bancarias deprecadas de la persona quedan vacías sin perder lo que ya estaba en person_bank_accounts, los disparadores de
-- transición desaparecen y entra el que no deja texto donde hay cifrado. La guarda no tiene atajos: la
-- semilla seed-zzz-retiro-del-texto-en-claro.sql trae las copias cifradas ficticias (con la forma de un sobre) y las cuentas
-- que le faltaban a las personas con datos bancarios deprecados. Devuelve filas SOLO si algo salió mal.

-- El disparador nuevo se prueba sobre filas que traen texto y cifrado a la vez, en un bloque que se deshace.
CREATE TEMP TABLE retiro_sonda (problema text, detalle text);

DO $$
DECLARE
  texto_queda boolean;
  texto_sale boolean;
BEGIN
  BEGIN
    -- El disparador nuevo: texto y cifrado a la vez en un alta, o un texto nuevo en una fila con cifrado, no dejan texto.
    INSERT INTO "persons" ("id", "firstName", "lastName", "tenantId", "cuit", "dni", "cuitEnc", "dniEnc", "updatedAt")
      VALUES ('retiro-sonda', 'Sonda', 'Retiro', 'tenant-a', '20300004033', '30000403', decode('5246595601000100' || repeat('00', 59), 'hex'), decode('5246595601000100' || repeat('00', 59), 'hex'), now());
    SELECT p.cuit IS NULL AND p.dni IS NULL INTO texto_sale FROM "persons" p WHERE p.id = 'retiro-sonda';
    IF NOT texto_sale THEN INSERT INTO retiro_sonda VALUES ('el disparador dejó texto junto al cifrado en un alta', 'persons'); END IF;
    UPDATE "persons" SET cuit = '20300004041' WHERE id = 'retiro-sonda';
    SELECT p.cuit IS NULL INTO texto_sale FROM "persons" p WHERE p.id = 'retiro-sonda';
    IF NOT texto_sale THEN INSERT INTO retiro_sonda VALUES ('el disparador dejó texto nuevo junto al cifrado en una edición', 'persons'); END IF;
    -- Sin cifrado, el disparador no toca el texto.
    UPDATE "persons" SET "cuitEnc" = NULL, cuit = '20300004041' WHERE id = 'retiro-sonda';
    SELECT p.cuit IS NOT NULL INTO texto_queda FROM "persons" p WHERE p.id = 'retiro-sonda';
    IF NOT texto_queda THEN INSERT INTO retiro_sonda VALUES ('el disparador vació un texto que no tiene cifrado', 'persons'); END IF;
    INSERT INTO "person_bank_accounts" ("id", "tenantId", "personId", "currency", "cbu", "alias", "holder", "cbuEnc", "aliasEnc", "holderEnc", "updatedAt")
      VALUES ('retiro-sonda-a', 'tenant-a', 'retiro-sonda', 'ARS', '0000000000000000009999', 'sonda.alias', 'Titular Sonda', decode('5246595601000100' || repeat('00', 59), 'hex'), decode('5246595601000100' || repeat('00', 59), 'hex'), decode('5246595601000100' || repeat('00', 59), 'hex'), now());
    SELECT a.cbu IS NULL AND a.alias IS NULL AND a.holder IS NULL INTO texto_sale FROM "person_bank_accounts" a WHERE a.id = 'retiro-sonda-a';
    IF NOT texto_sale THEN INSERT INTO retiro_sonda VALUES ('el disparador dejó texto junto al cifrado en una cuenta', 'person_bank_accounts'); END IF;
    RAISE EXCEPTION 'deshacer la sonda' USING ERRCODE = 'XX999';
  EXCEPTION WHEN SQLSTATE 'XX999' THEN
    NULL;
  END;
END $$;

SELECT problema, detalle FROM retiro_sonda

UNION ALL
SELECT 'queda un disparador de transición', t.tgname
FROM pg_trigger t
WHERE t.tgname IN ('persons_pii_stale', 'person_bank_accounts_pii_stale') AND NOT t.tgisinternal

UNION ALL
SELECT 'queda una función de transición', p.proname
FROM pg_proc p
WHERE p.proname IN ('realfy_pii_stale_persons', 'realfy_pii_stale_person_bank_accounts')

UNION ALL
SELECT 'falta el disparador que no deja texto junto al cifrado', d.nombre
FROM (VALUES ('persons_pii_plaintext_null', 'persons'), ('person_bank_accounts_pii_plaintext_null', 'person_bank_accounts')) AS d(nombre, tabla)
WHERE NOT EXISTS (
  SELECT 1 FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid
  WHERE tg.tgname = d.nombre AND c.relname = d.tabla AND NOT tg.tgisinternal
)

UNION ALL
SELECT 'falta la función realfy_pii_plaintext_null', 'realfy_pii_plaintext_null'
WHERE NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.proname = 'realfy_pii_plaintext_null')

UNION ALL
-- Después de la migración no hay texto en claro donde hay cifrado.
SELECT 'texto en claro junto a su cifrado', 'persons ' || p.id
FROM "persons" p
WHERE (p.cuit IS NOT NULL AND p."cuitEnc" IS NOT NULL) OR (p.dni IS NOT NULL AND p."dniEnc" IS NOT NULL)

UNION ALL
SELECT 'texto en claro junto a su cifrado', 'person_bank_accounts ' || a.id
FROM "person_bank_accounts" a
WHERE (a.cbu IS NOT NULL AND a."cbuEnc" IS NOT NULL) OR (a.alias IS NOT NULL AND a."aliasEnc" IS NOT NULL)
   OR (a.holder IS NOT NULL AND a."holderEnc" IS NOT NULL)

UNION ALL
-- Las columnas deprecadas de la persona quedan vacías en toda persona con cuenta.
SELECT 'columna bancaria deprecada con datos de una persona con cuenta', 'persons ' || p.id
FROM "persons" p
WHERE (p.cbu IS NOT NULL OR p."bankAlias" IS NOT NULL OR p."bankName" IS NOT NULL)
  AND EXISTS (SELECT 1 FROM "person_bank_accounts" a WHERE a."personId" = p.id)

UNION ALL
-- Las que no tenían cuenta recibieron una de la semilla (con su CBU) y también quedaron vacías: nadie perdió el dato.
SELECT 'la persona sin cuenta perdió su dato bancario deprecado', 'persons ' || v.persona
FROM (VALUES ('p02', '0000000000000000000002'), ('p09', '0000000000000000000009'), ('p10', '0000000000000000000010')) AS v(persona, cbu)
WHERE NOT EXISTS (SELECT 1 FROM "person_bank_accounts" a WHERE a."personId" = v.persona AND a.cbu IS NULL AND a."cbuEnc" IS NOT NULL)

UNION ALL
-- ...y lo que tenían p01 y pb1 (cuenta con el mismo CBU y alias en la semilla) estaba en su cuenta antes de vaciarse (el texto de la cuenta ya salió: queda su copia cifrada).
SELECT 'el valor bancario deprecado no estaba en person_bank_accounts', v.persona || ' ' || v.campo
FROM (VALUES
  ('p01', 'cbu', '0000000000000000000001'), ('p01', 'alias', 'alias.uno'),
  ('pb1', 'cbu', '0000000000000000000101'), ('pb1', 'alias', 'alias.b.uno')
) AS v(persona, campo, valor)
WHERE NOT EXISTS (
  SELECT 1 FROM "person_bank_accounts" a
  WHERE a."personId" = v.persona AND ((v.campo = 'cbu' AND a."cbuEnc" IS NOT NULL) OR (v.campo = 'alias' AND a."aliasEnc" IS NOT NULL))
)

UNION ALL
-- La semilla de este retiro: el texto salió y la copia cifrada ficticia quedó tal como estaba (67 bytes, con su marca).
SELECT 'la persona conserva su texto o perdió el cifrado', 'persons ' || p.id
FROM "persons" p
WHERE p.id IN ('retiro-1', 'retiro-2')
  AND (p.cuit IS NOT NULL OR p.dni IS NOT NULL OR length(p."cuitEnc") <> 67 OR (p.id = 'retiro-1' AND length(p."dniEnc") <> 67))

UNION ALL
SELECT 'la ficha con las columnas bancarias en blanco las conserva', 'persons retiro-3'
FROM "persons" p
WHERE p.id = 'retiro-3' AND (p.cbu IS NOT NULL OR p."bankAlias" IS NOT NULL OR p."bankName" IS NOT NULL)

UNION ALL
SELECT 'la cuenta conserva su texto o perdió el cifrado', 'person_bank_accounts ' || a.id
FROM "person_bank_accounts" a
WHERE a.id IN ('retiro-a1', 'retiro-a2')
  AND (a.cbu IS NOT NULL OR a.alias IS NOT NULL OR a.holder IS NOT NULL OR length(a."cbuEnc") <> 67
       OR (a.id = 'retiro-a1' AND (length(a."aliasEnc") <> 67 OR length(a."holderEnc") <> 67)))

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
