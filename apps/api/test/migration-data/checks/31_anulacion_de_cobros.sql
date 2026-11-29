-- migracion: 20261129062646_anulacion_de_cobros
-- Anulación de cobros: la migración solo agrega columnas vacías. Todo cobro y todo recibo que
-- ya existía sigue vigente (sin fecha de anulación, motivo ni autor) y ningún cobro queda con
-- una clave de idempotencia inventada.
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
SELECT 'el ensayo no tiene cobros que verificar', NULL
WHERE NOT EXISTS (SELECT 1 FROM "payments");
