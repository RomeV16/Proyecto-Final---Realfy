-- Roles múltiples del equipo, fase 1 (datos y lectura): `users.roles` y `user_invitations.roles` conviven con la
-- columna `role` de siempre. El código nuevo decide los permisos con `roles` (la unión de los de cada rol); `role`
-- queda como rol principal y la mantiene un disparador en los dos sentidos, para que el código anterior siga
-- funcionando si hay que volver atrás: con varios roles conserva el principal y pierde los otros (falla cerrado).

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "roles" "UserRole"[] DEFAULT ARRAY[]::"UserRole"[];

-- AlterTable
ALTER TABLE "user_invitations" ADD COLUMN     "roles" "UserRole"[] DEFAULT ARRAY[]::"UserRole"[];

-- Relleno: cada usuario y cada invitación con el rol que ya tenían.
UPDATE "users" SET "roles" = ARRAY["role"];
UPDATE "user_invitations" SET "roles" = ARRAY["role"];

-- Una lista de roles válida: al menos uno, sin nulos y sin repetidos. Un CHECK no admite subconsultas, así que la regla
-- va en una función (no lee tablas ni convierte texto: es IMMUTABLE).
CREATE OR REPLACE FUNCTION realfy_valid_roles(roles "UserRole"[]) RETURNS boolean
  LANGUAGE sql IMMUTABLE AS $$
  SELECT roles IS NOT NULL
     AND cardinality(roles) >= 1
     AND array_position(roles, NULL) IS NULL
     AND cardinality(roles) = (SELECT count(DISTINCT r) FROM unnest(roles) AS r)
$$;

-- Prisma no describe los CHECK: no aparecen en el diff del esquema.
ALTER TABLE "users"
  ADD CONSTRAINT "users_roles_not_empty" CHECK (realfy_valid_roles("roles"));
ALTER TABLE "user_invitations"
  ADD CONSTRAINT "user_invitations_roles_not_empty" CHECK (realfy_valid_roles("roles"));

-- Rol principal: el primero de los roles en el orden Admin, Gerente, Liquidaciones, Ventas, Soporte, Marketing,
-- Lectura (el mismo que `USER_ROLE_PRIORITY` de @realfy/shared). NULL si la lista está vacía. STABLE y no IMMUTABLE:
-- convierte texto al enum, y la entrada de un enum es STABLE.
CREATE OR REPLACE FUNCTION realfy_primary_role(roles "UserRole"[]) RETURNS "UserRole"
  LANGUAGE sql STABLE AS $$
  SELECT r FROM unnest(roles) AS r
  WHERE r IS NOT NULL
  ORDER BY array_position(
    ARRAY['Admin', 'Gerente', 'Liquidaciones', 'Ventas', 'Soporte', 'Marketing', 'Lectura']::"UserRole"[], r)
  LIMIT 1
$$;

-- Sincronización de `role` y `roles`:
--   - alta con `roles` vacío (código anterior, o quien escribe solo `role`): `roles = [role]`;
--   - alta con `roles`: `role` = el principal;
--   - cambio de `roles`: `role` = el principal (una lista vacía la rechaza el CHECK);
--   - cambio de solo `role` (código anterior): `roles = [role]`.
CREATE OR REPLACE FUNCTION realfy_sync_roles() RETURNS trigger
  LANGUAGE plpgsql AS $$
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

CREATE TRIGGER "users_sync_roles"
  BEFORE INSERT OR UPDATE ON "users"
  FOR EACH ROW EXECUTE FUNCTION realfy_sync_roles();

CREATE TRIGGER "user_invitations_sync_roles"
  BEFORE INSERT OR UPDATE ON "user_invitations"
  FOR EACH ROW EXECUTE FUNCTION realfy_sync_roles();
