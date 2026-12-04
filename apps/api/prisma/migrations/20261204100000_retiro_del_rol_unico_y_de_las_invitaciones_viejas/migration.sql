-- Retiro de lo transitorio de roles múltiples y enlaces de acceso: la columna `users.role` (y su disparador), y las
-- tablas `user_invitations` y `portal_invitations`, que los enlaces de acceso (`access_links`) reemplazaron. El código
-- decide los permisos solo con `users.roles`.
--
-- Guarda: la migración se niega a correr (y no cambia nada) si quitar algo perdería información que no está en otro
-- lado. Los mensajes dan solo cantidades, nunca direcciones ni tokens.

DO $guarda$
DECLARE
  sin_roles integer;
  rol_fuera integer;
  equipo_sin_enlace integer;
  portal_en_claro integer;
  portal_sin_enlace integer;
BEGIN
  -- 1. Todo usuario conserva en `roles` su rol: no puede quedar uno sin roles ni con un rol que `roles` no incluya.
  SELECT count(*) INTO sin_roles FROM "users" WHERE "roles" IS NULL OR cardinality("roles") = 0;
  SELECT count(*) INTO rol_fuera FROM "users" WHERE "roles" IS NOT NULL AND NOT ("role" = ANY ("roles"));
  IF sin_roles > 0 OR rol_fuera > 0 THEN
    RAISE EXCEPTION 'users.role: % usuarios sin roles y % con un rol que roles no incluye; corregir roles antes de retirar la columna',
      sin_roles, rol_fuera;
  END IF;

  -- 2. Ninguna invitación del equipo vigente queda sin su enlace: tiene un enlace de invitación para ese correo
  --    (abierto, usado o revocado) o el usuario ya existe.
  SELECT count(*) INTO equipo_sin_enlace
  FROM "user_invitations" i
  WHERE i."acceptedAt" IS NULL AND i."revokedAt" IS NULL AND i."expiresAt" > now()
    AND NOT EXISTS (
      SELECT 1 FROM "access_links" a
      WHERE a."purpose" = 'StaffInvitation' AND a."tenantId" = i."tenantId" AND lower(a."email") = lower(i."email"))
    AND NOT EXISTS (
      SELECT 1 FROM "users" u WHERE u."tenantId" = i."tenantId" AND lower(u."email") = lower(i."email"));
  IF equipo_sin_enlace > 0 THEN
    RAISE EXCEPTION 'user_invitations: % invitaciones del equipo vigentes sin enlace de acceso; reinvitar o revocar antes de retirar la tabla',
      equipo_sin_enlace;
  END IF;

  -- 3. Del portal: ningún token en claro (la migración de las credenciales los reemplaza por `migrado:<id>`) y ninguna
  --    invitación vigente de una persona viva con correo sin su enlace (o sin una credencial ya activada).
  SELECT count(*) INTO portal_en_claro FROM "portal_invitations" WHERE "token" NOT LIKE 'migrado:%';
  SELECT count(*) INTO portal_sin_enlace
  FROM "portal_invitations" i
  JOIN "persons" p ON p."id" = i."personId"
  WHERE i."acceptedAt" IS NULL AND i."expiresAt" > now()
    AND p."deletedAt" IS NULL AND p."email" IS NOT NULL AND btrim(p."email") <> ''
    AND NOT EXISTS (SELECT 1 FROM "access_links" a WHERE a."purpose" = 'PortalInvitation' AND a."personId" = i."personId")
    AND NOT EXISTS (SELECT 1 FROM "inquilino_credentials" c WHERE c."personId" = i."personId");
  IF portal_en_claro > 0 OR portal_sin_enlace > 0 THEN
    RAISE EXCEPTION 'portal_invitations: % con token en claro y % invitaciones vigentes sin enlace de acceso; reinvitar antes de retirar la tabla',
      portal_en_claro, portal_sin_enlace;
  END IF;
END $guarda$;

-- Disparadores y funciones de la sincronización de `role` con `roles`. `realfy_valid_roles` queda: la usan los CHECK de
-- `users` y de `access_links`.
DROP TRIGGER "users_sync_roles" ON "users";
DROP TRIGGER "user_invitations_sync_roles" ON "user_invitations";
DROP FUNCTION "realfy_sync_roles"();
DROP FUNCTION "realfy_primary_role"("UserRole"[]);

-- DropForeignKey
ALTER TABLE "portal_invitations" DROP CONSTRAINT "portal_invitations_invitedByUserId_fkey";

-- DropForeignKey
ALTER TABLE "portal_invitations" DROP CONSTRAINT "portal_invitations_personId_fkey";

-- DropForeignKey
ALTER TABLE "user_invitations" DROP CONSTRAINT "user_invitations_invitedByUserId_fkey";

-- DropForeignKey
ALTER TABLE "user_invitations" DROP CONSTRAINT "user_invitations_tenantId_fkey";

-- AlterTable
ALTER TABLE "users" DROP COLUMN "role";

-- DropTable
DROP TABLE "portal_invitations";

-- DropTable
DROP TABLE "user_invitations";
