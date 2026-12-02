-- Credenciales del portal por persona (inquilino y titular) y enlaces de acceso del portal.
--
-- 1. `inquilino_credentials.loginEmail`: el correo con el que entra cada persona al portal, en minúsculas y único en toda la
--    base. Se rellena desde el correo de la ficha (sin distinguir mayúsculas ni espacios). Si dos credenciales chocan, la
--    activa y más antigua conserva el valor y las demás quedan en NULL: esas personas tienen que ser invitadas de nuevo (el
--    ingreso ya elegía siempre a la más antigua). Las credenciales de personas eliminadas quedan en NULL: no ocupan el correo.
-- 2. `access_links.personId` pasa a tener clave foránea y una sola invitación del portal abierta por persona.
-- 3. Las invitaciones del portal pendientes y vigentes pasan a `access_links` con su hash (SHA-256 del token, igual que
--    `hashToken`): los enlaces ya mandados siguen sirviendo. Ningún token en claro queda en `portal_invitations`: pasa a
--    `migrado:<id>`. Esta migración no se deshace en los datos: con el código anterior, las invitaciones pendientes dejan de
--    servir y hay que invitar de nuevo (falla cerrado).

-- AlterTable
ALTER TABLE "inquilino_credentials" ADD COLUMN "loginEmail" TEXT;

-- Relleno de `loginEmail`: una credencial por correo, la activa y más antigua; solo de personas vivas y con correo.
WITH "candidatas" AS (
  SELECT c."id",
         lower(btrim(p."email")) AS "correo",
         row_number() OVER (
           PARTITION BY lower(btrim(p."email"))
           ORDER BY c."isActive" DESC, c."createdAt" ASC, c."id" ASC
         ) AS "puesto"
  FROM "inquilino_credentials" c
  JOIN "persons" p ON p."id" = c."personId"
  WHERE p."deletedAt" IS NULL AND p."email" IS NOT NULL AND btrim(p."email") <> ''
)
UPDATE "inquilino_credentials" c
SET "loginEmail" = k."correo"
FROM "candidatas" k
WHERE k."id" = c."id" AND k."puesto" = 1;

-- CreateIndex
CREATE UNIQUE INDEX "inquilino_credentials_loginEmail_key" ON "inquilino_credentials"("loginEmail");

-- AddForeignKey
ALTER TABLE "access_links" ADD CONSTRAINT "access_links_personId_fkey" FOREIGN KEY ("personId") REFERENCES "persons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Una sola invitación o restablecimiento del portal abierto (sin usar ni revocar) por persona y propósito. Una vencida
-- sigue abierta: el reenvío la reutiliza rotando el token. Prisma no describe los índices parciales.
CREATE UNIQUE INDEX "access_links_open_person" ON "access_links" ("personId", "purpose")
  WHERE "personId" IS NOT NULL AND "usedAt" IS NULL AND "revokedAt" IS NULL;

-- Un enlace del portal siempre es de una persona.
ALTER TABLE "access_links"
  ADD CONSTRAINT "access_links_portal_person" CHECK ("purpose" NOT IN ('PortalInvitation', 'PortalPasswordReset') OR "personId" IS NOT NULL);

-- Copia de las invitaciones del portal pendientes y vigentes: mismo id y hash del token en claro. Una por persona (la más
-- nueva); las de personas eliminadas o sin correo no se copian.
INSERT INTO "access_links" ("id", "tenantId", "purpose", "email", "personId", "tokenHash", "expiresAt", "createdById", "createdAt", "updatedAt")
SELECT DISTINCT ON (i."personId")
       i."id", i."tenantId", 'PortalInvitation', lower(btrim(p."email")), i."personId",
       encode(sha256(convert_to(i."token", 'UTF8')), 'hex'), i."expiresAt", i."invitedByUserId", i."createdAt", now()
FROM "portal_invitations" i
JOIN "persons" p ON p."id" = i."personId"
WHERE i."acceptedAt" IS NULL
  AND i."expiresAt" > now()
  AND i."token" NOT LIKE 'migrado:%'
  AND p."deletedAt" IS NULL
  AND p."email" IS NOT NULL AND btrim(p."email") <> ''
ORDER BY i."personId", i."createdAt" DESC, i."id" DESC
ON CONFLICT DO NOTHING;

-- Ningún token en claro queda en la tabla vieja, que no se escribe más hasta su retiro.
UPDATE "portal_invitations" SET "token" = 'migrado:' || "id" WHERE "token" NOT LIKE 'migrado:%';

-- Se cuentan (sin direcciones) las credenciales de personas vivas con correo que quedaron sin correo de acceso por un
-- choque: hay que avisar a la inmobiliaria para que las invite de nuevo (ADR 0028, «Credenciales del portal»).
DO $$
DECLARE choques integer;
BEGIN
  SELECT count(*) INTO choques
  FROM "inquilino_credentials" c
  JOIN "persons" p ON p."id" = c."personId"
  WHERE c."loginEmail" IS NULL AND p."deletedAt" IS NULL AND p."email" IS NOT NULL AND btrim(p."email") <> '';
  RAISE NOTICE 'inquilino_credentials: % credenciales sin correo de acceso por choque de correos', choques;
END $$;
