-- Vuelta atrás de la migración `20261204053900_retiro_del_rol_unico_y_de_las_invitaciones_viejas`: deja la base con la forma que
-- espera la imagen anterior (`users.role` y su disparador, `user_invitations` y `portal_invitations`) sin perder lo escrito desde
-- el despliegue. Se corre en una sola transacción (`psql -1 -v ON_ERROR_STOP=1 -f retiro-rol-unico.sql "$DATABASE_URL"`), con la
-- API detenida o ya desplegada la imagen anterior.
--
-- Lo que NO vuelve: las filas de las dos tablas de invitación (la migración las borró; las vigentes ya estaban en `access_links`).
-- Quedan vacías, que es lo que la imagen anterior tolera. Para recuperar el historial hay que restaurar el `pg_dump -t
-- user_invitations -t portal_invitations` del día del despliegue (ver docs/despliegue.md).

-- 1. Las funciones de la sincronización de `role` con `roles` (`realfy_valid_roles` nunca se retiró).
CREATE FUNCTION "realfy_primary_role"(roles "UserRole"[]) RETURNS "UserRole"
  LANGUAGE sql STABLE
  AS $$
  SELECT r FROM unnest(roles) AS r
  WHERE r IS NOT NULL
  ORDER BY array_position(
    ARRAY['Admin', 'Gerente', 'Liquidaciones', 'Ventas', 'Soporte', 'Marketing', 'Lectura']::"UserRole"[], r)
  LIMIT 1
$$;

CREATE FUNCTION "realfy_sync_roles"() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."roles" IS NULL OR cardinality(NEW."roles") = 0 THEN
      NEW."roles" := ARRAY[NEW."role"];
    ELSE
      NEW."role" := realfy_primary_role(NEW."roles");
    END IF;
  ELSIF NEW."roles" IS DISTINCT FROM OLD."roles" THEN
    IF NEW."roles" IS NOT NULL AND cardinality(NEW."roles") > 0 THEN
      NEW."role" := realfy_primary_role(NEW."roles");
    END IF;
  ELSIF NEW."role" IS DISTINCT FROM OLD."role" THEN
    NEW."roles" := ARRAY[NEW."role"];
  END IF;
  RETURN NEW;
END
$$;

-- 2. `users.role`: el rol principal de cada usuario, calculado desde sus `roles`, y el disparador (se crea después de rellenar la
-- columna para no pisar `roles`).
ALTER TABLE "users" ADD COLUMN "role" "UserRole" NOT NULL DEFAULT 'Lectura';
UPDATE "users" SET "role" = realfy_primary_role("roles") WHERE cardinality("roles") > 0;
CREATE TRIGGER "users_sync_roles" BEFORE INSERT OR UPDATE ON "users" FOR EACH ROW EXECUTE FUNCTION "realfy_sync_roles"();

-- 3. Las dos tablas de invitación, vacías, con sus índices y claves foráneas.
CREATE TABLE "user_invitations" (
  "id" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "role" "UserRole" NOT NULL,
  "tenantId" TEXT NOT NULL,
  "invitedByUserId" TEXT NOT NULL,
  "token" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "acceptedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "roles" "UserRole"[] DEFAULT ARRAY[]::"UserRole"[],
  "revokedAt" TIMESTAMP(3),
  CONSTRAINT "user_invitations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "user_invitations_roles_not_empty" CHECK (realfy_valid_roles("roles"))
);
CREATE UNIQUE INDEX "user_invitations_token_key" ON "user_invitations"("token");
CREATE INDEX "user_invitations_tenantId_idx" ON "user_invitations"("tenantId");
CREATE INDEX "user_invitations_token_idx" ON "user_invitations"("token");
ALTER TABLE "user_invitations" ADD CONSTRAINT "user_invitations_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_invitations" ADD CONSTRAINT "user_invitations_invitedByUserId_fkey" FOREIGN KEY ("invitedByUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE TRIGGER "user_invitations_sync_roles" BEFORE INSERT OR UPDATE ON "user_invitations" FOR EACH ROW EXECUTE FUNCTION "realfy_sync_roles"();

CREATE TABLE "portal_invitations" (
  "id" TEXT NOT NULL,
  "personId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "invitedByUserId" TEXT NOT NULL,
  "token" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "acceptedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "portal_invitations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "portal_invitations_token_key" ON "portal_invitations"("token");
CREATE INDEX "portal_invitations_tenantId_idx" ON "portal_invitations"("tenantId");
CREATE INDEX "portal_invitations_token_idx" ON "portal_invitations"("token");
ALTER TABLE "portal_invitations" ADD CONSTRAINT "portal_invitations_personId_fkey" FOREIGN KEY ("personId") REFERENCES "persons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "portal_invitations" ADD CONSTRAINT "portal_invitations_invitedByUserId_fkey" FOREIGN KEY ("invitedByUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 4. La migración deja de figurar como aplicada: al volver a desplegar la versión nueva, `migrate deploy` la corre otra vez
-- (con su guarda) en lugar de saltearla y dejar la base con la forma vieja.
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261204053900_retiro_del_rol_unico_y_de_las_invitaciones_viejas';
