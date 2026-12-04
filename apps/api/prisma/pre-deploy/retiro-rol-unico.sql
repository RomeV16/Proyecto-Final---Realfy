-- Lo que frenaría la migración `retiro_del_rol_unico_y_de_las_invitaciones_viejas`, control por control (U3, ADR-0025 y ADR-0028).
-- Cada consulta es la MISMA que usa la guarda de esa migración: se corre en solo lectura contra la base ANTES de desplegar esa
-- versión (`psql "$DATABASE_URL" -f apps/api/prisma/pre-deploy/retiro-rol-unico.sql`) y tiene que dar cero filas. Si da alguna, se
-- corrige primero (reinvitar o revocar, completar `roles`); si la migración ya falló en el arranque, ver «Si una guarda se niega»
-- en docs/despliegue.md. Una prueba (CP-4856) comprueba que el texto de cada consulta es idéntico en los dos lugares.
SELECT control, cantidad FROM (
  SELECT 'usuarios sin roles' AS control, count(*) AS cantidad
  FROM "users" WHERE "roles" IS NULL OR cardinality("roles") = 0
  UNION ALL SELECT 'usuarios con un rol que roles no incluye', count(*)
  FROM "users" WHERE "roles" IS NOT NULL AND NOT ("role" = ANY ("roles"))
  UNION ALL SELECT 'invitaciones del equipo vigentes sin enlace de acceso', count(*)
  FROM "user_invitations" i
  WHERE i."acceptedAt" IS NULL AND i."revokedAt" IS NULL AND i."expiresAt" > now()
    AND NOT EXISTS (
      SELECT 1 FROM "access_links" a
      WHERE a."purpose" = 'StaffInvitation' AND a."tenantId" = i."tenantId" AND lower(a."email") = lower(i."email"))
    AND NOT EXISTS (
      SELECT 1 FROM "users" u WHERE u."tenantId" = i."tenantId" AND lower(u."email") = lower(i."email"))
  UNION ALL SELECT 'invitaciones del portal con token en claro', count(*)
  FROM "portal_invitations" WHERE "token" NOT LIKE 'migrado:%'
  UNION ALL SELECT 'invitaciones del portal vigentes sin enlace de acceso', count(*)
  FROM "portal_invitations" i
  JOIN "persons" p ON p."id" = i."personId"
  WHERE i."acceptedAt" IS NULL AND i."expiresAt" > now()
    AND p."deletedAt" IS NULL AND p."email" IS NOT NULL AND btrim(p."email") <> ''
    AND NOT EXISTS (SELECT 1 FROM "access_links" a WHERE a."purpose" = 'PortalInvitation' AND a."personId" = i."personId")
    AND NOT EXISTS (SELECT 1 FROM "inquilino_credentials" c WHERE c."personId" = i."personId")
) controles WHERE cantidad > 0 ORDER BY control;
