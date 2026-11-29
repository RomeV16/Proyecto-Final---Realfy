-- Diferencias de alquiler ya cobradas con el mecanismo anterior a la cuenta mes por mes, para que la
-- primera generación después del despliegue no las vuelva a cobrar. Idempotente: se puede correr
-- de nuevo sin cambiar nada.

-- 1. La corrección de un ajuste provisorio salía en un solo renglón (de origen ContractAdjustment,
-- sin mes) por todos los meses, y el definitivo quedaba sellado (trueUpBilledAt). Si la liquidación
-- que lo trajo está emitida y vigente, cada mes que cubrió queda saldado: desde el mes del ajuste
-- hasta el anterior al de esa liquidación, sin pasar del ajuste siguiente.
INSERT INTO "rent_difference_settlements" ("id", "tenantId", "contractId", "period", "reason", "settledById", "createdAt")
SELECT gen_random_uuid()::text, l."tenantId", l."contractId", m.period,
       'cobrada antes del cambio en la liquidación ' || l."id", NULL, now()
FROM "contract_adjustments" f
JOIN "liquidacion_line_items" li
  ON li."sourceType" = 'ContractAdjustment' AND li."sourceId" = f."id" AND li."forPeriod" IS NULL
JOIN "liquidaciones" l ON l."id" = li."liquidacionId" AND l."status" NOT IN ('Borrador', 'Revision', 'Anulada')
CROSS JOIN LATERAL (
  SELECT min(date_trunc('month', a."adjustmentDate")) AS at
  FROM "contract_adjustments" a
  WHERE a."contractId" = f."contractId" AND a."appliedAt" IS NOT NULL AND a."trueUpOfId" IS NULL
    AND a."id" <> f."trueUpOfId" AND date_trunc('month', a."adjustmentDate") > date_trunc('month', f."adjustmentDate")
) nxt
CROSS JOIN LATERAL generate_series(
  date_trunc('month', f."adjustmentDate"),
  least(l."period" - interval '1 month', coalesce(nxt.at - interval '1 month', l."period" - interval '1 month')),
  interval '1 month'
) AS m(period)
WHERE f."trueUpOfId" IS NOT NULL AND f."trueUpBilledAt" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "rent_difference_settlements" s WHERE s."contractId" = l."contractId" AND s."period" = m.period);

-- 2. Si la liquidación que lo trae es un borrador (o está en revisión), no se salda: el renglón se
-- parte en uno por mes, con su mes, por la diferencia mensual del definitivo contra el provisorio.
-- Así, borrar, anular o volver a generar ese borrador deja los meses pendientes por el camino normal.
-- Solo si el importe es exactamente esa diferencia por la cantidad de meses (no se editó a mano).
DROP TABLE IF EXISTS "_correcciones_en_borrador";
CREATE TEMP TABLE "_correcciones_en_borrador" AS
SELECT li."id" AS line_id, li."tenantId", li."liquidacionId", li."type", li."amount", li."commissionable",
       li."beneficiary", li."currency", li."sortOrder", f."id" AS final_id, l."id" AS liq_id, l."contractId",
       abs(f."newAmount" - p."newAmount") AS monthly,
       (f."newAmount" - p."newAmount") AS signed_delta,
       date_trunc('month', f."adjustmentDate") AS desde,
       least(l."period" - interval '1 month', coalesce(nxt.at - interval '1 month', l."period" - interval '1 month')) AS hasta
FROM "contract_adjustments" f
JOIN "contract_adjustments" p ON p."id" = f."trueUpOfId"
JOIN "liquidacion_line_items" li
  ON li."sourceType" = 'ContractAdjustment' AND li."sourceId" = f."id" AND li."forPeriod" IS NULL
JOIN "liquidaciones" l ON l."id" = li."liquidacionId" AND l."status" IN ('Borrador', 'Revision')
CROSS JOIN LATERAL (
  SELECT min(date_trunc('month', a."adjustmentDate")) AS at
  FROM "contract_adjustments" a
  WHERE a."contractId" = f."contractId" AND a."appliedAt" IS NOT NULL AND a."trueUpOfId" IS NULL
    AND a."id" <> f."trueUpOfId" AND date_trunc('month', a."adjustmentDate") > date_trunc('month', f."adjustmentDate")
) nxt
WHERE f."trueUpOfId" IS NOT NULL AND f."trueUpBilledAt" IS NOT NULL;

ALTER TABLE "_correcciones_en_borrador" ADD COLUMN meses int;
UPDATE "_correcciones_en_borrador" SET meses = greatest(0, (extract(year FROM age(hasta, desde)) * 12 + extract(month FROM age(hasta, desde)))::int + 1);
ALTER TABLE "_correcciones_en_borrador" ADD COLUMN repartible boolean;
UPDATE "_correcciones_en_borrador"
SET repartible = meses > 0 AND monthly > 0 AND "amount" = monthly * meses
  AND (("type" = 'AjusteRetroactivo' AND signed_delta > 0) OR ("type" = 'Descuento' AND signed_delta < 0));

INSERT INTO "liquidacion_line_items" ("id", "tenantId", "liquidacionId", "type", "description", "amount", "currency", "sortOrder",
                                      "commissionable", "beneficiary", "sourceType", "sourceId", "forPeriod", "createdAt")
SELECT gen_random_uuid()::text, c."tenantId", c."liquidacionId", c."type",
       'Corrección del ajuste provisorio de ' || to_char(m.period, 'MM/YYYY') || CASE WHEN c."type" = 'Descuento' THEN ', a favor del inquilino' ELSE '' END,
       c.monthly, c."currency", c."sortOrder", c."commissionable", c."beneficiary", 'ContractAdjustment', c.final_id, m.period, now()
FROM "_correcciones_en_borrador" c
CROSS JOIN LATERAL generate_series(c.desde, c.hasta, interval '1 month') AS m(period)
WHERE c.repartible;

DELETE FROM "liquidacion_line_items" li
USING "_correcciones_en_borrador" c
WHERE li."id" = c.line_id AND c.repartible;

-- El que no se puede repartir (importe editado) se deja y sus meses se saldan con un motivo que la
-- prueba del mantenimiento lista para revisar a mano.
INSERT INTO "rent_difference_settlements" ("id", "tenantId", "contractId", "period", "reason", "settledById", "createdAt")
SELECT gen_random_uuid()::text, c."tenantId", c."contractId", m.period,
       'cobrada antes del cambio en el borrador ' || c.liq_id || ': importe editado, revisar', NULL, now()
FROM "_correcciones_en_borrador" c
CROSS JOIN LATERAL generate_series(c.desde, c.hasta, interval '1 month') AS m(period)
WHERE NOT c.repartible
  AND NOT EXISTS (SELECT 1 FROM "rent_difference_settlements" s WHERE s."contractId" = c."contractId" AND s."period" = m.period);

DROP TABLE "_correcciones_en_borrador";

-- 3. Los cargos de un ajuste aplicado tarde no decían de qué mes eran, pero su descripción sí
-- («… no incluida en la liquidación de AAAA-MM»): se les completa el mes. Se mira la descripción con
-- que se dio de alta (la del registro de auditoría, si está) y, si no, la actual. Un mes inválido o
-- una descripción que no lo dice no se adivina: el cargo queda como está y la prueba del
-- mantenimiento lo lista para revisar a mano.
UPDATE "pending_charges" pc
SET "forPeriod" = (substring(d.texto from 'no incluida en la liquidación de ([0-9]{4}-(0[1-9]|1[0-2]))$') || '-01')::date::timestamp
FROM (
  SELECT x."id",
         coalesce(
           (SELECT al."changes" -> 'after' ->> 'description'
            FROM "audit_logs" al
            WHERE al."entity" = 'PendingCharge' AND al."entityId" = x."id" AND al."action" = 'CREATE'
            ORDER BY al."createdAt" ASC
            LIMIT 1),
           x."description"
         ) AS texto
  FROM "pending_charges" x
) d
WHERE d."id" = pc."id"
  AND pc."forPeriod" IS NULL
  AND pc."kind" = 'AjusteRetroactivo'
  AND pc."sourceType" = 'ContractAdjustment'
  AND d.texto ~ 'no incluida en la liquidación de [0-9]{4}-(0[1-9]|1[0-2])$';

-- 4. Y el renglón con que cada uno entró en una liquidación lleva el mismo mes.
UPDATE "liquidacion_line_items" li
SET "forPeriod" = pc."forPeriod"
FROM "pending_charges" pc
WHERE li."sourceType" = 'PendingCharge'
  AND li."sourceId" = pc."id"
  AND li."forPeriod" IS NULL
  AND pc."forPeriod" IS NOT NULL
  AND pc."kind" = 'AjusteRetroactivo';
