-- Retiro de `isActive` donde la eliminación lógica (`deletedAt`) lo reemplazó: personas, propiedades, interesados y
-- emisores ARCA. En esas tablas `isActive = false` solo significaba «eliminado»; la pausa (proveedores, servicios,
-- categorías, plantillas, embudos, programaciones, llaves, cuentas, credenciales) conserva su columna.
--
-- Guarda: la migración se niega a correr (y no cambia nada) si quitar la columna perdería información que `deletedAt` no
-- tiene: una fila dada de baja solo con `isActive` (la dejaría viva) o, en los emisores, reactivada con la versión
-- anterior (`isActive = true` con la baja puesta). Los mensajes dan solo cantidades.

DO $guarda$
DECLARE
  personas integer;
  propiedades integer;
  interesados integer;
  emisores_baja integer;
  emisores_reactivados integer;
BEGIN
  SELECT count(*) INTO personas FROM "persons" WHERE "isActive" = false AND "deletedAt" IS NULL;
  SELECT count(*) INTO propiedades FROM "properties" WHERE "isActive" = false AND "deletedAt" IS NULL;
  SELECT count(*) INTO interesados FROM "leads" WHERE "isActive" = false AND "deletedAt" IS NULL;
  SELECT count(*) INTO emisores_baja FROM "arca_issuers" WHERE "isActive" = false AND "deletedAt" IS NULL;
  SELECT count(*) INTO emisores_reactivados FROM "arca_issuers" WHERE "isActive" = true AND "deletedAt" IS NOT NULL;
  IF personas + propiedades + interesados + emisores_baja + emisores_reactivados > 0 THEN
    RAISE EXCEPTION 'isActive: filas dadas de baja solo con isActive (personas=%, propiedades=%, interesados=%, emisores=%) o emisores reactivados con la baja puesta (%); marcar deletedAt (o limpiarlo en el emisor reactivado) antes de retirar la columna',
      personas, propiedades, interesados, emisores_baja, emisores_reactivados;
  END IF;
END $guarda$;

-- DropIndex
DROP INDEX "persons_tenantId_isActive_idx";

-- DropIndex
DROP INDEX "properties_tenantId_isActive_idx";

-- AlterTable
ALTER TABLE "arca_issuers" DROP COLUMN "isActive";

-- AlterTable
ALTER TABLE "leads" DROP COLUMN "isActive";

-- AlterTable
ALTER TABLE "persons" DROP COLUMN "isActive";

-- AlterTable
ALTER TABLE "properties" DROP COLUMN "isActive";
