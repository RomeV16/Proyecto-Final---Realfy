-- migracion: 20261202005006_datos_personales_cifrados
-- Datos personales cifrados, fase de expansión (ADR-0027): solo agrega columnas, índices no únicos, la versión de índice de
-- cada inmobiliaria y los disparadores de transición. Ninguna fila cambia: todo el cifrado queda en NULL (lo repone el
-- relleno de la API, que no corre en el ensayo), las inmobiliarias quedan en la versión 1 y los conteos son los de siempre
-- (los fija la verificación 02). Devuelve filas SOLO si algo salió mal.

-- El disparador que vacía el cifrado cuando un escritor viejo cambia el texto se prueba dentro de una subtransacción que
-- se deshace: la fila de la semilla no cambia.
CREATE TEMP TABLE pii_sonda (problema text, detalle text);

DO $$
DECLARE
  fila record;
  cuenta record;
  vacio boolean;
  intacto boolean;
  cuenta_vacia boolean;
  parcial boolean;
  parcial_cuenta boolean;
BEGIN
  SELECT id INTO fila FROM "persons" WHERE cuit IS NOT NULL ORDER BY id LIMIT 1;
  SELECT id INTO cuenta FROM "person_bank_accounts" WHERE cbu IS NOT NULL ORDER BY id LIMIT 1;
  BEGIN
    IF fila.id IS NOT NULL THEN
      -- Un escritor nuevo: cambia el texto y el cifrado a la vez, y el disparador no actúa.
      UPDATE "persons" SET cuit = cuit || '-n', "cuitEnc" = '\x01'::bytea, "cuitBidx" = 'a' WHERE id = fila.id;
      SELECT "cuitEnc" IS NOT NULL AND "cuitBidx" IS NOT NULL INTO intacto FROM "persons" WHERE id = fila.id;
      -- Un escritor viejo: cambia el texto y deja el cifrado como estaba, y el disparador lo vacía con los índices.
      UPDATE "persons" SET cuit = cuit || '-v' WHERE id = fila.id;
      SELECT "cuitEnc" IS NULL AND "dniEnc" IS NULL AND "cuitBidx" IS NULL AND "dniBidx" IS NULL AND "cuilDniBidx" IS NULL
        INTO vacio FROM "persons" WHERE id = fila.id;
      IF NOT intacto THEN INSERT INTO pii_sonda VALUES ('el disparador de personas vació un cifrado escrito junto con el texto', fila.id); END IF;
      IF NOT vacio THEN INSERT INTO pii_sonda VALUES ('el disparador de personas no vació el cifrado de un escritor viejo', fila.id); END IF;
    END IF;
    IF cuenta.id IS NOT NULL THEN
      UPDATE "person_bank_accounts" SET cbu = cbu || 'x', "cbuEnc" = '\x01'::bytea WHERE id = cuenta.id;
      SELECT "cbuEnc" IS NOT NULL INTO intacto FROM "person_bank_accounts" WHERE id = cuenta.id;
      UPDATE "person_bank_accounts" SET cbu = cbu || 'y' WHERE id = cuenta.id;
      SELECT "cbuEnc" IS NULL AND "aliasEnc" IS NULL AND "holderEnc" IS NULL INTO cuenta_vacia FROM "person_bank_accounts" WHERE id = cuenta.id;
      IF NOT intacto THEN INSERT INTO pii_sonda VALUES ('el disparador de cuentas vació un cifrado escrito junto con el texto', cuenta.id); END IF;
      IF NOT cuenta_vacia THEN INSERT INTO pii_sonda VALUES ('el disparador de cuentas no vació el cifrado de un escritor viejo', cuenta.id); END IF;
    END IF;
    IF fila.id IS NOT NULL THEN
      -- Cambio parcial: cambia el texto del CUIT sin su cifrado y el del DNI con el suyo; solo el cifrado del CUIT queda vacío.
      UPDATE "persons" SET "cuitEnc" = '\x01'::bytea, "dniEnc" = '\x02'::bytea WHERE id = fila.id;
      UPDATE "persons" SET cuit = cuit || '-p', dni = COALESCE(dni, '') || '9', "dniEnc" = '\x03'::bytea WHERE id = fila.id;
      SELECT "cuitEnc" IS NULL AND "dniEnc" = '\x03'::bytea INTO parcial FROM "persons" WHERE id = fila.id;
      IF NOT parcial THEN INSERT INTO pii_sonda VALUES ('el disparador de personas no decidió por columna', fila.id); END IF;
    END IF;
    IF cuenta.id IS NOT NULL THEN
      UPDATE "person_bank_accounts" SET "cbuEnc" = '\x01'::bytea, "aliasEnc" = '\x02'::bytea, "holderEnc" = '\x03'::bytea WHERE id = cuenta.id;
      UPDATE "person_bank_accounts" SET cbu = cbu || 'z', alias = COALESCE(alias, '') || 'z', "aliasEnc" = '\x04'::bytea WHERE id = cuenta.id;
      SELECT "cbuEnc" IS NULL AND "aliasEnc" = '\x04'::bytea AND "holderEnc" = '\x03'::bytea INTO parcial_cuenta
        FROM "person_bank_accounts" WHERE id = cuenta.id;
      IF NOT parcial_cuenta THEN INSERT INTO pii_sonda VALUES ('el disparador de cuentas no decidió por columna', cuenta.id); END IF;
    END IF;
    RAISE EXCEPTION 'deshacer la sonda' USING ERRCODE = 'XX999';
  EXCEPTION WHEN SQLSTATE 'XX999' THEN
    NULL;
  END;
END $$;

SELECT problema, detalle FROM pii_sonda

UNION ALL
SELECT 'falta una columna', t.tabla || '.' || t.columna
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
SELECT 'falta un disparador de transición', d.nombre
FROM (VALUES ('persons_pii_stale', 'persons'), ('person_bank_accounts_pii_stale', 'person_bank_accounts')) AS d(nombre, tabla)
WHERE NOT EXISTS (
  SELECT 1 FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid WHERE tg.tgname = d.nombre AND c.relname = d.tabla AND NOT tg.tgisinternal
)

UNION ALL
SELECT 'cifrado con datos tras la migración', 'persons ' || p.id
FROM "persons" p
WHERE p.id NOT LIKE 'ident-%'  -- las de seed-xz-identidad-cifrada.sql traen índices inventados a propósito
  AND (p."cuitEnc" IS NOT NULL OR p."dniEnc" IS NOT NULL OR p."cuitBidx" IS NOT NULL OR p."dniBidx" IS NOT NULL OR p."cuilDniBidx" IS NOT NULL)

UNION ALL
SELECT 'cifrado con datos tras la migración', 'person_bank_accounts ' || a.id
FROM "person_bank_accounts" a
WHERE a."cbuEnc" IS NOT NULL OR a."aliasEnc" IS NOT NULL OR a."holderEnc" IS NOT NULL

UNION ALL
SELECT 'inmobiliaria fuera de la versión de índice 1', t.id
FROM "tenants" t
WHERE t."piiIndexKeyVersion" <> 1

UNION ALL
SELECT 'el texto en claro cambió con la sonda', 'persons ' || p.id
FROM "persons" p
WHERE p.cuit ~ '-[nv]$'

UNION ALL
SELECT 'el texto en claro cambió con la sonda', 'person_bank_accounts ' || a.id
FROM "person_bank_accounts" a
WHERE a.cbu ~ '[xy]$';
