-- migracion: 20261202042500_credenciales_del_portal
-- Cada acceso al portal queda con su correo de acceso (`loginEmail`, en minúsculas y sin espacios, único): el de la ficha.
-- Si dos accesos chocan, queda con el valor el activo y, entre iguales, el más antiguo; los demás en NULL (tienen que ser
-- invitados de nuevo). Una persona eliminada o sin correo queda en NULL. Las invitaciones del portal pendientes y vigentes
-- pasan a `access_links` con el hash del token en claro (los enlaces ya mandados siguen sirviendo), una por persona (la más
-- nueva); la vencida, la aceptada y la de una persona eliminada no. Ningún token en claro queda en `portal_invitations`.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'correo de acceso mal rellenado' AS problema, e.id AS detalle
FROM (VALUES
  ('cred-pp-ana',       'ana.portal@ejemplo.invalid'),
  ('cred-pp-ana2',      NULL),
  ('cred-pp-inact',     NULL),
  ('cred-pp-activa',    'ines.acceso@ejemplo.invalid'),
  ('cred-pp-sincorreo', NULL),
  ('cred-pp-borrada',   NULL)
) AS e(id, correo)
JOIN "inquilino_credentials" c ON c."id" = e.id
WHERE c."loginEmail" IS DISTINCT FROM e.correo

UNION ALL
-- Las credenciales de la semilla base son de personas sin correo en la ficha: quedan sin correo de acceso.
SELECT 'credencial de la semilla base con correo de acceso', c."id"
FROM "inquilino_credentials" c
WHERE c."id" IN ('cred-12', 'cred-13', 'cred-18') AND c."loginEmail" IS NOT NULL

UNION ALL
-- Los correos de acceso son únicos y están en minúsculas.
SELECT 'correo de acceso repetido', "loginEmail"
FROM "inquilino_credentials"
WHERE "loginEmail" IS NOT NULL
GROUP BY "loginEmail"
HAVING count(*) > 1

UNION ALL
SELECT 'correo de acceso con mayúsculas o espacios', "id"
FROM "inquilino_credentials"
WHERE "loginEmail" IS NOT NULL AND "loginEmail" <> lower(btrim("loginEmail"))

UNION ALL
-- La credencial no cambia en nada más: ni activa ni contraseña.
SELECT 'credencial tocada', c."id"
FROM "inquilino_credentials" c
WHERE c."id" IN ('cred-pp-ana', 'cred-pp-ana2', 'cred-pp-inact', 'cred-pp-activa', 'cred-pp-sincorreo', 'cred-pp-borrada')
  AND (c."passwordHash" <> 'hash-inventado'
       OR c."isActive" <> (c."id" NOT IN ('cred-pp-inact', 'cred-pp-borrada')))

UNION ALL
SELECT 'cantidad de credenciales', count(*)::text
FROM "inquilino_credentials"
HAVING count(*) <> 9

UNION ALL
-- Los enlaces del portal copiados: una invitación por persona, con el hash del token en claro y el correo de la ficha.
SELECT 'enlace del portal mal copiado', e.id
FROM (VALUES
  ('pinv-vig-nueva', 'pp-inv-vig', 'vera.invitada@ejemplo.invalid', 'invitacion-portal-nueva-0002')
) AS e(id, persona, correo, token)
LEFT JOIN "access_links" a ON a."id" = e.id
WHERE a."id" IS NULL
   OR a."purpose" <> 'PortalInvitation'
   OR a."personId" <> e.persona
   OR a."email" <> e.correo
   OR a."tokenHash" <> encode(sha256(convert_to(e.token, 'UTF8')), 'hex')
   OR a."tenantId" <> 'tenant-a'
   OR a."createdById" <> 'user-a'
   OR a."usedAt" IS NOT NULL OR a."revokedAt" IS NOT NULL

UNION ALL
SELECT 'enlace del portal que no debía copiarse', a."id"
FROM "access_links" a
WHERE a."id" IN ('pinv-vig-vieja', 'pinv-venc', 'pinv-acep', 'pinv-borr')

UNION ALL
-- Las invitaciones de la semilla base son de personas sin correo (o eliminadas): no se copian. Queda un solo enlace.
SELECT 'cantidad de enlaces del portal', count(*)::text
FROM "access_links"
WHERE "purpose" = 'PortalInvitation'
HAVING count(*) <> 1

UNION ALL
-- Ningún token en claro queda en la tabla vieja; las filas siguen (sin escritura hasta su retiro).
SELECT 'token en claro en la invitación vieja', "id"
FROM "portal_invitations"
WHERE "token" <> 'migrado:' || "id"

UNION ALL
SELECT 'invitaciones viejas perdidas', count(*)::text
FROM "portal_invitations"
HAVING count(*) <> 8

UNION ALL
-- El índice único del correo de acceso, el de una abierta por persona y la regla de las invitaciones del portal existen.
SELECT 'falta el índice único del correo de acceso', 'inquilino_credentials_loginEmail_key'
WHERE NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'inquilino_credentials_loginEmail_key')

UNION ALL
SELECT 'falta el índice único parcial del portal', 'access_links_open_person'
WHERE NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'access_links_open_person' AND indexdef LIKE '%WHERE%')

UNION ALL
SELECT 'falta la regla de enlaces del portal', 'access_links_portal_person'
WHERE NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'access_links_portal_person')

UNION ALL
SELECT 'falta la clave foránea a la persona', 'access_links_personId_fkey'
WHERE NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'access_links_personId_fkey')

UNION ALL
-- El correo del equipo de los enlaces del equipo no se tocó.
SELECT 'enlace del equipo tocado', a."id"
FROM "access_links" a
WHERE a."purpose" = 'StaffInvitation' AND a."personId" IS NOT NULL;
