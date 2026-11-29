-- migracion: 20261129062646_anulacion_de_cobros
-- Anulación de cobros: la migración solo agrega columnas vacías y el estado «en curso» de los
-- trabajos de facturación. Todo cobro, recibo y compensación que ya existía sigue vigente (sin
-- fecha de anulación, motivo ni autor) y ningún cobro queda con una clave de idempotencia
-- inventada. Sin cobros en los datos, no hay nada que verificar y no devuelve filas.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'cobro existente anulado' AS problema, "id" AS detalle
FROM "payments" WHERE "voidedAt" IS NOT NULL OR "voidedById" IS NOT NULL OR "voidReason" IS NOT NULL
UNION ALL
SELECT 'cobro existente con clave de idempotencia', "id"
FROM "payments" WHERE "clientRequestId" IS NOT NULL
UNION ALL
SELECT 'recibo existente anulado', "id"
FROM "receipts" WHERE "voidedAt" IS NOT NULL
UNION ALL
SELECT 'cobro existente con renglón o punitorios de anulación', "id"
FROM "payments" WHERE "penaltyLineItemId" IS NOT NULL OR "settledPenaltyIds" IS NOT NULL OR "invoicingStartedAt" IS NOT NULL
UNION ALL
SELECT 'compensación existente anulada', "id"
FROM "compensations" WHERE "voidedAt" IS NOT NULL;
