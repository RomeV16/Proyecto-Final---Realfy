-- migracion: 20261129195041_baja_en_cascada_de_perfil_y_credenciales_de_personas_eliminadas
-- CP-2849. Los perfiles de proveedor, las credenciales, las invitaciones y las sesiones del portal de personas
-- eliminadas caen con ellas; las de personas vivas no se tocan y un perfil dado de baja ANTES que su persona conserva su
-- propia fecha. Devuelve filas SOLO si algo salió mal.

SELECT 'perfil de persona eliminada que sigue vivo o con una baja posterior a la de su persona' AS problema, pp."id" AS detalle
FROM "provider_profiles" pp JOIN "persons" p ON p."id" = pp."personId"
WHERE p."deletedAt" IS NOT NULL AND (pp."deletedAt" IS NULL OR pp."deletedAt" > p."deletedAt")
UNION ALL
-- prv-12 estaba vivo: toma la fecha y el autor de la baja de su persona.
SELECT 'perfil vivo sin la baja de su persona', pp."id"
FROM "provider_profiles" pp JOIN "persons" p ON p."id" = pp."personId"
WHERE pp."id" = 'prv-12' AND (pp."deletedAt" IS DISTINCT FROM p."deletedAt" OR pp."deletedById" IS DISTINCT FROM p."deletedById")
UNION ALL
-- prv-18 se dio de baja antes (seed-perfiles-dados-de-baja-antes.sql): conserva su fecha y su autor.
SELECT 'perfil dado de baja antes que su persona perdió su fecha', 'prv-18'
WHERE NOT EXISTS (
  SELECT 1 FROM "provider_profiles" pp JOIN "persons" p ON p."id" = pp."personId"
  WHERE pp."id" = 'prv-18' AND pp."deletedAt" = '2026-03-01 10:00:00' AND pp."deletedById" = 'user-a' AND pp."deletedAt" < p."deletedAt"
)
UNION ALL
-- La pausa del perfil (isActive) no cambia con la baja de la persona.
SELECT 'perfil con la pausa alterada', 'prv-18'
WHERE NOT EXISTS (SELECT 1 FROM "provider_profiles" WHERE "id" = 'prv-18' AND "isActive" = false)
   OR NOT EXISTS (SELECT 1 FROM "provider_profiles" WHERE "id" = 'prv-12' AND "isActive" = true)
UNION ALL
SELECT 'perfil de una persona viva con marca de baja', pp."id"
FROM "provider_profiles" pp JOIN "persons" p ON p."id" = pp."personId"
WHERE p."deletedAt" IS NULL AND pp."deletedAt" IS NOT NULL
UNION ALL
SELECT 'credencial de persona eliminada que sigue activa', c."id"
FROM "inquilino_credentials" c JOIN "persons" p ON p."id" = c."personId"
WHERE p."deletedAt" IS NOT NULL AND c."isActive" = true
UNION ALL
SELECT 'sesión del portal de persona eliminada sin revocar', t."id"
FROM "portal_refresh_tokens" t JOIN "persons" p ON p."id" = t."personId"
WHERE p."deletedAt" IS NOT NULL AND t."isRevoked" = false
UNION ALL
-- La invitación pendiente de una persona eliminada venció; la de la viva y la ya aceptada siguen como estaban.
SELECT 'invitación pendiente de persona eliminada que sigue vigente', i."id"
FROM "portal_invitations" i JOIN "persons" p ON p."id" = i."personId"
WHERE p."deletedAt" IS NOT NULL AND i."acceptedAt" IS NULL AND i."expiresAt" > now()
  -- Solo las de seed.sql: seed-xy-credenciales-del-portal.sql carga las suyas (pinv-*) después de esta migración.
  AND i."id" ~ '^inv-[0-9]+$'
UNION ALL
SELECT 'invitación de persona viva o ya aceptada tocada', 'inv-13/inv-18'
WHERE NOT EXISTS (SELECT 1 FROM "portal_invitations" WHERE "id" = 'inv-13' AND "expiresAt" = '2099-01-01 00:00:00')
   OR NOT EXISTS (SELECT 1 FROM "portal_invitations" WHERE "id" = 'inv-18' AND "expiresAt" = '2099-01-01 00:00:00' AND "acceptedAt" IS NOT NULL)
UNION ALL
-- La persona viva (p13) conserva su credencial activa y su sesión.
SELECT 'credencial o sesión de persona viva tocada', 'p13'
WHERE NOT EXISTS (SELECT 1 FROM "inquilino_credentials" WHERE "id" = 'cred-13' AND "isActive" = true)
   OR NOT EXISTS (SELECT 1 FROM "portal_refresh_tokens" WHERE "id" = 'rt-13' AND "isRevoked" = false)
UNION ALL
-- No se pierde ninguna fila. Se cuentan solo las de seed.sql: seed-xy-credenciales-del-portal.sql y
-- seed-zz-tokens-de-sesion.sql agregan las suyas después de esta migración.
SELECT 'conteo inesperado', t.tabla || ': esperado ' || t.esperado || ', hay ' || t.hay
FROM (
  SELECT 'inquilino_credentials' AS tabla, 3 AS esperado, (SELECT count(*) FROM "inquilino_credentials" WHERE "id" ~ '^cred-[0-9]+$') AS hay
  UNION ALL SELECT 'portal_refresh_tokens', 2, (SELECT count(*) FROM "portal_refresh_tokens" WHERE "id" ~ '^rt-[0-9]+$')
  UNION ALL SELECT 'portal_invitations', 3, (SELECT count(*) FROM "portal_invitations" WHERE "id" ~ '^inv-[0-9]+$')
  UNION ALL SELECT 'provider_profiles', 3, (SELECT count(*) FROM "provider_profiles")
) t
WHERE t.esperado <> t.hay;
