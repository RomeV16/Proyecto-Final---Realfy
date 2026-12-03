-- migracion: 20261129154500_eliminacion_logica_perfil_proveedor
-- Eliminación lógica del perfil de proveedor. Los perfiles existentes quedan vivos: ninguno con
-- marca de eliminación, ni con autor sin fecha. Los perfiles de personas eliminadas quedan fuera: la migración que
-- da de baja en cascada esos perfiles (verificación 49) corre después y les pone la baja de su persona.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'perfil de proveedor con marca de baja tras la migración' AS problema, "id" AS detalle
FROM "provider_profiles" pp WHERE pp."deletedAt" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "persons" p WHERE p."id" = pp."personId" AND p."deletedAt" IS NOT NULL)
UNION ALL
SELECT 'perfil de proveedor con autor de baja sin fecha', "id"
FROM "provider_profiles" WHERE "deletedById" IS NOT NULL AND "deletedAt" IS NULL;
