-- migracion: 20261129150207_anulacion_de_cobros
-- Anulación de cobros: la migración solo agrega columnas vacías y el estado «en curso» de los
-- trabajos de facturación. Todo cobro, recibo y compensación que ya existía sigue vigente (sin
-- fecha de anulación, motivo ni autor), ningún cobro queda con una clave de idempotencia o una
-- huella inventadas, ninguna emisión queda en curso, ninguna liquidación queda cerrada sin cobro y ningún comprobante
-- existente queda marcado «requiere nota de crédito». Sin cobros en los datos, no hay nada que verificar y no devuelve filas.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'cobro existente anulado' AS problema, "id" AS detalle
FROM "payments" WHERE "voidedAt" IS NOT NULL OR "voidedById" IS NOT NULL OR "voidReason" IS NOT NULL
UNION ALL
SELECT 'cobro existente con clave de idempotencia', "id"
FROM "payments" WHERE "clientRequestId" IS NOT NULL OR "requestHash" IS NOT NULL
UNION ALL
SELECT 'recibo existente anulado', "id"
FROM "receipts" WHERE "voidedAt" IS NOT NULL
UNION ALL
SELECT 'cobro existente con renglón o punitorios de anulación', "id"
FROM "payments" WHERE "penaltyLineItemId" IS NOT NULL OR "settledPenaltyIds" IS NOT NULL
UNION ALL
SELECT 'compensación existente anulada', "id"
FROM "compensations" WHERE "voidedAt" IS NOT NULL
UNION ALL
SELECT 'emisión en curso inventada', "id"
FROM "emission_attempts" WHERE "requestHash" = 'marca-heredada'
  -- Los intentos `marca-<id>` los crea la migración que retira las marcas de emisión, después de esta
  -- (seed-marcas-de-emision.sql carga las marcas con el esquema de esta migración y los verifica la 43).
  AND "clientRequestId" NOT LIKE 'marca-%'
UNION ALL
SELECT 'liquidación existente cerrada sin cobro', "id"
FROM "liquidaciones" WHERE "closedWithoutPaymentAt" IS NOT NULL
UNION ALL
SELECT 'comprobante existente que requiere nota de crédito', "id"
FROM "comprobantes" WHERE "requiresCreditNote" OR "requiresCreditNoteReason" IS NOT NULL;
