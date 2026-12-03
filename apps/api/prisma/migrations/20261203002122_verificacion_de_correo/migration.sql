-- Verificación de correo y revisión del acceso al portal. Las cuentas que ya existen y estaban activas (usuarios del
-- equipo y accesos del portal con correo) quedan como verificadas con su fecha de alta: la regla nueva rige para las que se
-- creen desde ahora. Las dadas de baja no se dan por verificadas: al reactivarlas, su dueño tiene que probar el correo. El envío
-- por correo de un enlace guarda a qué dirección se mandó (`deliveredToEmail`): un enlace que llegó por correo prueba que
-- la persona controla esa dirección. Las revisiones del acceso al portal avisan al equipo de quien sigue con acceso sin
-- contrato vivo ni propiedad (decide la inmobiliaria).

-- AlterEnum
ALTER TYPE "AccessLinkPurpose" ADD VALUE 'EmailVerification';

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'PortalAccessReview';

-- AlterTable
ALTER TABLE "access_links" ADD COLUMN "deliveredToEmail" TEXT;

-- AlterTable
ALTER TABLE "users" ADD COLUMN "emailVerificationPending" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "emailVerifiedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "inquilino_credentials" ADD COLUMN "emailVerificationPending" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "emailVerifiedAt" TIMESTAMP(3);

-- Las cuentas activas anteriores a la regla quedan verificadas (con su fecha de alta).
UPDATE "users" SET "emailVerifiedAt" = "createdAt" WHERE "emailVerifiedAt" IS NULL AND "isActive" = true;
UPDATE "inquilino_credentials" SET "emailVerifiedAt" = "createdAt"
WHERE "emailVerifiedAt" IS NULL AND "isActive" = true AND "loginEmail" IS NOT NULL;

-- CreateEnum
CREATE TYPE "PortalAccessReviewStatus" AS ENUM ('Pending', 'Kept', 'Revoked', 'Resolved');

-- CreateTable
CREATE TABLE "portal_access_reviews" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "kinds" TEXT[],
    "status" "PortalAccessReviewStatus" NOT NULL DEFAULT 'Pending',
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "portal_access_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "portal_access_reviews_tenantId_status_idx" ON "portal_access_reviews"("tenantId", "status");

-- CreateIndex
CREATE INDEX "portal_access_reviews_personId_idx" ON "portal_access_reviews"("personId");

-- AddForeignKey
ALTER TABLE "portal_access_reviews" ADD CONSTRAINT "portal_access_reviews_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portal_access_reviews" ADD CONSTRAINT "portal_access_reviews_personId_fkey" FOREIGN KEY ("personId") REFERENCES "persons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portal_access_reviews" ADD CONSTRAINT "portal_access_reviews_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Una sola revisión abierta (pendiente o mantenida) por persona. Prisma no describe los índices parciales.
CREATE UNIQUE INDEX "portal_access_reviews_open_person" ON "portal_access_reviews" ("personId")
  WHERE "status" IN ('Pending', 'Kept');
