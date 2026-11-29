-- Cuándo se reservó el número de un intento de emisión por última vez (al crearlo y al reutilizar una fila liberada).
-- Las filas existentes toman su fecha de creación: es la única reserva que tuvieron.
ALTER TABLE "emission_attempts" ADD COLUMN "reservedAt" TIMESTAMP(3);
UPDATE "emission_attempts" SET "reservedAt" = "createdAt";
ALTER TABLE "emission_attempts" ALTER COLUMN "reservedAt" SET NOT NULL;
ALTER TABLE "emission_attempts" ALTER COLUMN "reservedAt" SET DEFAULT CURRENT_TIMESTAMP;
