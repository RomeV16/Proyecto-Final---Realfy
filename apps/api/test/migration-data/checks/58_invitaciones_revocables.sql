-- migracion: 20261201193722_invitaciones_revocables
-- Las filas inv-enl-* las siembra seed-xx-enlaces-de-acceso (después de esta migración) y no cuentan. La columna nace vacía: ninguna invitación existente queda revocada, y las tres de la semilla siguen como estaban.
SELECT 'invitación revocada por la migración' AS problema, i."id" AS detalle
FROM "user_invitations" i
WHERE i."revokedAt" IS NOT NULL AND i."id" NOT LIKE 'inv-enl-%'

UNION ALL
SELECT 'invitación de la semilla cambiada', e.id
FROM (VALUES ('inv-rol-pendiente', false), ('inv-rol-vencida', false), ('inv-rol-aceptada', true)) AS e(id, aceptada)
LEFT JOIN "user_invitations" i ON i."id" = e.id
WHERE i."id" IS NULL OR (i."acceptedAt" IS NOT NULL) <> e.aceptada;
