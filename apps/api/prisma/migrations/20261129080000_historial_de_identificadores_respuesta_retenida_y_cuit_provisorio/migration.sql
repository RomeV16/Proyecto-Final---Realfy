-- Historial de identificadores de micrositio, respuesta retenida de la bandeja y CUIT provisorio.
--
-- Un identificador que una inmobiliaria usó alguna vez no se puede asignar a otra: la tabla nueva guarda cada
-- uno (y es única) y se siembra con los identificadores actuales. La consulta de la bandeja guarda cuándo el
-- equipo respondió con el mensaje retenido por el envío apagado. Y los CUIT provisorios que dejaba el registro
-- (`00-NNNNNNNN-0`, un prefijo que no existe) pasan a nulo; cualquier otro valor se conserva, aunque no pase la
-- validación, porque no se puede saber cuál es real.

-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "replyHeldAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "tenant_slugs" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_slugs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tenant_slugs_slug_key" ON "tenant_slugs"("slug");

-- CreateIndex
CREATE INDEX "tenant_slugs_tenantId_idx" ON "tenant_slugs"("tenantId");

-- AddForeignKey
ALTER TABLE "tenant_slugs" ADD CONSTRAINT "tenant_slugs_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Los identificadores actuales quedan en el historial.
INSERT INTO "tenant_slugs" ("id", "tenantId", "slug")
SELECT gen_random_uuid()::text, "id", "slug" FROM "tenants" WHERE "slug" IS NOT NULL;

-- CUIT provisorio del registro anterior.
UPDATE "tenants" SET "cuit" = NULL WHERE "cuit" ~ '^00-[0-9]{8}-0$';
