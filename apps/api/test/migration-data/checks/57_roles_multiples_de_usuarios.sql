-- migracion: 20261130231510_roles_multiples_de_usuarios
-- Cada usuario y cada invitación quedan con `roles = [role]` (el rol que tenían), sin tocar `role`, y existen el CHECK
-- de al menos un rol y los disparadores que mantienen las dos columnas.
SELECT 'usuario sin sus roles' AS problema, u."id" AS detalle
FROM "users" u
WHERE u."roles" IS DISTINCT FROM ARRAY[u."role"]

UNION ALL
SELECT 'invitación sin sus roles', i."id"
FROM "user_invitations" i
WHERE i."roles" IS DISTINCT FROM ARRAY[i."role"]

UNION ALL
-- El rol de cada usuario de la semilla sigue siendo el que tenía.
SELECT 'rol cambiado', e.id
FROM (VALUES
  ('user-a', 'Lectura'), ('user-b', 'Lectura'),
  ('user-rol-admin', 'Admin'), ('user-rol-gerente', 'Gerente'), ('user-rol-ventas', 'Ventas'),
  ('user-rol-liquidaciones', 'Liquidaciones'), ('user-rol-marketing', 'Marketing'), ('user-rol-soporte', 'Soporte'),
  ('user-rol-b-gerente', 'Gerente')
) AS e(id, rol)
LEFT JOIN "users" u ON u."id" = e.id
WHERE u."id" IS NULL OR u."role"::text <> e.rol OR u."roles" <> ARRAY[e.rol]::"UserRole"[]

UNION ALL
SELECT 'invitación con rol cambiado', e.id
FROM (VALUES ('inv-rol-pendiente', 'Ventas'), ('inv-rol-vencida', 'Liquidaciones'), ('inv-rol-aceptada', 'Soporte')) AS e(id, rol)
LEFT JOIN "user_invitations" i ON i."id" = e.id
WHERE i."id" IS NULL OR i."role"::text <> e.rol OR i."roles" <> ARRAY[e.rol]::"UserRole"[]

UNION ALL
SELECT 'falta la restricción ' || n.name, n.name
FROM (VALUES ('users_roles_not_empty'), ('user_invitations_roles_not_empty')) AS n(name)
WHERE NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conname = n.name AND c.contype = 'c')

UNION ALL
SELECT 'falta el disparador ' || n.name, n.name
FROM (VALUES ('users_sync_roles'), ('user_invitations_sync_roles')) AS n(name)
WHERE NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgname = n.name AND NOT t.tgisinternal)

UNION ALL
-- La regla de la lista: al menos uno, sin nulos ni repetidos.
SELECT 'regla de la lista de roles inesperada', c.caso
FROM (VALUES
  ('uno',        realfy_valid_roles(ARRAY['Ventas']::"UserRole"[]),                   true),
  ('dos',        realfy_valid_roles(ARRAY['Ventas', 'Liquidaciones']::"UserRole"[]),  true),
  ('vacía',      realfy_valid_roles(ARRAY[]::"UserRole"[]),                           false),
  ('con nulo',   realfy_valid_roles(ARRAY['Ventas', NULL]::"UserRole"[]),             false),
  ('repetida',   realfy_valid_roles(ARRAY['Ventas', 'Ventas']::"UserRole"[]),         false),
  ('nula',       coalesce(realfy_valid_roles(NULL), false),                           false)
) AS c(caso, obtenido, esperado)
WHERE c.obtenido IS DISTINCT FROM c.esperado

UNION ALL
-- El rol principal sigue el orden de prioridad.
SELECT 'rol principal inesperado', c.caso
FROM (VALUES
  ('ventas+liquidaciones', realfy_primary_role(ARRAY['Ventas', 'Liquidaciones']::"UserRole"[])::text, 'Liquidaciones'),
  ('lectura+gerente',      realfy_primary_role(ARRAY['Lectura', 'Gerente']::"UserRole"[])::text,      'Gerente'),
  ('marketing+soporte',    realfy_primary_role(ARRAY['Marketing', 'Soporte']::"UserRole"[])::text,    'Soporte'),
  ('lectura+admin',        realfy_primary_role(ARRAY['Lectura', 'Admin']::"UserRole"[])::text,        'Admin'),
  ('vacío',                coalesce(realfy_primary_role(ARRAY[]::"UserRole"[])::text, 'NULL'),         'NULL')
) AS c(caso, obtenido, esperado)
WHERE c.obtenido <> c.esperado;
