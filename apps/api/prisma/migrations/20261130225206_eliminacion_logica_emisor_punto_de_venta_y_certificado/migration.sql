-- Eliminación lógica del emisor, el punto de venta y el certificado ARCA (ADR-0020).
--
-- Columnas `deletedAt` y `deletedById` (el usuario, sin clave foránea) en las tres tablas. Los únicos siguen completos
-- (CUIT y persona del emisor, número de punto de venta por emisor, un certificado por inmobiliaria): dar de alta otra
-- vez reactiva la misma fila, con sus comprobantes.
--
-- Relleno: hasta acá la baja del emisor solo ponía `isActive = false` (su único uso), así que lo eliminado lo decide
-- ese estado. La auditoría solo aporta fecha y autor: el último DELETE registrado con el id del emisor en su
-- inmobiliaria, posterior a su alta y no futuro; sin él, `updatedAt` y sin autor. `isActive` no se toca (escritura
-- doble: la versión anterior del código sigue viendo lo mismo). Los puntos de venta y los certificados se borraban en
-- duro: lo borrado ya no existe y ninguna fila nace eliminada.

-- AlterTable
ALTER TABLE "arca_certificates" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- AlterTable
ALTER TABLE "arca_issuers" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- AlterTable
ALTER TABLE "arca_puntos_de_venta" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- CreateIndex
CREATE INDEX "arca_issuers_tenantId_deletedAt_idx" ON "arca_issuers"("tenantId", "deletedAt");

-- Relleno de los emisores dados de baja.
UPDATE "arca_issuers" i
SET "deletedAt" = COALESCE(a."createdAt", i."updatedAt"),
    "deletedById" = a."userId"
FROM "arca_issuers" base
LEFT JOIN LATERAL (
  SELECT l."createdAt", l."userId"
  FROM "audit_logs" l
  WHERE l."tenantId" = base."tenantId"
    AND l."entityId" = base."id"
    AND l."action" = 'DELETE'
    AND l."createdAt" >= base."createdAt"
    AND l."createdAt" <= now()
  ORDER BY l."createdAt" DESC
  LIMIT 1
) a ON true
WHERE i."id" = base."id"
  AND i."isActive" = false
  AND i."deletedAt" IS NULL;
