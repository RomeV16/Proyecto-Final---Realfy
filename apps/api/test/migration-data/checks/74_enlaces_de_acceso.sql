-- migracion: 20261201193822_enlaces_de_acceso
-- Las invitaciones del equipo pendientes pasan a `access_links` con el mismo id y el mismo hash (los enlaces ya mandados
-- siguen sirviendo); una por correo e inmobiliaria, la más nueva; ni la aceptada ni la revocada. La tabla vieja no se
-- toca. Los mensajes que seguían en cola se cancelan (no se mandan por el despliegue). Los correos del equipo pasan a minúsculas salvo donde chocan.
SELECT 'enlace de la semilla mal copiado' AS problema, e.id AS detalle
FROM (VALUES
  ('inv-rol-pendiente', 'pendiente@ejemplo.invalid',      'hash-ficticio-pendiente'),
  ('inv-rol-vencida',   'vencida@ejemplo.invalid',        'hash-ficticio-vencida'),
  ('inv-enl-nueva',     'nueva.persona@ejemplo.invalid',  'hash-ficticio-enl-nueva')
) AS e(id, email, hash)
LEFT JOIN "access_links" a ON a."id" = e.id
WHERE a."id" IS NULL
   OR a."purpose" <> 'StaffInvitation'
   OR a."email" <> e.email
   OR a."tokenHash" <> e.hash
   OR a."usedAt" IS NOT NULL OR a."revokedAt" IS NOT NULL
   OR a."tenantId" <> 'tenant-a'

UNION ALL
SELECT 'enlace que no debía copiarse', a."id"
FROM "access_links" a
WHERE a."id" IN ('inv-rol-aceptada', 'inv-enl-vieja', 'inv-enl-revocada')

UNION ALL
SELECT 'cantidad de enlaces del equipo', count(*)::text
FROM "access_links"
WHERE "purpose" = 'StaffInvitation'
HAVING count(*) <> 3

UNION ALL
-- Los roles se copian tal cual estaban.
SELECT 'roles del enlace cambiados', e.id
FROM (VALUES ('inv-rol-pendiente', 'Ventas'), ('inv-rol-vencida', 'Liquidaciones'), ('inv-enl-nueva', 'Gerente')) AS e(id, rol)
LEFT JOIN "access_links" a ON a."id" = e.id
WHERE a."id" IS NULL OR a."roles" <> ARRAY[e.rol]::"UserRole"[]

UNION ALL
-- `user_invitations` queda como estaba (sin escritura).
SELECT 'invitaciones viejas cambiadas', count(*)::text
FROM "user_invitations"
WHERE "id" LIKE 'inv-enl-%' OR "id" LIKE 'inv-rol-%'
HAVING count(*) <> 6

UNION ALL
-- Los mensajes de la cola vieja se cancelan sin enlace en `vars`: nada sale por el despliegue.
SELECT 'mensaje pendiente no cancelado', m."id"
FROM "message_outbox" m
WHERE m."id" = 'msg-enl-pendiente'
  AND (m."status" <> 'Cancelled' OR m."statusReason" <> 'NOT_SENT_AT_DEPLOY' OR m."vars" <> '{}'::jsonb OR m."nextAttemptAt" IS NOT NULL)

UNION ALL
SELECT 'mensaje enviado tocado', m."id"
FROM "message_outbox" m
WHERE m."id" = 'msg-enl-enviado'
  AND (m."status" <> 'Sent' OR m."relatedType" <> 'UserInvitation' OR m."idempotencyKey" <> 'UserInvitation:inv-enl-vieja:fedcba9876543210')

UNION ALL
-- Correos del equipo en minúsculas, salvo el par que chocaba entre inmobiliarias (se resuelve a mano).
SELECT 'correo del equipo sin pasar a minúsculas', u."id"
FROM "users" u
WHERE u."email" <> lower(u."email") AND u."id" <> 'user-enl-choque-a'

UNION ALL
SELECT 'correo con choque modificado', u."id"
FROM "users" u
WHERE (u."id" = 'user-enl-choque-a' AND u."email" <> 'Choque@Ejemplo.invalid')
   OR (u."id" = 'user-enl-choque-b' AND u."email" <> 'choque@ejemplo.invalid')
   OR (u."id" = 'user-enl-mixto' AND u."email" <> 'mixto.uno@ejemplo.invalid')

UNION ALL
-- El índice único parcial y la regla de roles existen.
SELECT 'falta el índice único parcial', 'access_links_open_staff_email'
WHERE NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'access_links_open_staff_email')

UNION ALL
SELECT 'falta la regla de roles', 'access_links_staff_roles_valid'
WHERE NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'access_links_staff_roles_valid')

UNION ALL
-- El registro de envíos (de él salen los topes diarios) existe, con sus índices, y arranca vacío.
SELECT 'falta el registro de envíos', 'access_link_sends'
WHERE to_regclass('"access_link_sends"') IS NULL

UNION ALL
SELECT 'registro de envíos con filas', count(*)::text
FROM "access_link_sends"
HAVING count(*) <> 0;
