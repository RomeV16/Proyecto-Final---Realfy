-- migracion: 20261129155300_retiro_de_las_marcas_de_emision_de_cobros
-- Las marcas de emisión por cobro se retiran sin perder ninguna: la semilla trae una marca de cada resultado y cada
-- conversión se comprueba (estado, número, ambiente, cobro y auditoría). Devuelve filas SOLO si algo salió mal.

SELECT 'la tabla de marcas sigue existiendo' AS problema, table_name::text AS detalle
FROM information_schema.tables
WHERE table_schema = current_schema() AND table_name = 'payment_invoicing_claims'
UNION ALL
-- Autorizada y sin guardar: «sin guardar», con su número, su CAE, el ambiente del certificado y su cobro.
SELECT 'marca autorizada mal convertida', 'marca-m-autorizada'
WHERE NOT EXISTS (
  SELECT 1 FROM "emission_attempts" a
  WHERE a."clientRequestId" = 'marca-m-autorizada' AND a."requestHash" = 'marca-heredada' AND a."status" = 'SinGuardar'
    AND a."numero" = 5 AND a."cae" = 'CAE-H-1' AND a."environment" = 'homologacion' AND a."paymentId" = 'pay-1'
    AND a."impTotal" = 100000.00 AND a."reservedAt" IS NOT NULL
)
UNION ALL
-- Con el CAE pedido y sin respuesta: «en curso» SIN número (no frena la serie), con su serie y número en payload.legacy.
SELECT 'marca pedida mal convertida', 'marca-m-pedida'
WHERE NOT EXISTS (
  SELECT 1 FROM "emission_attempts" a
  WHERE a."clientRequestId" = 'marca-m-pedida' AND a."status" = 'EnCurso' AND a."numero" IS NULL AND a."paymentId" = 'pay-1'
    AND a."payload" -> 'legacy' ->> 'numero' = '6' AND a."payload" -> 'legacy' ->> 'cbteTipo' = '11' AND a."sentAt" IS NOT NULL
    AND a."environment" = 'homologacion'
)
UNION ALL
-- Con el CAE del simulador: simulado.
SELECT 'marca del simulador con el ambiente equivocado', 'marca-m-simulador'
WHERE NOT EXISTS (
  SELECT 1 FROM "emission_attempts" a
  WHERE a."clientRequestId" = 'marca-m-simulador' AND a."status" = 'SinGuardar' AND a."numero" = 7 AND a."environment" = 'simulado'
)
UNION ALL
-- Con el número de otra: se crea igual, sin número, y lo dice.
SELECT 'marca con número repetido descartada o mal convertida', 'marca-m-choque'
WHERE NOT EXISTS (
  SELECT 1 FROM "emission_attempts" a
  WHERE a."clientRequestId" = 'marca-m-choque' AND a."status" = 'SinGuardar' AND a."numero" IS NULL AND a."cae" = 'CAE-H-2'
    AND a."payload" -> 'legacy' ->> 'collides' = 'true' AND a."payload" -> 'legacy' ->> 'numero' = '5'
)
UNION ALL
-- Lo resuelto y lo que nunca pidió el CAE no se migra.
SELECT 'marca resuelta o sin serie migrada', a."clientRequestId"
FROM "emission_attempts" a
WHERE a."clientRequestId" IN ('marca-m-sin-pedir', 'marca-m-rechazada', 'marca-m-no-emitida', 'marca-m-anulada')
UNION ALL
-- Ninguna marca sin resolver se descarta en silencio: cada una tiene su fila de auditoría (migrada o descartada).
SELECT 'marca sin constancia en la auditoría', c.id
FROM (VALUES ('m-autorizada'), ('m-pedida'), ('m-simulador'), ('m-choque'), ('m-sin-pedir')) AS c(id)
WHERE NOT EXISTS (
  SELECT 1 FROM "audit_logs" l
  WHERE l."entity" = 'Payment' AND l."changes" -> 'claim' ->> 'id' = c.id
    AND l."changes" ->> 'operation' = CASE WHEN c.id = 'm-sin-pedir' THEN 'payment.invoicing-claim.discarded' ELSE 'payment.invoicing-claim.migrated' END
)
UNION ALL
SELECT 'marca resuelta con auditoría de migración', l."changes" -> 'claim' ->> 'id'
FROM "audit_logs" l
WHERE l."changes" ->> 'operation' LIKE 'payment.invoicing-claim.%' AND l."changes" -> 'claim' ->> 'id' IN ('m-rechazada', 'm-no-emitida', 'm-anulada')
UNION ALL
SELECT 'intento heredado sin cobro', a."id"
FROM "emission_attempts" a
WHERE a."requestHash" = 'marca-heredada' AND a."paymentId" IS NULL
UNION ALL
-- Ninguna marca con choque quedó sin tratar: el intento existe y la auditoría lo dice.
SELECT 'choque de número sin anotar en la auditoría', l."entityId"
FROM "audit_logs" l
WHERE l."changes" ->> 'operation' = 'payment.invoicing-claim.migrated' AND l."changes" -> 'claim' ->> 'id' = 'm-choque'
  AND l."changes" ->> 'reason' IS NULL;
