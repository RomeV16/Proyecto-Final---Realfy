-- Cuarta semilla: un perfil de proveedor que se dio de baja ANTES que su persona (dejó de ser proveedor y meses después
-- se eliminó a la persona). La columna `provider_profiles.deletedAt` nace en la migración del ancla, así que el ensayo
-- aplica las migraciones hasta ella y recién ahí carga estos datos. El perfil prv-18 (de p18, eliminada el 4 ago) lo
-- conserva con su propia fecha cuando la baja en cascada corrige los perfiles de las personas eliminadas.
-- esquema: 20261129154500_eliminacion_logica_perfil_proveedor

UPDATE "provider_profiles" SET "deletedAt" = '2026-03-01 10:00:00', "deletedById" = 'user-a' WHERE "id" = 'prv-18';
