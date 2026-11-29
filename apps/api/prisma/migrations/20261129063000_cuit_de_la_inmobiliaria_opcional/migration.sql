-- El CUIT de la inmobiliaria pasa a ser opcional: el registro dejaba uno inventado que salía
-- impreso en los contratos. No se toca ningún dato existente (no se puede saber cuáles son
-- reales); la pantalla de Configuración permite corregirlos.
ALTER TABLE "tenants" ALTER COLUMN "cuit" DROP NOT NULL;
