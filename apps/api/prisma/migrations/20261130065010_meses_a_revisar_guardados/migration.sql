-- Los meses anteriores al cambio que siguen sin resolver, por inmobiliaria: los guarda el proceso diario
-- (con la fecha en que los contó) y los muestra la pantalla de generar sin recorrer los contratos.
ALTER TABLE "tenants" ADD COLUMN "legacyReviewPending" JSONB;
