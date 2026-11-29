-- migracion: 20261129130000_eliminacion_logica_perfil_proveedor
-- Eliminación lógica del perfil de proveedor. Los perfiles existentes quedan vivos: ninguno con
-- marca de eliminación, ni con autor sin fecha.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'perfil de proveedor con marca de baja tras la migración' AS problema, "id" AS detalle
FROM "provider_profiles" WHERE "deletedAt" IS NOT NULL
UNION ALL
SELECT 'perfil de proveedor con autor de baja sin fecha', "id"
FROM "provider_profiles" WHERE "deletedById" IS NOT NULL AND "deletedAt" IS NULL;
