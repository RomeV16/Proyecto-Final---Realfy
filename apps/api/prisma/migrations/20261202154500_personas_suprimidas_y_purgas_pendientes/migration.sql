-- Supresión de personas a pedido: marca de la ficha suprimida y objetos del almacenamiento pendientes de borrar.
ALTER TABLE "persons" ADD COLUMN "erasedAt" TIMESTAMP(3);

CREATE TABLE "erasure_purge_intents" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "objectKey" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "doneAt" TIMESTAMP(3),

    CONSTRAINT "erasure_purge_intents_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "erasure_purge_intents_tenantId_personId_doneAt_idx" ON "erasure_purge_intents"("tenantId", "personId", "doneAt");

ALTER TABLE "erasure_purge_intents" ADD CONSTRAINT "erasure_purge_intents_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
