-- Eliminación de las columnas en claro de los datos personales (ADR-0027, PR8). Desde el retiro del texto en claro el CUIT, el DNI,
-- el CBU, el alias y el titular viven solo cifrados y el cliente de Prisma ya ignoraba estas columnas: ahora se eliminan, con el
-- único (tenantId, cuit), el disparador que vaciaba el texto donde había cifrado y la función que comprobaba la forma del sobre.
--
-- Guarda: una base con texto en claro sin una copia cifrada válida no se migra (es preferible que falle la migración a perder un
-- dato). Usa la misma comprobación que la migración del retiro (la función realfy_pii_envelope_ok, que esa migración dejó creada) y no tiene
-- atajos: ningún ambiente ni base de ensayo se saltea la guarda. Falla toda la migración y no cambia nada: Prisma corre el archivo
-- en una sola transacción.
DO $$
DECLARE
  personas integer;
  cuentas integer;
  deprecadas integer;
  unicos integer;
BEGIN
  SELECT count(*) INTO personas FROM "persons"
   WHERE (cuit IS NOT NULL AND NOT realfy_pii_envelope_ok("cuitEnc")) OR (dni IS NOT NULL AND NOT realfy_pii_envelope_ok("dniEnc"));
  SELECT count(*) INTO cuentas FROM "person_bank_accounts"
   WHERE (cbu IS NOT NULL AND NOT realfy_pii_envelope_ok("cbuEnc")) OR (alias IS NOT NULL AND NOT realfy_pii_envelope_ok("aliasEnc"))
      OR (holder IS NOT NULL AND NOT realfy_pii_envelope_ok("holderEnc"));
  -- Las columnas bancarias deprecadas de la persona ya se copiaron a person_bank_accounts: si queda un valor real sin cuenta, se perdería.
  -- Un valor vacío o de solo espacios no es un dato (como en la migración del retiro): se elimina con la columna.
  SELECT count(*) INTO deprecadas FROM "persons" p
   WHERE (NULLIF(btrim(p.cbu), '') IS NOT NULL OR NULLIF(btrim(p."bankAlias"), '') IS NOT NULL OR NULLIF(btrim(p."bankName"), '') IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM "person_bank_accounts" a WHERE a."personId" = p.id);
  -- La unicidad real de la identidad son los dos únicos parciales sobre los índices ciegos (desde el retiro el único del CUIT en claro
  -- ya no protege nada): si faltan (por ejemplo, borrados a mano al volver atrás una migración anterior), esta migración eliminaría
  -- la última referencia sin que nadie lo note.
  SELECT count(*) INTO unicos FROM pg_indexes
   WHERE schemaname = current_schema() AND tablename = 'persons' AND indexname IN ('persons_cuitBidx_unique', 'persons_dniBidx_unique');
  IF unicos <> 2 THEN
    RAISE EXCEPTION 'Eliminación de las columnas en claro: faltan los únicos de identidad persons_cuitBidx_unique o persons_dniBidx_unique (hay % de 2). Volvé a crearlos como los define la migración 20261203061300_identidad_cifrada_unicos y volvé a desplegar. Si Prisma marcó esta migración como fallida: prisma migrate resolve --rolled-back 20261203064100_eliminacion_de_las_columnas_en_claro.', unicos;
  END IF;
  IF personas > 0 OR cuentas > 0 OR deprecadas > 0 THEN
    RAISE EXCEPTION 'Eliminación de las columnas en claro: % personas y % cuentas bancarias todavía tienen texto sin su copia cifrada válida (ausente o con la forma de un sobre inválida) y % personas tienen datos bancarios deprecados sin cuenta en person_bank_accounts. Dejá que termine el relleno de la versión anterior (node dist/main cifrar-datos-personales --verificar da 0 pendientes y 0 discrepancias) y volvé a desplegar; para una persona con un dato bancario real y sin cuenta, creá la cuenta por la API. Si Prisma marcó esta migración como fallida: prisma migrate resolve --rolled-back 20261203064100_eliminacion_de_las_columnas_en_claro.', personas, cuentas, deprecadas;
  END IF;
END $$;

DROP TRIGGER persons_pii_plaintext_null ON "persons";
DROP TRIGGER person_bank_accounts_pii_plaintext_null ON "person_bank_accounts";
DROP FUNCTION realfy_pii_plaintext_null();
DROP FUNCTION realfy_pii_envelope_ok(bytea);

DROP INDEX "persons_tenantId_cuit_key";

ALTER TABLE "persons" DROP COLUMN "cuit", DROP COLUMN "dni", DROP COLUMN "cbu", DROP COLUMN "bankAlias", DROP COLUMN "bankName";
ALTER TABLE "person_bank_accounts" DROP COLUMN "cbu", DROP COLUMN "alias", DROP COLUMN "holder";
