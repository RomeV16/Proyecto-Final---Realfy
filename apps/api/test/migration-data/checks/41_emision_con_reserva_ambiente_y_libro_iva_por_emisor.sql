-- migracion: 20261129155100_emision_con_reserva_ambiente_y_libro_iva_por_emisor
-- Ambiente, fecha y datos del emisor de los comprobantes que ya existen, intentos de emisión vacíos y libros IVA
-- viejos sin emisor. Devuelve filas SOLO si algo salió mal.
--
-- Criterio del ambiente (la semilla lo ejercita): el CAE del simulador es simulado; si no, el ambiente del
-- certificado vigente de la inmobiliaria; sin certificado, simulado.
--   cmp-1   (inmobiliaria A, certificado de homologación, CAE común)  -> homologacion
--   cmp-b1  (inmobiliaria B, certificado de producción, CAE del simulador) -> simulado
--   cmp-b2  (inmobiliaria B, certificado de producción, CAE común)    -> produccion

SELECT 'ambiente mal asignado' AS problema, c."id" || ': ' || c."environment" AS detalle
FROM "comprobantes" c
WHERE (c."id" = 'cmp-1'  AND c."environment" <> 'homologacion')
   OR (c."id" = 'cmp-b1' AND c."environment" <> 'simulado')
   OR (c."id" = 'cmp-b2' AND c."environment" <> 'produccion')

UNION ALL
-- La fecha del comprobante es el día de emisión en hora de Argentina: cmp-b1 se emitió a la 01:30 UTC del 01/04,
-- que en Argentina es todavía el 31/03 (22:30).
SELECT 'fecha del comprobante', c."id" || ': ' || c."cbteFch"::text
FROM "comprobantes" c
WHERE c."id" = 'cmp-b1' AND c."cbteFch" <> DATE '2026-03-31'

UNION ALL
SELECT 'emisor sin copiar', c."id"
FROM "comprobantes" c
JOIN "arca_issuers" i ON i."id" = c."issuerId"
-- Sin los `nd-*`: seed-sin-cobro-notas-de-debito.sql los inserta después de esta migración, con el esquema nuevo y sin
-- copiar el emisor (los verifica la 50).
WHERE c."id" NOT LIKE 'nd-%'
  AND (c."issuerCuit" IS DISTINCT FROM i."cuit"
   OR c."issuerName" IS DISTINCT FROM i."businessName"
   OR c."issuerFiscalCondition" IS DISTINCT FROM i."fiscalCondition")

UNION ALL
SELECT 'comprobante con renglones inventados', c."id"
FROM "comprobantes" c
WHERE c."items" IS NOT NULL

UNION ALL
SELECT 'tabla nueva con filas', 'emission_attempts: ' || n.hay
FROM (SELECT count(*) AS hay FROM "emission_attempts" WHERE "requestHash" <> 'marca-heredada') n
WHERE n.hay <> 0

UNION ALL
SELECT 'certificado que se puede usar sin clave de datos propia', k."id"
FROM "arca_certificates" k
WHERE k."keyDekWrapped" IS NOT NULL;
