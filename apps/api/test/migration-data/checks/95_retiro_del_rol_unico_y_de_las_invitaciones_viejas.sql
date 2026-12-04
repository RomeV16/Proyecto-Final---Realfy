-- migracion: 20261204053900_retiro_del_rol_unico_y_de_las_invitaciones_viejas
-- Retiro de `users.role`, de los disparadores de sincronización y de las tablas `user_invitations` y `portal_invitations`:
-- no queda ninguno, y los usuarios conservan sus roles, los enlaces de acceso y el CHECK de la lista de roles. La guarda
-- que rechaza perder información se ensaya aparte (ver CP-4852 y CP-4853). Devuelve filas SOLO si algo salió mal.
SELECT 'sigue la columna users.role' AS problema, c.column_name AS detalle
FROM information_schema.columns c
WHERE c.table_schema = 'public' AND c.table_name = 'users' AND c.column_name = 'role'

UNION ALL
SELECT 'sigue una tabla de invitación vieja', t.tablename
FROM pg_tables t
WHERE t.schemaname = 'public' AND t.tablename IN ('user_invitations', 'portal_invitations')

UNION ALL
SELECT 'sigue un disparador o una función de la sincronización', n.name
FROM (
  SELECT tgname AS name FROM pg_trigger WHERE tgname IN ('users_sync_roles', 'user_invitations_sync_roles') AND NOT tgisinternal
  UNION ALL SELECT proname FROM pg_proc WHERE proname IN ('realfy_sync_roles', 'realfy_primary_role')
) n

UNION ALL
-- Siguen: el CHECK de la lista de roles y la función que lo implementa (la usa también access_links).
SELECT 'falta ' || n.name, n.name
FROM (VALUES ('users_roles_not_empty'), ('access_links_staff_roles_valid')) AS n(name)
WHERE NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conname = n.name AND c.contype = 'c')

UNION ALL
SELECT 'falta la función realfy_valid_roles', 'realfy_valid_roles'
WHERE NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'realfy_valid_roles')

UNION ALL
-- Los roles de la semilla siguen siendo los que tenían.
SELECT 'roles cambiados', e.id
FROM (VALUES
  ('user-a', 'Lectura'), ('user-b', 'Lectura'),
  ('user-rol-admin', 'Admin'), ('user-rol-gerente', 'Gerente'), ('user-rol-ventas', 'Ventas'),
  ('user-rol-liquidaciones', 'Liquidaciones'), ('user-rol-marketing', 'Marketing'), ('user-rol-soporte', 'Soporte'),
  ('user-rol-b-gerente', 'Gerente')
) AS e(id, rol)
LEFT JOIN "users" u ON u."id" = e.id
WHERE u."id" IS NULL OR u."roles" <> ARRAY[e.rol]::"UserRole"[]

UNION ALL
-- Los enlaces de acceso que reemplazaron a las invitaciones siguen (los copió la migración de los enlaces de acceso).
SELECT 'faltan enlaces de acceso de invitación', 'access_links'
WHERE NOT EXISTS (SELECT 1 FROM "access_links" WHERE "purpose" = 'StaffInvitation')
   OR NOT EXISTS (SELECT 1 FROM "access_links" WHERE "purpose" = 'PortalInvitation');
