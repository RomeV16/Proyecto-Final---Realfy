-- Reclamos y comentarios pasan a tener visibilidad: el portal del inquilino solo devuelve los
-- comentarios que no son notas internas y los reclamos que creó él o que el personal marcó
-- como visibles. Por defecto, todo lo del personal es interno.
ALTER TABLE "ticket_comments" ADD COLUMN "internalNote" BOOLEAN NOT NULL DEFAULT true;

-- Lo que escribió el inquilino sigue visible; lo del personal queda interno porque no se
-- sabe cuáles estaban pensados para él y es preferible ocultar de más.
UPDATE "ticket_comments" SET "internalNote" = false WHERE "userId" IS NULL AND "personId" IS NOT NULL;

ALTER TABLE "tickets" ADD COLUMN "visibleToTenant" BOOLEAN NOT NULL DEFAULT false;

-- Los reclamos abiertos desde el portal (con persona y sin usuario creador) quedan visibles para
-- quien los abrió; los del personal quedan internos hasta que alguien los marque.
UPDATE "tickets" SET "visibleToTenant" = true WHERE "createdByPersonId" IS NOT NULL AND "createdByUserId" IS NULL;
