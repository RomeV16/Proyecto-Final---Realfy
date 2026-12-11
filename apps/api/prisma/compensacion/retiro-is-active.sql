-- Vuelta atrás de la migración `20261204054400_retira_is_active_de_personas_propiedades_interesados_y_emisores`: devuelve `isActive`
-- (y los dos índices) a personas, propiedades, interesados y emisores ARCA, que es lo que lee y escribe la imagen anterior. Se corre
-- en una sola transacción (`psql -1 -v ON_ERROR_STOP=1 -f retiro-is-active.sql "$DATABASE_URL"`), con la API detenida o ya desplegada
-- la imagen anterior. Lo escrito desde el despliegue no se pierde: `isActive` se calcula desde `deletedAt` (falso si la fila está
-- eliminada), que es la regla que la escritura doble mantenía.

ALTER TABLE "persons" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "properties" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "leads" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "arca_issuers" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;

UPDATE "persons" SET "isActive" = ("deletedAt" IS NULL);
UPDATE "properties" SET "isActive" = ("deletedAt" IS NULL);
UPDATE "leads" SET "isActive" = ("deletedAt" IS NULL);
UPDATE "arca_issuers" SET "isActive" = ("deletedAt" IS NULL);

CREATE INDEX "persons_tenantId_isActive_idx" ON "persons"("tenantId", "isActive");
CREATE INDEX "properties_tenantId_isActive_idx" ON "properties"("tenantId", "isActive");

-- La migración deja de figurar como aplicada: al volver a desplegar la versión nueva, `migrate deploy` la corre otra vez (con su
-- guarda) en lugar de saltearla y dejar la base con las columnas.
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261204054400_retira_is_active_de_personas_propiedades_interesados_y_emisores';
