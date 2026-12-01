-- Enlaces de acceso de un solo uso (invitación del equipo; después, del portal). Una sola tabla para los tres
-- destinatarios: personal, inquilino y titular (esta migración solo emite el del personal). Solo se guarda el SHA-256
-- del token. Las invitaciones del equipo pendientes se copian con el mismo id y el mismo hash (los enlaces ya mandados
-- siguen sirviendo) y `user_invitations` queda sin escritura hasta su retiro. Los correos del equipo pasan a minúsculas
-- donde no haya choque.

-- CreateEnum
CREATE TYPE "AccessLinkPurpose" AS ENUM ('StaffInvitation', 'PortalInvitation', 'PortalPasswordReset', 'StaffEmailChange');

-- CreateTable
CREATE TABLE "access_links" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "purpose" "AccessLinkPurpose" NOT NULL,
    "email" TEXT NOT NULL,
    "roles" "UserRole"[] DEFAULT ARRAY[]::"UserRole"[],
    "userId" TEXT,
    "personId" TEXT,
    "newEmail" TEXT,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "createdById" TEXT,
    "sendCount" INTEGER NOT NULL DEFAULT 0,
    "lastSentAt" TIMESTAMP(3),
    "locale" TEXT NOT NULL DEFAULT 'es',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "access_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "access_links_tokenHash_key" ON "access_links"("tokenHash");

-- CreateIndex
CREATE INDEX "access_links_tenantId_purpose_idx" ON "access_links"("tenantId", "purpose");

-- CreateIndex
CREATE INDEX "access_links_personId_idx" ON "access_links"("personId");

-- CreateIndex
CREATE INDEX "access_links_userId_idx" ON "access_links"("userId");

-- AddForeignKey
ALTER TABLE "access_links" ADD CONSTRAINT "access_links_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_links" ADD CONSTRAINT "access_links_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_links" ADD CONSTRAINT "access_links_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Una sola invitación abierta (sin usar ni revocar) por correo e inmobiliaria. Una vencida sigue abierta: el reenvío la
-- reutiliza rotando el token. Prisma no describe los índices parciales.
CREATE UNIQUE INDEX "access_links_open_staff_email" ON "access_links" ("tenantId", "email")
  WHERE "purpose" = 'StaffInvitation' AND "usedAt" IS NULL AND "revokedAt" IS NULL;

-- Una invitación del equipo lleva una lista de roles válida (la misma regla que `users` y `user_invitations`).
ALTER TABLE "access_links"
  ADD CONSTRAINT "access_links_staff_roles_valid" CHECK ("purpose" <> 'StaffInvitation' OR realfy_valid_roles("roles"));

-- Copia de las invitaciones pendientes: mismo id (el listado del equipo y los mensajes en cola siguen apuntando a ellas)
-- y mismo hash. Si un correo tuviera dos abiertas (escrito distinto), queda la más nueva.
INSERT INTO "access_links" ("id", "tenantId", "purpose", "email", "roles", "tokenHash", "expiresAt", "createdById", "createdAt", "updatedAt")
SELECT DISTINCT ON (i."tenantId", lower(i."email"))
       i."id", i."tenantId", 'StaffInvitation', lower(i."email"), i."roles", i."token", i."expiresAt",
       (SELECT u."id" FROM "users" u WHERE u."id" = i."invitedByUserId"), i."createdAt", now()
FROM "user_invitations" i
WHERE i."acceptedAt" IS NULL AND i."revokedAt" IS NULL
ORDER BY i."tenantId", lower(i."email"), i."createdAt" DESC, i."id" DESC
ON CONFLICT DO NOTHING;

-- Los correos en cola de esas invitaciones apuntan al enlace nuevo (misma clave por token, otro prefijo).
UPDATE "message_outbox"
SET "relatedType" = 'AccessLink',
    "idempotencyKey" = 'AccessLink:' || substr("idempotencyKey", length('UserInvitation:') + 1)
WHERE "relatedType" = 'UserInvitation'
  AND "templateKey" = 'user_invitation'
  AND "status" IN ('Pending', 'Blocked')
  AND "idempotencyKey" LIKE 'UserInvitation:%'
  AND EXISTS (SELECT 1 FROM "access_links" a WHERE a."id" = "relatedId");

-- Correos del equipo en minúsculas, salvo donde otro usuario (de cualquier inmobiliaria) ya tiene ese correo (el choque se resuelve a mano).
UPDATE "users" u
SET "email" = lower(u."email")
WHERE u."email" <> lower(u."email")
  AND NOT EXISTS (
    SELECT 1 FROM "users" o
    WHERE o."id" <> u."id" AND lower(o."email") = lower(u."email")
  );
