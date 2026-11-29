-- Retiro de las marcas de emisión por cobro: los intentos de emisión (`emission_attempts`) son la única fuente de verdad de
-- una emisión. Antes de quitar la tabla, cada marca que todavía podía contar pasa a un intento sin resolver sobre el
-- mismo cobro (la anulación del cobro sigue frenada hasta que alguien lo resuelva) y deja una fila de auditoría con todo
-- lo que sabía, así no se pierde nada.

-- Las marcas sin resolver que ya habían pedido el CAE (tienen serie y número) pasan a intentos sin resolver.
-- El ambiente sale del certificado vigente de la inmobiliaria, con el mismo criterio que la migración del ambiente.
INSERT INTO "emission_attempts" (
  "id", "tenantId", "issuerId", "clientRequestId", "puntoDeVenta", "cbteTipo", "environment", "numero", "requestHash",
  "status", "payload", "impTotal", "cae", "lastError", "sentAt", "inFlightUntil", "paymentId", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid()::text, c."tenantId", c."issuerId", 'marca-' || c."id", c."puntoDeVenta", c."cbteTipo",
  (CASE
    WHEN c."cae" = '12345678901234' THEN 'simulado'
    WHEN EXISTS (SELECT 1 FROM "arca_certificates" k WHERE k."tenantId" = c."tenantId" AND k."isProduction") THEN 'produccion'
    WHEN EXISTS (SELECT 1 FROM "arca_certificates" k WHERE k."tenantId" = c."tenantId") THEN 'homologacion'
    ELSE 'simulado'
  END)::"ArcaEnvironment",
  c."numero", 'marca-heredada',
  (CASE WHEN c."authorizedAt" IS NOT NULL AND c."cae" IS NOT NULL THEN 'SinGuardar' ELSE 'EnCurso' END)::"EmissionAttemptStatus",
  jsonb_build_object('legacyClaim', c."id", 'draft', c."draft"),
  COALESCE(NULLIF(c."draft" ->> 'impTotal', '')::numeric, 0),
  c."cae",
  'marca de emisión heredada: verificá en ARCA si el comprobante existe y resolvé el intento desde la configuración fiscal',
  COALESCE(c."caeRequestedAt", c."startedAt"), c."startedAt", c."paymentId", c."startedAt", CURRENT_TIMESTAMP
FROM "payment_invoicing_claims" c
WHERE c."issuerId" IS NOT NULL AND c."cbteTipo" IS NOT NULL AND c."puntoDeVenta" IS NOT NULL AND c."numero" IS NOT NULL
  AND COALESCE(c."outcome", '') NOT IN ('Rechazado', 'NoEmitido', 'CobroAnulado')
  AND EXISTS (SELECT 1 FROM "arca_issuers" i WHERE i."id" = c."issuerId")
  AND NOT EXISTS (
    SELECT 1 FROM "comprobantes" k
    WHERE k."paymentId" = c."paymentId" AND k."numero" = c."numero" AND k."cbteTipo" = c."cbteTipo" AND k."puntoDeVenta" = c."puntoDeVenta"
  )
ON CONFLICT DO NOTHING;

-- Todo lo que sabía cada marca sin resolver queda en la auditoría del cobro.
INSERT INTO "audit_logs" ("id", "tenantId", "action", "entity", "entityId", "changes", "createdAt")
SELECT gen_random_uuid()::text, c."tenantId", 'UPDATE', 'Payment', c."paymentId",
  jsonb_build_object('operation', 'payment.invoicing-claim.migrated', 'claim', to_jsonb(c)), CURRENT_TIMESTAMP
FROM "payment_invoicing_claims" c
WHERE COALESCE(c."outcome", '') NOT IN ('Rechazado', 'NoEmitido', 'CobroAnulado')
  AND NOT EXISTS (
    SELECT 1 FROM "comprobantes" k
    WHERE k."paymentId" = c."paymentId" AND c."numero" IS NOT NULL AND k."numero" = c."numero" AND k."cbteTipo" = c."cbteTipo"
  );

-- DropTable
DROP TABLE "payment_invoicing_claims";
