-- migracion: 20261202141127_tokens_de_sesion_hasheados
-- Los tokens de renovación del personal y del portal quedan guardados como su SHA-256 en hexadecimal, hasheados en el lugar:
-- ninguno conserva el valor en claro, el hash es el del token que tenía la semilla (así la sesión abierta sigue sirviendo,
-- porque la aplicación hashea el valor que recibe) y ninguna fila cambia de estado, de vencimiento ni de dueño.
-- La migración agrega además `rotatedAt` y `graceUsedAt` (nulas) al token del portal.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'token del personal sin hashear' AS problema, "id" AS detalle
FROM "refresh_tokens"
WHERE "token" !~ '^[0-9a-f]{64}$'

UNION ALL
SELECT 'token del portal sin hashear', "id"
FROM "portal_refresh_tokens"
WHERE "token" !~ '^[0-9a-f]{64}$'

UNION ALL
-- El hash es el del valor que tenía cada fila de la semilla.
SELECT 'hash del personal distinto del esperado', e.id
FROM (VALUES
  ('rt-st-vigente',  '3f2a6c1e-8b4d-4f6a-9c2e-5d7b1a0e4c11'),
  ('rt-st-revocado', '9d1b7e52-0c3a-4a8f-b6d4-2e8f5c7a9b22'),
  ('rt-st-vencido',  'c4e8a0b3-6d1f-4e29-8a7b-1f3d9e5c6a33')
) AS e(id, original)
LEFT JOIN "refresh_tokens" t ON t."id" = e.id
WHERE t."token" IS DISTINCT FROM encode(sha256(convert_to(e.original, 'UTF8')), 'hex')

UNION ALL
SELECT 'hash del portal distinto del esperado', e.id
FROM (VALUES
  ('rt-pt-vigente',  '7a5c3e91-2b4d-4c6e-9f08-d1a2b3c4e544'),
  ('rt-pt-revocado', 'e0f1a2b3-c4d5-4e6f-8a9b-0c1d2e3f4a55'),
  ('rt-pt-vencido',  '1b2c3d4e-5f6a-4b7c-8d9e-a0b1c2d3e466'),
  ('rt-12',          'token-inventado-12'),
  ('rt-13',          'token-inventado-13')
) AS e(id, original)
LEFT JOIN "portal_refresh_tokens" t ON t."id" = e.id
WHERE t."token" IS DISTINCT FROM encode(sha256(convert_to(e.original, 'UTF8')), 'hex')

UNION ALL
-- Solo cambió el valor del token: el estado y el vencimiento de cada sesión quedan como estaban.
SELECT 'estado de sesión del personal alterado', t."id"
FROM "refresh_tokens" t
WHERE (t."id" = 'rt-st-vigente'  AND (t."isRevoked" OR t."expiresAt" <> '2099-01-01 00:00:00'))
   OR (t."id" = 'rt-st-revocado' AND NOT t."isRevoked")
   OR (t."id" = 'rt-st-vencido'  AND (t."isRevoked" OR t."expiresAt" <> '2020-01-01 00:00:00'))

UNION ALL
SELECT 'estado de sesión del portal alterado', t."id"
FROM "portal_refresh_tokens" t
WHERE (t."id" = 'rt-pt-vigente'  AND (t."isRevoked" OR t."expiresAt" <> '2099-01-01 00:00:00'))
   OR (t."id" = 'rt-pt-revocado' AND NOT t."isRevoked")
   OR (t."id" = 'rt-pt-vencido'  AND (t."isRevoked" OR t."expiresAt" <> '2020-01-01 00:00:00'))
   -- rt-12 es de una persona eliminada: otra migración (la baja en cascada) la revoca, y no es de esta; rt-13 no cambia.
   OR (t."id" = 'rt-13' AND (t."isRevoked" OR t."expiresAt" <> '2027-01-01 00:00:00'))

UNION ALL
-- Las columnas de la gracia existen y quedan nulas en las filas anteriores: ningún token ya rotado gana una gracia.
SELECT 'columnas de la gracia ausentes', c.col
FROM (VALUES ('rotatedAt'), ('graceUsedAt')) AS c(col)
WHERE NOT EXISTS (
  SELECT 1 FROM information_schema.columns i
  WHERE i.table_name = 'portal_refresh_tokens' AND i.column_name = c.col
)

UNION ALL
SELECT 'token del portal con gracia sin haberse rotado', t."id"
FROM "portal_refresh_tokens" t
WHERE t."id" LIKE 'rt-%' AND (to_jsonb(t) ->> 'rotatedAt' IS NOT NULL OR to_jsonb(t) ->> 'graceUsedAt' IS NOT NULL)

UNION ALL
-- No se perdió ni se agregó ninguna sesión: 3 del personal y 5 del portal.
SELECT 'conteo de sesiones inesperado', c.tabla || ': esperado ' || c.esperado || ', hay ' || c.hay
FROM (
  SELECT 'refresh_tokens' AS tabla, 3 AS esperado, (SELECT count(*) FROM "refresh_tokens") AS hay
  UNION ALL SELECT 'portal_refresh_tokens', 5, (SELECT count(*) FROM "portal_refresh_tokens")
) c
WHERE c.esperado <> c.hay;
