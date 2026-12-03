-- Retiro del texto en claro de los datos personales (ADR-0027, PR5). Desde acá el CUIT, el DNI, el CBU, el alias y el titular
-- viven solo cifrados; las columnas en claro quedan sin uso (el cliente las ignora) y se eliminan en una versión posterior.
--
-- El orden importa: primero se quitan los disparadores de transición (si siguieran, vaciar el texto dispararía el vaciado
-- del cifrado), después se comprueba que no falta ninguna copia cifrada y recién entonces se vacía el texto.

DROP TRIGGER persons_pii_stale ON "persons";
DROP FUNCTION realfy_pii_stale_persons();
DROP TRIGGER person_bank_accounts_pii_stale ON "person_bank_accounts";
DROP FUNCTION realfy_pii_stale_person_bank_accounts();

-- Guarda: una base con texto en claro sin su copia cifrada no se migra. El relleno de la API (o el comando
-- `cifrar-datos-personales --base <nombre> --aplicar` de la versión anterior) tiene que haber terminado antes. Falla toda la
-- migración y no cambia nada. Solo el ensayo de migraciones, con datos sintéticos que nunca se cifraron, pide conservar ese
-- texto creando en su base descartable la tabla marcadora `realfy_ensayo_conservar_texto` (no existe en ningún ambiente real).
DO $$
DECLARE
  personas integer;
  cuentas integer;
  deprecadas integer;
  conservar boolean := to_regclass('public.realfy_ensayo_conservar_texto') IS NOT NULL;
BEGIN
  SELECT count(*) INTO personas FROM "persons"
   WHERE (cuit IS NOT NULL AND "cuitEnc" IS NULL) OR (dni IS NOT NULL AND "dniEnc" IS NULL);
  SELECT count(*) INTO cuentas FROM "person_bank_accounts"
   WHERE (cbu IS NOT NULL AND "cbuEnc" IS NULL) OR (alias IS NOT NULL AND "aliasEnc" IS NULL) OR (holder IS NOT NULL AND "holderEnc" IS NULL);
  -- Las columnas bancarias deprecadas de la persona solo se vacían si la fuente única (person_bank_accounts) tiene una cuenta suya.
  SELECT count(*) INTO deprecadas FROM "persons" p
   WHERE (p.cbu IS NOT NULL OR p."bankAlias" IS NOT NULL OR p."bankName" IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM "person_bank_accounts" a WHERE a."personId" = p.id);
  IF (personas > 0 OR cuentas > 0 OR deprecadas > 0) AND NOT conservar THEN
    RAISE EXCEPTION 'Retiro del texto en claro: % personas y % cuentas bancarias todavía no tienen su copia cifrada y % personas tienen datos bancarios deprecados sin cuenta en person_bank_accounts. Dejá que termine el relleno de la versión anterior (node dist/main cifrar-datos-personales --verificar da 0 pendientes) y volvé a desplegar. Si Prisma marcó esta migración como fallida: prisma migrate resolve --rolled-back 20261203025700_retiro_del_texto_en_claro.', personas, cuentas, deprecadas;
  END IF;
END $$;

-- Se vacía el texto solo donde hay cifrado; una fila sin cifrado (únicamente posible en el ensayo) conserva el suyo.
UPDATE "persons" SET cuit = NULL WHERE cuit IS NOT NULL AND "cuitEnc" IS NOT NULL;
UPDATE "persons" SET dni = NULL WHERE dni IS NOT NULL AND "dniEnc" IS NOT NULL;
-- Deprecadas: la fuente única es person_bank_accounts (la migración de las cuentas ya las copió). Se vacían solo si la persona
-- tiene una cuenta (la guarda de arriba ya frenó al resto; en el ensayo, sin cuenta, el valor se conserva).
UPDATE "persons" p SET cbu = NULL, "bankAlias" = NULL, "bankName" = NULL
 WHERE (p.cbu IS NOT NULL OR p."bankAlias" IS NOT NULL OR p."bankName" IS NOT NULL)
   AND EXISTS (SELECT 1 FROM "person_bank_accounts" a WHERE a."personId" = p.id);
UPDATE "person_bank_accounts" SET cbu = NULL WHERE cbu IS NOT NULL AND "cbuEnc" IS NOT NULL;
UPDATE "person_bank_accounts" SET alias = NULL WHERE alias IS NOT NULL AND "aliasEnc" IS NOT NULL;
UPDATE "person_bank_accounts" SET holder = NULL WHERE holder IS NOT NULL AND "holderEnc" IS NOT NULL;

-- Si vuelve una imagen que escribe el texto en claro (la versión anterior), el texto no queda donde hay cifrado.
CREATE FUNCTION realfy_pii_plaintext_null() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'persons' THEN
    IF NEW."cuitEnc" IS NOT NULL THEN NEW.cuit := NULL; END IF;
    IF NEW."dniEnc" IS NOT NULL THEN NEW.dni := NULL; END IF;
  ELSE
    IF NEW."cbuEnc" IS NOT NULL THEN NEW.cbu := NULL; END IF;
    IF NEW."aliasEnc" IS NOT NULL THEN NEW.alias := NULL; END IF;
    IF NEW."holderEnc" IS NOT NULL THEN NEW.holder := NULL; END IF;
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
