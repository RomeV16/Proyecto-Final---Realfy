-- Sexta semilla: un usuario de cada rol del equipo y tres invitaciones (pendiente vigente, pendiente vencida y
-- aceptada), para ensayar el relleno de los roles múltiples. Todo es inventado.
-- esquema: 20261130065010_meses_a_revisar_guardados

BEGIN;
INSERT INTO "users" ("id", "email", "passwordHash", "firstName", "lastName", "role", "tenantId", "isActive", "updatedAt") VALUES
  ('user-rol-admin',         'rol-admin@ejemplo.invalid',         'hash-ficticio', 'Rol', 'Admin',         'Admin',         'tenant-a', true,  now()),
  ('user-rol-gerente',       'rol-gerente@ejemplo.invalid',       'hash-ficticio', 'Rol', 'Gerente',       'Gerente',       'tenant-a', true,  now()),
  ('user-rol-ventas',        'rol-ventas@ejemplo.invalid',        'hash-ficticio', 'Rol', 'Ventas',        'Ventas',        'tenant-a', true,  now()),
  ('user-rol-liquidaciones', 'rol-liquidaciones@ejemplo.invalid', 'hash-ficticio', 'Rol', 'Liquidaciones', 'Liquidaciones', 'tenant-a', true,  now()),
  ('user-rol-marketing',     'rol-marketing@ejemplo.invalid',     'hash-ficticio', 'Rol', 'Marketing',     'Marketing',     'tenant-a', true,  now()),
  -- Desactivado: el relleno no mira si está activo.
  ('user-rol-soporte',       'rol-soporte@ejemplo.invalid',       'hash-ficticio', 'Rol', 'Soporte',       'Soporte',       'tenant-a', false, now()),
  ('user-rol-b-gerente',     'rol-gerente@ejemplo-b.invalid',     'hash-ficticio', 'Rol', 'Gerente B',     'Gerente',       'tenant-b', true,  now());

INSERT INTO "user_invitations" ("id", "email", "role", "tenantId", "invitedByUserId", "token", "expiresAt", "acceptedAt") VALUES
  ('inv-rol-pendiente', 'pendiente@ejemplo.invalid', 'Ventas',        'tenant-a', 'user-a', 'hash-ficticio-pendiente', '2099-01-01 00:00:00', NULL),
  ('inv-rol-vencida',   'vencida@ejemplo.invalid',   'Liquidaciones', 'tenant-a', 'user-a', 'hash-ficticio-vencida',   '2026-01-01 00:00:00', NULL),
  ('inv-rol-aceptada',  'aceptada@ejemplo.invalid',  'Soporte',       'tenant-b', 'user-b', 'hash-ficticio-aceptada',  '2026-01-08 00:00:00', '2026-01-02 00:00:00');
COMMIT;
