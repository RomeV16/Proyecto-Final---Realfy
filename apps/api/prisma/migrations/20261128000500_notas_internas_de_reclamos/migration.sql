-- Los comentarios de un reclamo pasan a tener visibilidad: el portal del inquilino
-- solo devuelve los que no son notas internas. Por defecto son internos.
ALTER TABLE "ticket_comments" ADD COLUMN "internalNote" BOOLEAN NOT NULL DEFAULT true;

-- Lo que escribió el inquilino sigue visible; lo del personal queda interno porque no se
-- sabe cuáles estaban pensados para él y es preferible ocultar de más.
UPDATE "ticket_comments" SET "internalNote" = false WHERE "userId" IS NULL AND "personId" IS NOT NULL;
