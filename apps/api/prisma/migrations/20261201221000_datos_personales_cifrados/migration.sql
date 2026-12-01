-- Datos personales cifrados, fase de expansión (ADR-0027): columnas con la copia cifrada del CUIT, el DNI, el CBU, el
-- alias y el titular, y los índices ciegos por inmobiliaria. Solo agrega: ninguna lectura ni ningún único cambia. El
-- código nuevo escribe el texto en claro y el cifrado a la vez; el relleno de la API cifra lo que ya estaba.

-- AlterTable
ALTER TABLE "person_bank_accounts" ADD COLUMN     "aliasEnc" BYTEA,
ADD COLUMN     "cbuEnc" BYTEA,
ADD COLUMN     "holderEnc" BYTEA;

-- AlterTable
ALTER TABLE "persons" ADD COLUMN     "cuilDniBidx" TEXT,
ADD COLUMN     "cuitBidx" TEXT,
ADD COLUMN     "cuitEnc" BYTEA,
ADD COLUMN     "dniBidx" TEXT,
ADD COLUMN     "dniEnc" BYTEA;

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "piiIndexKeyVersion" SMALLINT NOT NULL DEFAULT 1;

-- CreateIndex
CREATE INDEX "persons_tenantId_cuitBidx_idx" ON "persons"("tenantId", "cuitBidx");

-- CreateIndex
CREATE INDEX "persons_tenantId_dniBidx_idx" ON "persons"("tenantId", "dniBidx");

-- CreateIndex
CREATE INDEX "persons_tenantId_cuilDniBidx_idx" ON "persons"("tenantId", "cuilDniBidx");

-- Disparadores de transición: un escritor anterior a este código cambia el texto en claro y no toca el cifrado, que
-- quedaría describiendo el valor viejo. Se decide columna por columna: si el texto de una columna cambia y su cifrado no,
-- se vacía solo ese cifrado (y los índices que dependen de él); el relleno de la API lo vuelve a calcular. Un escritor
-- nuevo cambia el texto y el cifrado a la vez y el disparador no actúa.
CREATE FUNCTION realfy_pii_stale_persons() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  cuit_viejo boolean := NEW.cuit IS DISTINCT FROM OLD.cuit AND NEW."cuitEnc" IS NOT DISTINCT FROM OLD."cuitEnc";
  dni_viejo boolean := NEW.dni IS DISTINCT FROM OLD.dni AND NEW."dniEnc" IS NOT DISTINCT FROM OLD."dniEnc";
BEGIN
  IF cuit_viejo THEN
    NEW."cuitEnc" := NULL; NEW."cuitBidx" := NULL; NEW."cuilDniBidx" := NULL;
    -- El índice del DNI cae al del CUIL cuando no hay DNI (o con un CUIT nuevo, que queda pendiente).
    IF NEW.cuit IS NOT NULL OR NEW.dni IS NULL THEN NEW."dniBidx" := NULL; END IF;
  END IF;
  IF dni_viejo THEN
    NEW."dniEnc" := NULL;
    -- Sin DNI, el índice del DNI es el del CUIL.
    NEW."dniBidx" := CASE WHEN NEW.dni IS NULL THEN NEW."cuilDniBidx" ELSE NULL END;
  END IF;
  -- Solo cambió el tipo de persona (de él dependen los índices) y nada del cifrado: queda todo por recalcular.
  IF NOT cuit_viejo AND NOT dni_viejo AND NEW."personType" IS DISTINCT FROM OLD."personType"
     AND NEW."cuitEnc" IS NOT DISTINCT FROM OLD."cuitEnc" AND NEW."dniEnc" IS NOT DISTINCT FROM OLD."dniEnc"
     AND NEW."cuitBidx" IS NOT DISTINCT FROM OLD."cuitBidx" AND NEW."dniBidx" IS NOT DISTINCT FROM OLD."dniBidx"
     AND NEW."cuilDniBidx" IS NOT DISTINCT FROM OLD."cuilDniBidx" THEN
    NEW."cuitEnc" := NULL; NEW."dniEnc" := NULL;
    NEW."cuitBidx" := NULL; NEW."dniBidx" := NULL; NEW."cuilDniBidx" := NULL;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER persons_pii_stale BEFORE UPDATE OF cuit, dni, "personType" ON "persons"
  FOR EACH ROW EXECUTE FUNCTION realfy_pii_stale_persons();

CREATE FUNCTION realfy_pii_stale_person_bank_accounts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.cbu IS DISTINCT FROM OLD.cbu AND NEW."cbuEnc" IS NOT DISTINCT FROM OLD."cbuEnc" THEN NEW."cbuEnc" := NULL; END IF;
  IF NEW.alias IS DISTINCT FROM OLD.alias AND NEW."aliasEnc" IS NOT DISTINCT FROM OLD."aliasEnc" THEN NEW."aliasEnc" := NULL; END IF;
  IF NEW.holder IS DISTINCT FROM OLD.holder AND NEW."holderEnc" IS NOT DISTINCT FROM OLD."holderEnc" THEN NEW."holderEnc" := NULL; END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER person_bank_accounts_pii_stale BEFORE UPDATE OF cbu, alias, holder ON "person_bank_accounts"
  FOR EACH ROW EXECUTE FUNCTION realfy_pii_stale_person_bank_accounts();
