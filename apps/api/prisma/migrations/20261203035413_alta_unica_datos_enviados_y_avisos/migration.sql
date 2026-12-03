-- Nombre y teléfono enviados por el formulario público (cuando difieren de la ficha vinculada) y avisos de las filas de importación.
ALTER TABLE "leads" ADD COLUMN "submittedName" TEXT,
ADD COLUMN "submittedPhone" TEXT;

ALTER TABLE "import_row_logs" ADD COLUMN "notices" JSONB;
