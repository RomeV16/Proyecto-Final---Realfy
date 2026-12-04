-- Lo que frenaría la migración `retira_is_active_de_personas_propiedades_interesados_y_emisores` (PR 11, ADR-0020), control por control.
-- Cada consulta es la MISMA que usa la guarda de esa migración: se corre en solo lectura contra la base ANTES de desplegar esa versión
-- (`psql "$DATABASE_URL" -f apps/api/prisma/pre-deploy/retiro-is-active.sql`) y tiene que dar cero filas. Si da alguna, se marca
-- `deletedAt` en la fila dada de baja solo con `isActive` (o se limpia en el emisor reactivado) y se repite; si la migración ya falló en
-- el arranque, ver «Si una guarda se niega» en docs/despliegue.md. Una prueba (CP-4887) comprueba que el texto de cada consulta es
-- idéntico en los dos lugares.
SELECT control, cantidad FROM (
  SELECT 'personas dadas de baja solo con isActive' AS control, count(*) AS cantidad
  FROM "persons" WHERE "isActive" = false AND "deletedAt" IS NULL
  UNION ALL SELECT 'propiedades dadas de baja solo con isActive', count(*)
  FROM "properties" WHERE "isActive" = false AND "deletedAt" IS NULL
  UNION ALL SELECT 'interesados dados de baja solo con isActive', count(*)
  FROM "leads" WHERE "isActive" = false AND "deletedAt" IS NULL
  UNION ALL SELECT 'emisores dados de baja solo con isActive', count(*)
  FROM "arca_issuers" WHERE "isActive" = false AND "deletedAt" IS NULL
  UNION ALL SELECT 'emisores reactivados con la baja puesta', count(*)
  FROM "arca_issuers" WHERE "isActive" = true AND "deletedAt" IS NOT NULL
) controles WHERE cantidad > 0 ORDER BY control;
