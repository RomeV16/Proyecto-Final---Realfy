-- migracion: 20261130225206_eliminacion_logica_emisor_punto_de_venta_y_certificado
-- Eliminación lógica del emisor, el punto de venta y el certificado ARCA. Lo eliminado lo decide el estado del
-- emisor (`isActive = false`, que solo escribía la baja); la auditoría solo da fecha y autor: el último DELETE con su
-- id en su inmobiliaria, posterior a su alta. Los vivos, los puntos de venta y los certificados no cambian, ni pierde
-- nada un comprobante. Ninguna fecha es futura ni anterior al alta.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'emisor con isActive y deletedAt incoherentes' AS problema, "id" AS detalle
FROM "arca_issuers" WHERE ("isActive" = false) <> ("deletedAt" IS NOT NULL)

UNION ALL
SELECT 'fecha de baja de emisor imposible', "id"
FROM "arca_issuers" WHERE "deletedAt" > now() OR "deletedAt" < "createdAt"

UNION ALL
-- iss-a2: el DELETE posterior a su alta (no el anterior), con su autor. iss-a3: sin auditoría, su updatedAt y sin autor.
SELECT 'baja de emisor con fecha o autor inesperados', i."id"
FROM "arca_issuers" i
JOIN (VALUES
  ('iss-a2', TIMESTAMP '2026-06-20 10:00:00', 'user-a'),
  ('iss-a3', TIMESTAMP '2026-08-10 10:00:00', NULL)
) AS esperado(id, fecha, autor) ON esperado.id = i."id"
WHERE i."deletedAt" IS DISTINCT FROM esperado.fecha OR i."deletedById" IS DISTINCT FROM esperado.autor

UNION ALL
SELECT 'emisor vivo marcado', "id"
FROM "arca_issuers" WHERE "id" IN ('iss-a', 'iss-b') AND ("deletedAt" IS NOT NULL OR "deletedById" IS NOT NULL OR NOT "isActive")

UNION ALL
SELECT 'punto de venta o certificado marcado', t.tabla || ' ' || t."id"
FROM (
  SELECT 'arca_puntos_de_venta' AS tabla, "id", "deletedAt", "deletedById" FROM "arca_puntos_de_venta"
  UNION ALL SELECT 'arca_certificates', "id", "deletedAt", "deletedById" FROM "arca_certificates"
) t
WHERE t."deletedAt" IS NOT NULL OR t."deletedById" IS NOT NULL

UNION ALL
-- Ningún comprobante queda sin su emisor.
SELECT 'comprobante sin emisor', c."id"
FROM "comprobantes" c LEFT JOIN "arca_issuers" i ON i."id" = c."issuerId"
WHERE c."issuerId" IS NOT NULL AND i."id" IS NULL

UNION ALL
SELECT 'conteo inesperado', c.tabla || ': esperado ' || c.esperado || ', hay ' || c.hay
FROM (
  SELECT 'arca_issuers' AS tabla, 4 AS esperado, (SELECT count(*) FROM "arca_issuers") AS hay
  UNION ALL SELECT 'arca_puntos_de_venta', 1, (SELECT count(*) FROM "arca_puntos_de_venta")
  UNION ALL SELECT 'arca_certificates', 2, (SELECT count(*) FROM "arca_certificates")
) c
WHERE c.esperado <> c.hay;
