-- Retiro de las marcas de emisión por cobro: los intentos de emisión (`emission_attempts`) son la única fuente de verdad de
-- una emisión. Antes de quitar la tabla, cada marca que todavía podía contar pasa a un intento sin resolver sobre el
-- mismo cobro y deja una fila de auditoría con todo lo que sabía: ninguna marca se descarta en silencio.
--
-- Reglas de la conversión:
--  * Una marca ya resuelta (resultado Rechazado, NoEmitido o CobroAnulado, o con su comprobante guardado) no se migra.
--  * Una marca sin serie y número nunca pidió el CAE: no puede haber un comprobante en ARCA. No se migra, pero queda en la
--    auditoría del cobro como descartada, con su motivo.
--  * El resto pasa a un intento heredado (`requestHash = 'marca-heredada'`): con la autorización guardada queda «sin guardar»
--    y conserva su número; sin ella queda «en curso» SIN número (lo guarda en `payload.legacy`) para que no bloquee la serie,
--    solo su cobro. El conciliador consulta a ARCA por serie y número y lo registra o lo cierra.
--  * Si el número de la marca choca con otro intento o comprobante de la serie, el intento se crea igual, sin número
--    (queda en `payload.legacy`), con el motivo: nunca se pierde.
--  * El ambiente se decide como el de los comprobantes: CAE del simulador, o pedidos al simulador registrados, es
--    simulado; si no, según el certificado vigente de la inmobiliaria; sin certificado, simulado.

CREATE TEMP TABLE "_marcas_de_emision" AS
SELECT
  c."id" AS "claimId",
  c."tenantId",
  c."paymentId",
  c."issuerId",
  c."cbteTipo",
  c."puntoDeVenta",
  c."numero",
  c."cae",
  c."draft",
  c."startedAt",
  c."caeRequestedAt",
  c."authorizedAt",
  (c."issuerId" IS NOT NULL AND c."cbteTipo" IS NOT NULL AND c."puntoDeVenta" IS NOT NULL AND c."numero" IS NOT NULL
    AND EXISTS (SELECT 1 FROM "arca_issuers" i WHERE i."id" = c."issuerId")) AS "hasSeries",
  (CASE
    WHEN c."cae" = '12345678901234' THEN 'simulado'
    WHEN c."issuerId" IS NOT NULL AND EXISTS (
      SELECT 1 FROM "arca_request_logs" l
      WHERE l."issuerId" = c."issuerId" AND l."operation" = 'emit' AND l."success" AND l."responsePayload"::text LIKE '%12345678901234%'
    ) THEN 'simulado'
    WHEN EXISTS (SELECT 1 FROM "arca_certificates" k WHERE k."tenantId" = c."tenantId" AND k."isProduction") THEN 'produccion'
    WHEN EXISTS (SELECT 1 FROM "arca_certificates" k WHERE k."tenantId" = c."tenantId") THEN 'homologacion'
    ELSE 'simulado'
  END) AS "environment"
FROM "payment_invoicing_claims" c
WHERE COALESCE(c."outcome", '') NOT IN ('Rechazado', 'NoEmitido', 'CobroAnulado')
  AND NOT EXISTS (
    SELECT 1 FROM "comprobantes" k
    WHERE k."paymentId" = c."paymentId" AND c."numero" IS NOT NULL AND k."numero" = c."numero" AND k."cbteTipo" = c."cbteTipo"
  );

-- Con el número que ya usa otro intento o comprobante de la serie (o que repite otra marca de esta misma conversión) el
-- intento no puede tomarlo: se crea sin número y queda anotado.
ALTER TABLE "_marcas_de_emision" ADD COLUMN "collides" BOOLEAN NOT NULL DEFAULT false;
UPDATE "_marcas_de_emision" m
SET "collides" = true
WHERE m."hasSeries" AND (
  EXISTS (
    SELECT 1 FROM "emission_attempts" a
    WHERE a."tenantId" = m."tenantId" AND a."issuerId" = m."issuerId" AND a."puntoDeVenta" = m."puntoDeVenta"
      AND a."cbteTipo" = m."cbteTipo" AND a."environment" = m."environment"::"ArcaEnvironment" AND a."numero" = m."numero"
  )
  OR EXISTS (
    SELECT 1 FROM "comprobantes" k
    WHERE k."tenantId" = m."tenantId" AND k."issuerId" = m."issuerId" AND k."puntoDeVenta" = m."puntoDeVenta"
      AND k."cbteTipo" = m."cbteTipo" AND k."environment" = m."environment"::"ArcaEnvironment" AND k."numero" = m."numero"
  )
  OR EXISTS (
    SELECT 1 FROM "_marcas_de_emision" o
    WHERE o."claimId" <> m."claimId" AND o."hasSeries" AND o."tenantId" = m."tenantId" AND o."issuerId" = m."issuerId"
      AND o."puntoDeVenta" = m."puntoDeVenta" AND o."cbteTipo" = m."cbteTipo" AND o."environment" = m."environment"
      AND o."numero" = m."numero" AND (o."startedAt", o."claimId") < (m."startedAt", m."claimId")
  )
);

INSERT INTO "emission_attempts" (
  "id", "tenantId", "issuerId", "clientRequestId", "puntoDeVenta", "cbteTipo", "environment", "numero", "requestHash",
  "status", "payload", "impTotal", "cae", "lastError", "sentAt", "inFlightUntil", "paymentId", "reservedAt", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid()::text, m."tenantId", m."issuerId", 'marca-' || m."claimId", m."puntoDeVenta", m."cbteTipo",
  m."environment"::"ArcaEnvironment",
  -- «Sin guardar» conserva su número (el CAE existe a ese número); «en curso» y los que chocan, no.
  CASE WHEN m."authorizedAt" IS NOT NULL AND m."cae" IS NOT NULL AND NOT m."collides" THEN m."numero" ELSE NULL END,
  'marca-heredada',
  (CASE WHEN m."authorizedAt" IS NOT NULL AND m."cae" IS NOT NULL THEN 'SinGuardar' ELSE 'EnCurso' END)::"EmissionAttemptStatus",
  jsonb_build_object(
    'legacyClaim', m."claimId",
    'draft', m."draft",
    'legacy', jsonb_build_object('numero', m."numero", 'puntoDeVenta', m."puntoDeVenta", 'cbteTipo', m."cbteTipo", 'collides', m."collides")
  ),
  COALESCE(NULLIF(m."draft" ->> 'impTotal', '')::numeric, 0),
  m."cae",
  CASE WHEN m."collides"
    THEN 'marca de emisión heredada cuyo número choca con otro de la serie: verificá en ARCA y resolvé el intento desde la configuración fiscal'
    ELSE 'marca de emisión heredada: el sistema consulta a ARCA por su serie y número; si no puede, verificá en ARCA y resolvé el intento desde la configuración fiscal'
  END,
  COALESCE(m."caeRequestedAt", m."startedAt"), m."startedAt", m."paymentId", COALESCE(m."caeRequestedAt", m."startedAt"), m."startedAt", CURRENT_TIMESTAMP
FROM "_marcas_de_emision" m
WHERE m."hasSeries";

-- Todo lo que sabía cada marca sin resolver queda en la auditoría del cobro: migrada, con choque de número o descartada.
INSERT INTO "audit_logs" ("id", "tenantId", "action", "entity", "entityId", "changes", "createdAt")
SELECT gen_random_uuid()::text, m."tenantId", 'UPDATE', 'Payment', m."paymentId",
  jsonb_build_object(
    'operation', CASE WHEN m."hasSeries" THEN 'payment.invoicing-claim.migrated' ELSE 'payment.invoicing-claim.discarded' END,
    'reason', CASE
      WHEN NOT m."hasSeries" THEN 'la marca no tenía serie ni número: nunca pidió el CAE y no puede haber un comprobante en ARCA'
      WHEN m."collides" THEN 'el número de la marca choca con otro de la serie: el intento quedó sin número (payload.legacy lo conserva)'
      ELSE NULL
    END,
    'environment', m."environment",
    'claim', jsonb_build_object(
      'id', m."claimId", 'startedAt', m."startedAt", 'caeRequestedAt', m."caeRequestedAt", 'authorizedAt', m."authorizedAt",
      'cae', m."cae", 'cbteTipo', m."cbteTipo", 'puntoDeVenta', m."puntoDeVenta", 'numero', m."numero", 'issuerId', m."issuerId", 'draft', m."draft"
    )
  ),
  CURRENT_TIMESTAMP
FROM "_marcas_de_emision" m;

DROP TABLE "_marcas_de_emision";

-- DropTable
DROP TABLE "payment_invoicing_claims";
