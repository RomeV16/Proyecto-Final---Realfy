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
-- quedaría describiendo el valor viejo. Si el texto cambia y el cifrado no, se vacía el cifrado y los índices de la
-- fila; el relleno de la API los vuelve a calcular. Un escritor nuevo cambia las dos cosas y el disparador no actúa.
CREATE FUNCTION realfy_pii_stale_persons() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.cuit, NEW.dni, NEW."personType") IS DISTINCT FROM (OLD.cuit, OLD.dni, OLD."personType")
     AND NEW."cuitEnc" IS NOT DISTINCT FROM OLD."cuitEnc"
     AND NEW."dniEnc"  IS NOT DISTINCT FROM OLD."dniEnc" THEN
    NEW."cuitEnc" := NULL; NEW."dniEnc" := NULL;
    NEW."cuitBidx" := NULL; NEW."dniBidx" := NULL; NEW."cuilDniBidx" := NULL;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER persons_pii_stale BEFORE UPDATE OF cuit, dni, "personType" ON "persons"
  FOR EACH ROW EXECUTE FUNCTION realfy_pii_stale_persons();

CREATE FUNCTION realfy_pii_stale_person_bank_accounts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.cbu, NEW.alias, NEW.holder) IS DISTINCT FROM (OLD.cbu, OLD.alias, OLD.holder)
     AND NEW."cbuEnc"    IS NOT DISTINCT FROM OLD."cbuEnc"
     AND NEW."aliasEnc"  IS NOT DISTINCT FROM OLD."aliasEnc"
     AND NEW."holderEnc" IS NOT DISTINCT FROM OLD."holderEnc" THEN
    NEW."cbuEnc" := NULL; NEW."aliasEnc" := NULL; NEW."holderEnc" := NULL;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER person_bank_accounts_pii_stale BEFORE UPDATE OF cbu, alias, holder ON "person_bank_accounts"
  FOR EACH ROW EXECUTE FUNCTION realfy_pii_stale_person_bank_accounts();
