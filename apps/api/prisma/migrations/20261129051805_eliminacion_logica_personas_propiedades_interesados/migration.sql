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
-- `isActive` no cambia, salvo en los interesados activos de una persona eliminada: siguen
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

-- 2. El resto de las personas eliminadas: el DELETE más reciente con su id, si lo hay (la baja
-- desde personas o desde proveedores); si no, la última modificación de la fila.
WITH "deletes" AS (
  SELECT DISTINCT ON (a."tenantId", a."entityId") a."tenantId", a."entityId", a."userId", a."createdAt"
  FROM "audit_logs" a
  WHERE a."action" = 'DELETE' AND a."entityId" IS NOT NULL
  ORDER BY a."tenantId", a."entityId", a."createdAt" DESC, a."id" DESC
)
UPDATE "persons" p
SET "deletedAt" = COALESCE(x."createdAt", p."updatedAt"),
    "deletedById" = x."userId"
FROM (
  SELECT p0."id", d."createdAt", d."userId"
  FROM "persons" p0
  LEFT JOIN "deletes" d ON d."tenantId" = p0."tenantId" AND d."entityId" = p0."id"
  WHERE p0."isActive" = false AND p0."deletedAt" IS NULL
) x
WHERE p."id" = x."id";

-- 3. Propiedades eliminadas, con el mismo criterio.
WITH "deletes" AS (
  SELECT DISTINCT ON (a."tenantId", a."entityId") a."tenantId", a."entityId", a."userId", a."createdAt"
  FROM "audit_logs" a
  WHERE a."action" = 'DELETE' AND a."entityId" IS NOT NULL
  ORDER BY a."tenantId", a."entityId", a."createdAt" DESC, a."id" DESC
)
UPDATE "properties" pr
SET "deletedAt" = COALESCE(x."createdAt", pr."updatedAt"),
    "deletedById" = x."userId"
FROM (
  SELECT p0."id", d."createdAt", d."userId"
  FROM "properties" p0
  LEFT JOIN "deletes" d ON d."tenantId" = p0."tenantId" AND d."entityId" = p0."id"
  WHERE p0."isActive" = false AND p0."deletedAt" IS NULL
) x
WHERE pr."id" = x."id";

-- 4. Interesados eliminados, con el mismo criterio.
WITH "deletes" AS (
  SELECT DISTINCT ON (a."tenantId", a."entityId") a."tenantId", a."entityId", a."userId", a."createdAt"
  FROM "audit_logs" a
  WHERE a."action" = 'DELETE' AND a."entityId" IS NOT NULL
  ORDER BY a."tenantId", a."entityId", a."createdAt" DESC, a."id" DESC
)
UPDATE "leads" l
SET "deletedAt" = COALESCE(x."createdAt", l."updatedAt"),
    "deletedById" = x."userId"
FROM (
  SELECT l0."id", d."createdAt", d."userId"
  FROM "leads" l0
  LEFT JOIN "deletes" d ON d."tenantId" = l0."tenantId" AND d."entityId" = l0."id"
  WHERE l0."isActive" = false AND l0."deletedAt" IS NULL
) x
WHERE l."id" = x."id";

-- 5. Los interesados activos de una persona eliminada salen del embudo con ella: quedan
-- eliminados con la fecha y el autor de la persona y `deletedVia` = la persona, para que al
-- restaurarla vuelvan exactamente estos. `isActive = false` por la escritura doble.
UPDATE "leads" l
SET "isActive" = false,
    "deletedAt" = p."deletedAt",
    "deletedById" = p."deletedById",
    "deletedVia" = p."id"
FROM "persons" p
WHERE l."personId" = p."id"
  AND l."isActive" = true
  AND l."deletedAt" IS NULL
  AND p."isActive" = false;
