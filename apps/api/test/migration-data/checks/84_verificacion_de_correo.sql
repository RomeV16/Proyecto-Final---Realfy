-- migracion: 20261202143805_verificacion_de_correo
-- Las cuentas activas que ya existían (usuarios del equipo y accesos al portal con correo) quedan verificadas con su fecha
-- de alta y sin la marca de pendiente: la regla nueva rige solo para las que se creen desde ahora, y nadie queda sin poder
-- ingresar por el despliegue. Las dadas de baja no se dan por verificadas (sin fecha), y ninguna queda marcada pendiente. Los enlaces existentes no tienen la prueba de entrega por correo, no nace ninguna revisión del acceso al portal
-- ni ningún enlace de verificación, y las columnas y el índice nuevos están.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'usuario sin verificar tras la migración' AS problema, u."id" AS detalle
FROM "users" u
WHERE u."emailVerificationPending" IS DISTINCT FROM false
   OR u."emailVerifiedAt" IS DISTINCT FROM (CASE WHEN u."isActive" THEN u."createdAt" END)

UNION ALL
SELECT 'acceso al portal sin verificar tras la migración', c."id"
FROM "inquilino_credentials" c
WHERE c."emailVerificationPending" IS DISTINCT FROM false
   OR c."emailVerifiedAt" IS DISTINCT FROM (CASE WHEN c."isActive" AND c."loginEmail" IS NOT NULL THEN c."createdAt" END)

UNION ALL
SELECT 'enlace con prueba de entrega que nadie mandó', a."id"
FROM "access_links" a
WHERE a."deliveredToEmail" IS NOT NULL OR a."purpose" = 'EmailVerification'

UNION ALL
SELECT 'revisión del acceso al portal que no debía existir', r."id"
FROM "portal_access_reviews" r

UNION ALL
SELECT 'falta el índice único de la revisión abierta', 'portal_access_reviews_open_person'
WHERE NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'portal_access_reviews_open_person')

UNION ALL
SELECT 'el índice de la revisión abierta no es único ni parcial', 'portal_access_reviews_open_person'
FROM pg_indexes
WHERE indexname = 'portal_access_reviews_open_person'
  AND (indexdef NOT LIKE 'CREATE UNIQUE INDEX%' OR indexdef NOT LIKE '%Pending%' OR indexdef NOT LIKE '%Kept%')

UNION ALL
-- Los dos valores nuevos de enum existen.
SELECT 'valor del enum que falta', v.etiqueta
FROM (VALUES ('AccessLinkPurpose', 'EmailVerification'), ('NotificationType', 'PortalAccessReview')) AS v(tipo, etiqueta)
WHERE NOT EXISTS (
  SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = v.tipo AND e.enumlabel = v.etiqueta
);
