-- Retiro del texto en claro de los datos personales (ADR-0027, PR5). Desde acá el CUIT, el DNI, el CBU, el alias y el titular
-- viven solo cifrados; las columnas en claro quedan sin uso (el cliente las ignora) y se eliminan en una versión posterior.
--
-- El orden importa: primero se quitan los disparadores de transición (si siguieran, vaciar el texto dispararía el vaciado
-- del cifrado), después se comprueba que no falta ninguna copia cifrada y recién entonces se vacía el texto.

DROP TRIGGER persons_pii_stale ON "persons";
DROP FUNCTION realfy_pii_stale_persons();
DROP TRIGGER person_bank_accounts_pii_stale ON "person_bank_accounts";
DROP FUNCTION realfy_pii_stale_person_bank_accounts();

-- Guarda: una base con texto en claro sin una copia cifrada válida no se migra. El relleno de la API (o el comando
-- `cifrar-datos-personales --base <nombre> --aplicar` de la versión anterior) tiene que haber terminado antes, y su
-- `--verificar` tiene que dar 0 pendientes y 0 discrepancias. La guarda no puede descifrar, pero sí comprobar la forma del
-- sobre de un campo (`RFYV`, formato, versión de la clave, nonce, bloques de 32 bytes y etiqueta): una copia ausente,
-- vacía o truncada, que solo puede venir de un defecto, tampoco permite vaciar el texto. No tiene atajos: ningún ambiente
-- ni base de ensayo se saltea la guarda (el ensayo trae sus copias cifradas ficticias, con la forma de un sobre).
-- Falla toda la migración y no cambia nada: Prisma corre el archivo en una sola transacción.
-- Es una función de la base (no temporal) porque el disparador de más abajo usa la misma comprobación: un cifrado con una forma
-- inválida no justifica vaciar el texto.
CREATE FUNCTION realfy_pii_envelope_ok(sobre bytea) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT sobre IS NOT NULL
     AND length(sobre) >= 67
     AND substring(sobre from 1 for 4) = 'RFYV'::bytea
     AND (length(sobre) - 35) % 32 = 0
$$;

DO $$
DECLARE
  personas integer;
  cuentas integer;
  deprecadas integer;
BEGIN
  SELECT count(*) INTO personas FROM "persons"
   WHERE (cuit IS NOT NULL AND NOT realfy_pii_envelope_ok("cuitEnc")) OR (dni IS NOT NULL AND NOT realfy_pii_envelope_ok("dniEnc"));
  SELECT count(*) INTO cuentas FROM "person_bank_accounts"
   WHERE (cbu IS NOT NULL AND NOT realfy_pii_envelope_ok("cbuEnc")) OR (alias IS NOT NULL AND NOT realfy_pii_envelope_ok("aliasEnc"))
      OR (holder IS NOT NULL AND NOT realfy_pii_envelope_ok("holderEnc"));
  -- Las columnas bancarias deprecadas de la persona solo se vacían si la fuente única (person_bank_accounts) tiene una cuenta suya.
  -- Un valor vacío o de solo espacios no es un dato (la migración de las cuentas del 31/10 tampoco le creó una cuenta): se vacía.
  SELECT count(*) INTO deprecadas FROM "persons" p
   WHERE (NULLIF(btrim(p.cbu), '') IS NOT NULL OR NULLIF(btrim(p."bankAlias"), '') IS NOT NULL OR NULLIF(btrim(p."bankName"), '') IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM "person_bank_accounts" a WHERE a."personId" = p.id);
  IF personas > 0 OR cuentas > 0 OR deprecadas > 0 THEN
    RAISE EXCEPTION 'Retiro del texto en claro: % personas y % cuentas bancarias todavía no tienen su copia cifrada válida (ausente o con la forma de un sobre inválida) y % personas tienen datos bancarios deprecados sin cuenta en person_bank_accounts. Dejá que termine el relleno de la versión anterior (node dist/main cifrar-datos-personales --verificar da 0 pendientes y 0 discrepancias) y volvé a desplegar; para una persona con un dato bancario real y sin cuenta, creá la cuenta por la API. Si Prisma marcó esta migración como fallida: prisma migrate resolve --rolled-back 20261203062700_retiro_del_texto_en_claro.', personas, cuentas, deprecadas;
  END IF;
END $$;

-- Se vacía el texto solo donde hay una copia cifrada válida (la guarda ya comprobó que no queda otro caso).
UPDATE "persons" SET cuit = NULL WHERE cuit IS NOT NULL AND realfy_pii_envelope_ok("cuitEnc");
UPDATE "persons" SET dni = NULL WHERE dni IS NOT NULL AND realfy_pii_envelope_ok("dniEnc");
-- Deprecadas: la fuente única es person_bank_accounts (la migración de las cuentas ya las copió). La guarda ya frenó a toda
-- persona con un valor real y sin cuenta: lo que queda tiene cuenta o son valores en blanco, sin ningún dato que perder.
UPDATE "persons" SET cbu = NULL, "bankAlias" = NULL, "bankName" = NULL
 WHERE cbu IS NOT NULL OR "bankAlias" IS NOT NULL OR "bankName" IS NOT NULL;
UPDATE "person_bank_accounts" SET cbu = NULL WHERE cbu IS NOT NULL AND realfy_pii_envelope_ok("cbuEnc");
UPDATE "person_bank_accounts" SET alias = NULL WHERE alias IS NOT NULL AND realfy_pii_envelope_ok("aliasEnc");
UPDATE "person_bank_accounts" SET holder = NULL WHERE holder IS NOT NULL AND realfy_pii_envelope_ok("holderEnc");

-- Si vuelve una imagen que escribe el texto en claro (la versión anterior), el texto no queda donde hay una copia cifrada válida.
CREATE FUNCTION realfy_pii_plaintext_null() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'persons' THEN
    IF realfy_pii_envelope_ok(NEW."cuitEnc") THEN NEW.cuit := NULL; END IF;
    IF realfy_pii_envelope_ok(NEW."dniEnc") THEN NEW.dni := NULL; END IF;
  ELSE
    IF realfy_pii_envelope_ok(NEW."cbuEnc") THEN NEW.cbu := NULL; END IF;
    IF realfy_pii_envelope_ok(NEW."aliasEnc") THEN NEW.alias := NULL; END IF;
    IF realfy_pii_envelope_ok(NEW."holderEnc") THEN NEW.holder := NULL; END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER persons_pii_plaintext_null BEFORE INSERT OR UPDATE ON "persons"
  FOR EACH ROW EXECUTE FUNCTION realfy_pii_plaintext_null();
CREATE TRIGGER person_bank_accounts_pii_plaintext_null BEFORE INSERT OR UPDATE ON "person_bank_accounts"
  FOR EACH ROW EXECUTE FUNCTION realfy_pii_plaintext_null();

-- Auditoría sellada: NULL = todavía sin revisar (el relleno la sella), 0 = revisada sin datos sellados, N = sellada con la
-- versión N de la clave. El primer índice parcial deja a KEY_VERSIONS_IN_USE leer solo las selladas; el segundo, al relleno
-- encontrar las pendientes sin recorrer la bitácora (queda vacío cuando termina).
ALTER TABLE "audit_logs" ADD COLUMN "piiKeyVersion" SMALLINT;
CREATE INDEX "audit_logs_pii_key_version_idx" ON "audit_logs"("piiKeyVersion") WHERE "piiKeyVersion" > 0;
CREATE INDEX "audit_logs_pii_pending_idx" ON "audit_logs"("id") WHERE "piiKeyVersion" IS NULL;
