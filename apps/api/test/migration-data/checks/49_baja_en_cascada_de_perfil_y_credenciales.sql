-- migracion: 20261129195041_baja_en_cascada_de_perfil_y_credenciales_de_personas_eliminadas
-- CP-2849. Los perfiles de proveedor y las credenciales del portal de personas eliminadas caen con ellas; las de personas
-- vivas no se tocan. Devuelve filas SOLO si algo salió mal.

SELECT 'perfil de persona eliminada sin la baja de su persona' AS problema, pp."id" AS detalle
FROM "provider_profiles" pp JOIN "persons" p ON p."id" = pp."personId"
WHERE p."deletedAt" IS NOT NULL
  AND (pp."deletedAt" IS DISTINCT FROM p."deletedAt" OR pp."deletedById" IS DISTINCT FROM p."deletedById")
UNION ALL
SELECT 'perfil de persona eliminada que sigue vivo', pp."id"
FROM "provider_profiles" pp JOIN "persons" p ON p."id" = pp."personId"
WHERE p."deletedAt" IS NOT NULL AND pp."deletedAt" IS NULL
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
-- La persona viva (p13) conserva su credencial activa y su sesión.
SELECT 'credencial o sesión de persona viva tocada', 'p13'
WHERE NOT EXISTS (SELECT 1 FROM "inquilino_credentials" WHERE "id" = 'cred-13' AND "isActive" = true)
   OR NOT EXISTS (SELECT 1 FROM "portal_refresh_tokens" WHERE "id" = 'rt-13' AND "isRevoked" = false)
UNION ALL
-- No se pierde ninguna fila.
SELECT 'conteo inesperado', t.tabla || ': esperado ' || t.esperado || ', hay ' || t.hay
FROM (
  SELECT 'inquilino_credentials' AS tabla, 3 AS esperado, (SELECT count(*) FROM "inquilino_credentials") AS hay
  UNION ALL SELECT 'portal_refresh_tokens', 2, (SELECT count(*) FROM "portal_refresh_tokens")
  UNION ALL SELECT 'provider_profiles', 3, (SELECT count(*) FROM "provider_profiles")
) t
WHERE t.esperado <> t.hay;
