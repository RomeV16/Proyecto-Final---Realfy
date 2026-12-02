-- Identidad de personas sobre los índices ciegos (ADR-0027, fase de lectura): marcas de conflicto y dos índices únicos
-- parciales, uno por CUIT y otro por DNI, sobre `cuitBidx` y `dniBidx`. Ninguna migración puede fallar por datos viejos: lo
-- que ya repetía un documento se marca antes de crear los únicos y queda fuera de ellos (se resuelve después en Calidad de
-- datos → Unir). Se escribe solo en SQL y sin la clave: los índices ciegos ya los dejó calculados el relleno de la API. Una
-- fila todavía sin índice queda fuera de los únicos; si al rellenarla choca, el relleno marca la más nueva de las dos.

-- AlterTable
ALTER TABLE "persons" ADD COLUMN     "dniShared" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "identityConflict" BOOLEAN NOT NULL DEFAULT false;

-- Las personas unidas con otra no conservan documento (el valor queda en la auditoría de la unión): así su DNI liberado no
-- choca con el único de la que queda.
UPDATE "persons"
   SET cuit = NULL, "cuitEnc" = NULL, dni = NULL, "dniEnc" = NULL,
       "cuitBidx" = NULL, "dniBidx" = NULL, "cuilDniBidx" = NULL
 WHERE "mergedIntoId" IS NOT NULL;

-- CUIT: en cada grupo repetido por inmobiliaria queda sin marcar la fila más antigua (también cuentan las eliminadas).
WITH r AS (
  SELECT id, row_number() OVER (PARTITION BY "tenantId", "cuitBidx" ORDER BY "createdAt", id) AS n
    FROM "persons" WHERE "cuitBidx" IS NOT NULL
)
UPDATE "persons" p SET "identityConflict" = true FROM r WHERE p.id = r.id AND r.n > 1;

-- DNI, entre las no marcadas: si las dos tienen CUIT y son distintos es un par de libreta de enrolamiento y cívica
-- (`dniShared`, legítimo); si no, es un conflicto de identidad.
WITH g AS (
  SELECT id, "cuitBidx",
         first_value("cuitBidx") OVER w AS first_cuit,
         row_number() OVER w AS n
    FROM "persons"
   WHERE "dniBidx" IS NOT NULL AND NOT "identityConflict"
  WINDOW w AS (PARTITION BY "tenantId", "dniBidx" ORDER BY "createdAt", id)
)
UPDATE "persons" p
   SET "dniShared"        = (g."cuitBidx" IS NOT NULL AND g.first_cuit IS NOT NULL AND g."cuitBidx" <> g.first_cuit),
       "identityConflict" = NOT (g."cuitBidx" IS NOT NULL AND g.first_cuit IS NOT NULL AND g."cuitBidx" <> g.first_cuit)
  FROM g WHERE p.id = g.id AND g.n > 1;

-- Los dos únicos incluyen a las eliminadas: el conflicto se resuelve al dar el alta (se ofrece restaurar), nunca al
-- restaurar. Prisma no modela los índices parciales: viven solo acá.
CREATE UNIQUE INDEX "persons_cuitBidx_unique" ON "persons" ("tenantId", "cuitBidx")
  WHERE "cuitBidx" IS NOT NULL AND NOT "identityConflict";

CREATE UNIQUE INDEX "persons_dniBidx_unique" ON "persons" ("tenantId", "dniBidx")
  WHERE "dniBidx" IS NOT NULL AND NOT "identityConflict" AND NOT "dniShared";
