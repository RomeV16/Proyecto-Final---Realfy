-- Eliminación lógica de personas, propiedades e interesados (ADR-0020).
--
-- Agrega `deletedAt` y `deletedById` (el usuario, sin clave foránea) a las tres tablas,
-- `mergedIntoId` a las personas (con quién se unió una persona eliminada por una unión de
-- duplicados) y `deletedVia` a los interesados (la persona cuya eliminación los arrastró).
--
-- Rellenos. Qué está eliminado lo decide el estado actual: `isActive = false` era la única
-- forma de eliminar en estas tablas. La auditoría solo aporta la fecha y el autor, porque en
-- los registros anteriores el DELETE de una parte de una persona o de una propiedad (un rol,
-- una cuenta, un documento, una foto) quedó anotado con el id del padre: un DELETE en la
-- auditoría no prueba que la fila esté eliminada.
--
-- `isActive` no cambia, salvo en los interesados abiertos de una persona eliminada: siguen
-- escribiéndose las dos columnas mientras dure la transición, y así la versión anterior del
-- código ve lo mismo que la nueva si hay que volver atrás.

-- AlterTable
ALTER TABLE "leads" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT,
ADD COLUMN     "deletedVia" TEXT;

-- AlterTable
ALTER TABLE "persons" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT,
ADD COLUMN     "mergedIntoId" TEXT;

-- AlterTable
ALTER TABLE "properties" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- CreateIndex
CREATE INDEX "leads_tenantId_deletedAt_idx" ON "leads"("tenantId", "deletedAt");

-- CreateIndex
CREATE INDEX "persons_tenantId_deletedAt_idx" ON "persons"("tenantId", "deletedAt");

-- CreateIndex
CREATE INDEX "properties_tenantId_deletedAt_idx" ON "properties"("tenantId", "deletedAt");

-- 1. Personas unidas. La unión dejaba a la unida con `isActive = false` y escribía un registro
-- de la operación `persons.merge` con `after.mergedInto`. Ese registro es su eliminación: fecha,
-- autor y destino salen de él, siempre que el destino exista en la misma inmobiliaria. La unión
-- solo aceptaba personas activas, así que un DELETE anterior sobre esa persona era de una parte.
WITH "merges" AS (
  SELECT DISTINCT ON (a."tenantId", a."entityId")
         a."tenantId", a."entityId", a."userId", a."createdAt",
         a."changes" -> 'after' ->> 'mergedInto' AS "mergedInto"
  FROM "audit_logs" a
  WHERE a."entityId" IS NOT NULL
    AND a."changes" ->> 'operation' = 'persons.merge'
    AND a."changes" -> 'after' ->> 'mergedInto' IS NOT NULL
  ORDER BY a."tenantId", a."entityId", a."createdAt" DESC, a."id" DESC
)
UPDATE "persons" p
SET "mergedIntoId" = m."mergedInto",
    "deletedAt" = m."createdAt",
    "deletedById" = m."userId"
FROM "merges" m, "persons" target
WHERE p."isActive" = false
  AND p."id" = m."entityId"
  AND p."tenantId" = m."tenantId"
  AND target."id" = m."mergedInto"
  AND target."tenantId" = p."tenantId"
  AND target."id" <> p."id";

-- 2. El resto de las personas eliminadas: el DELETE más reciente con su id cuya fecha sea
-- compatible con la última modificación de la fila (hasta 5 segundos después de `updatedAt`: la
-- baja actualiza la fila y la auditoría se escribe al responder). Un DELETE posterior es el de una
-- parte quitada después. Si no hay uno así, la última modificación de la fila.
WITH "cand" AS (
  SELECT x."id", x."tenantId", x."updatedAt" FROM "persons" x
  WHERE x."isActive" = false AND x."deletedAt" IS NULL
), "picked" AS (
  SELECT DISTINCT ON (c."id") c."id", a."createdAt", a."userId"
  FROM "cand" c
  JOIN "audit_logs" a ON a."tenantId" = c."tenantId" AND a."entityId" = c."id"
   AND a."action" = 'DELETE' AND a."createdAt" <= c."updatedAt" + interval '5 seconds'
  ORDER BY c."id", a."createdAt" DESC, a."id" DESC
)
UPDATE "persons" p
SET "deletedAt" = COALESCE(d."createdAt", c."updatedAt"),
    "deletedById" = d."userId"
FROM "cand" c
LEFT JOIN "picked" d ON d."id" = c."id"
WHERE p."id" = c."id";

-- 3. Propiedades eliminadas, con el mismo criterio.
WITH "cand" AS (
  SELECT x."id", x."tenantId", x."updatedAt" FROM "properties" x
  WHERE x."isActive" = false AND x."deletedAt" IS NULL
), "picked" AS (
  SELECT DISTINCT ON (c."id") c."id", a."createdAt", a."userId"
  FROM "cand" c
  JOIN "audit_logs" a ON a."tenantId" = c."tenantId" AND a."entityId" = c."id"
   AND a."action" = 'DELETE' AND a."createdAt" <= c."updatedAt" + interval '5 seconds'
  ORDER BY c."id", a."createdAt" DESC, a."id" DESC
)
UPDATE "properties" pr
SET "deletedAt" = COALESCE(d."createdAt", c."updatedAt"),
    "deletedById" = d."userId"
FROM "cand" c
LEFT JOIN "picked" d ON d."id" = c."id"
WHERE pr."id" = c."id";

-- 4. Interesados eliminados, con el mismo criterio.
WITH "cand" AS (
  SELECT x."id", x."tenantId", x."updatedAt" FROM "leads" x
  WHERE x."isActive" = false AND x."deletedAt" IS NULL
), "picked" AS (
  SELECT DISTINCT ON (c."id") c."id", a."createdAt", a."userId"
  FROM "cand" c
  JOIN "audit_logs" a ON a."tenantId" = c."tenantId" AND a."entityId" = c."id"
   AND a."action" = 'DELETE' AND a."createdAt" <= c."updatedAt" + interval '5 seconds'
  ORDER BY c."id", a."createdAt" DESC, a."id" DESC
)
UPDATE "leads" l
SET "deletedAt" = COALESCE(d."createdAt", c."updatedAt"),
    "deletedById" = d."userId"
FROM "cand" c
LEFT JOIN "picked" d ON d."id" = c."id"
WHERE l."id" = c."id";

-- 5. Los interesados abiertos y activos de una persona eliminada salen del embudo con ella:
-- quedan eliminados con la fecha y el autor de la persona y `deletedVia` = la persona, para que
-- al restaurarla vuelvan exactamente estos. `isActive = false` por la escritura doble. Los
-- convertidos y los perdidos son historia: no cambian, y los números del embudo tampoco.
UPDATE "leads" l
SET "isActive" = false,
    "deletedAt" = p."deletedAt",
    "deletedById" = p."deletedById",
    "deletedVia" = p."id"
FROM "persons" p
WHERE l."personId" = p."id"
  AND l."isActive" = true
  AND l."deletedAt" IS NULL
  AND l."status" NOT IN ('Convertido', 'Perdido')
  AND p."isActive" = false;
