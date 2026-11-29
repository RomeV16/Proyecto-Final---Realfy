-- Diferencias de alquiler ya cobradas con el mecanismo anterior a la cuenta mes por mes, para que la
-- primera generación después del despliegue no las vuelva a cobrar. Idempotente: se puede correr
-- de nuevo sin cambiar nada.

-- 1. La corrección de un ajuste provisorio salía en un solo renglón (de origen ContractAdjustment,
-- sin mes) por todos los meses, y el definitivo quedaba sellado (trueUpBilledAt). Cada mes que cubrió
-- ese renglón, desde el mes del ajuste hasta el anterior al de la liquidación que lo trajo, queda
-- saldado, si esa liquidación no está anulada.
INSERT INTO "rent_difference_settlements" ("id", "tenantId", "contractId", "period", "reason", "settledById", "createdAt")
SELECT gen_random_uuid()::text, l."tenantId", l."contractId", m.period,
       'cobrada antes del cambio en la liquidación ' || l."id", NULL, now()
FROM "contract_adjustments" f
JOIN "liquidacion_line_items" li
  ON li."sourceType" = 'ContractAdjustment' AND li."sourceId" = f."id" AND li."forPeriod" IS NULL
JOIN "liquidaciones" l ON l."id" = li."liquidacionId" AND l."status" <> 'Anulada'
CROSS JOIN LATERAL generate_series(
  date_trunc('month', f."adjustmentDate"),
  l."period" - interval '1 month',
  interval '1 month'
) AS m(period)
WHERE f."trueUpOfId" IS NOT NULL AND f."trueUpBilledAt" IS NOT NULL
ON CONFLICT ("contractId", "period") DO NOTHING;

-- 2. Los cargos de un ajuste aplicado tarde no decían de qué mes eran, pero su descripción sí
-- («… no incluida en la liquidación de AAAA-MM»): se les completa el mes.
UPDATE "pending_charges" pc
SET "forPeriod" = (substring(pc."description" from 'no incluida en la liquidación de ([0-9]{4}-[0-9]{2})$') || '-01')::date::timestamp
WHERE pc."forPeriod" IS NULL
  AND pc."kind" = 'AjusteRetroactivo'
  AND pc."sourceType" = 'ContractAdjustment'
  AND pc."description" ~ 'no incluida en la liquidación de [0-9]{4}-[0-9]{2}$';

-- 3. Y el renglón con que cada uno entró en una liquidación lleva el mismo mes.
UPDATE "liquidacion_line_items" li
SET "forPeriod" = pc."forPeriod"
FROM "pending_charges" pc
WHERE li."sourceType" = 'PendingCharge'
  AND li."sourceId" = pc."id"
  AND li."forPeriod" IS NULL
  AND pc."forPeriod" IS NOT NULL
  AND pc."kind" = 'AjusteRetroactivo';

-- 4. Un cargo de ajuste tardío cuyo mes no se deduce de la descripción: se saldan los meses que pudo
-- cubrir, desde el mes de su ajuste hasta el anterior al de su alta (al menos el del ajuste).
INSERT INTO "rent_difference_settlements" ("id", "tenantId", "contractId", "period", "reason", "settledById", "createdAt")
SELECT gen_random_uuid()::text, pc."tenantId", pc."contractId", m.period,
       'cargo de ajuste tardío anterior al cambio sin mes identificable (' || pc."id" || ')', NULL, now()
FROM "pending_charges" pc
JOIN "contract_adjustments" a ON a."id" = pc."sourceId"
CROSS JOIN LATERAL generate_series(
  date_trunc('month', a."adjustmentDate"),
  greatest(date_trunc('month', a."adjustmentDate"), date_trunc('month', pc."createdAt") - interval '1 month'),
  interval '1 month'
) AS m(period)
WHERE pc."forPeriod" IS NULL
  AND pc."contractId" IS NOT NULL
  AND pc."kind" = 'AjusteRetroactivo'
  AND pc."sourceType" = 'ContractAdjustment'
ON CONFLICT ("contractId", "period") DO NOTHING;
