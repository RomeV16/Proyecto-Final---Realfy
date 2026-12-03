-- Última semilla: deja los datos sintéticos como los deja el relleno de la API antes del retiro del texto en claro. A toda
-- persona y cuenta con texto en claro y sin copia cifrada le pone una copia ficticia (sin valor real: tiene la forma de un
-- sobre, `RFYV` + formato + versión + nonce + un bloque + etiqueta, pero no abre), y a toda persona con datos bancarios
-- deprecados y sin cuenta le crea la cuenta que ya le habría creado la migración de las cuentas. Así la guarda de la
-- migración del retiro pasa por sus propios medios, sin ningún atajo. Además agrega tres personas y dos cuentas para ensayar
-- el vaciado, una de ellas con las columnas deprecadas en blanco. Todo es inventado.
-- El nombre la deja después de las demás: su ancla no puede ir hacia atrás.
-- esquema: 20261203061300_identidad_cifrada_unicos

BEGIN;
INSERT INTO "persons" ("id", "firstName", "lastName", "tenantId", "cuit", "dni", "createdAt", "updatedAt") VALUES
  ('retiro-1', 'Retiro', 'ConCifrado', 'tenant-a', '20300004017', '30000401', '2026-03-01 10:00:00', now()),
  ('retiro-2', 'Retiro', 'SoloCuit', 'tenant-a', '20300004025', NULL, '2026-03-02 10:00:00', now());
-- Una ficha con las columnas bancarias deprecadas en blanco ('' y espacios) y sin cuenta: la migración de las cuentas nunca
-- les creó una, y la guarda las tiene que dejar pasar y vaciarlas.
INSERT INTO "persons" ("id", "firstName", "lastName", "tenantId", "cbu", "bankAlias", "bankName", "createdAt", "updatedAt") VALUES
  ('retiro-3', 'Retiro', 'EnBlanco', 'tenant-a', '', '   ', '', '2026-03-03 10:00:00', now());
INSERT INTO "person_bank_accounts" ("id", "tenantId", "personId", "currency", "cbu", "alias", "holder", "isDefault", "updatedAt") VALUES
  ('retiro-a1', 'tenant-a', 'retiro-1', 'ARS', '0000000000000000004011', 'retiro.alias.uno', 'Titular Retiro Uno', true, now()),
  ('retiro-a2', 'tenant-a', 'retiro-2', 'ARS', '0000000000000000004022', NULL, NULL, true, now());

-- Las cuentas que le faltan a una persona con datos bancarios reales en las columnas deprecadas.
INSERT INTO "person_bank_accounts" ("id", "tenantId", "personId", "currency", "cbu", "alias", "isDefault", "updatedAt")
SELECT 'retiro-dep-' || p.id, p."tenantId", p.id, 'ARS', NULLIF(btrim(p.cbu), ''), NULLIF(btrim(p."bankAlias"), ''), true, now()
FROM "persons" p
WHERE (NULLIF(btrim(p.cbu), '') IS NOT NULL OR NULLIF(btrim(p."bankAlias"), '') IS NOT NULL OR NULLIF(btrim(p."bankName"), '') IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM "person_bank_accounts" a WHERE a."personId" = p.id);

-- La copia cifrada ficticia: 7 de cabecera, 12 de nonce, 32 de bloque y 16 de etiqueta.
UPDATE "persons" SET "cuitEnc" = decode('5246595601000100' || repeat('00', 59), 'hex') WHERE cuit IS NOT NULL AND "cuitEnc" IS NULL;
UPDATE "persons" SET "dniEnc" = decode('5246595601000100' || repeat('00', 59), 'hex') WHERE dni IS NOT NULL AND "dniEnc" IS NULL;
UPDATE "person_bank_accounts" SET "cbuEnc" = decode('5246595601000100' || repeat('00', 59), 'hex') WHERE cbu IS NOT NULL AND "cbuEnc" IS NULL;
UPDATE "person_bank_accounts" SET "aliasEnc" = decode('5246595601000100' || repeat('00', 59), 'hex') WHERE alias IS NOT NULL AND "aliasEnc" IS NULL;
UPDATE "person_bank_accounts" SET "holderEnc" = decode('5246595601000100' || repeat('00', 59), 'hex') WHERE holder IS NOT NULL AND "holderEnc" IS NULL;
COMMIT;
