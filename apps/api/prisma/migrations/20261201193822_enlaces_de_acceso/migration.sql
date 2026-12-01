-- Enlaces de acceso de un solo uso (invitación del equipo; después, del portal). Una sola tabla para los tres
-- destinatarios: personal, inquilino y titular (esta migración solo emite el del personal). Solo se guarda el SHA-256
-- del token. Las invitaciones del equipo pendientes se copian con el mismo id y el mismo hash (los enlaces ya mandados
-- siguen sirviendo) y `user_invitations` queda sin escritura hasta su retiro. Los correos del equipo pasan a minúsculas
-- donde no haya choque, y los que chocan se cuentan al final.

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

-- CreateTable
-- Un envío por correo, anotado al reservarlo: de aquí salen los topes diarios (por inmobiliaria y global).
CREATE TABLE "access_link_sends" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "accessLinkId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "access_link_sends_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "access_link_sends_createdAt_idx" ON "access_link_sends"("createdAt");

-- CreateIndex
CREATE INDEX "access_link_sends_tenantId_createdAt_idx" ON "access_link_sends"("tenantId", "createdAt");

-- AddForeignKey
ALTER TABLE "access_link_sends" ADD CONSTRAINT "access_link_sends_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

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

-- Los correos de invitación que seguían en cola (retenidos por el envío apagado o bloqueados) NO se mandan por el
-- despliegue: el envío transaccional es solo de los enlaces creados después. Se cancelan sin tocar su relación (siguen
-- apuntando a la invitación vieja, que el despacho nunca manda) y se les borra el enlace. El Admin reenvía la
-- invitación desde la pantalla del equipo si la quiere.
UPDATE "message_outbox"
SET "status" = 'Cancelled',
    "statusReason" = 'NOT_SENT_AT_DEPLOY',
    "nextAttemptAt" = NULL,
    "vars" = '{}'::jsonb
WHERE "relatedType" = 'UserInvitation'
  AND "templateKey" = 'user_invitation'
  AND "status" IN ('Pending', 'Blocked');

-- Correos del equipo en minúsculas, salvo donde otro usuario (de cualquier inmobiliaria) ya tiene ese correo (el choque se resuelve a mano).
UPDATE "users" u
SET "email" = lower(u."email")
WHERE u."email" <> lower(u."email")
  AND NOT EXISTS (
    SELECT 1 FROM "users" o
    WHERE o."id" <> u."id" AND lower(o."email") = lower(u."email")
  );

-- Choques de mayúsculas que quedan: solo se cuentan (sin direcciones) para que el procedimiento los resuelva a mano
-- antes del despliegue (ADR 0025, «Choques de correo al pasar a minúsculas»). Mientras haya uno, esa cuenta no entra
-- por el ingreso (gana la más vieja).
DO $$
DECLARE choques integer;
BEGIN
  SELECT count(*) INTO choques FROM (
    SELECT lower("email") FROM "users" GROUP BY lower("email") HAVING count(*) > 1
  ) c;
  RAISE NOTICE 'access_links: % correos del equipo con choque de mayúsculas sin resolver', choques;
END $$;
