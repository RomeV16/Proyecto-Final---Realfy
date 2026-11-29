-- migracion: 20261129165910_diferencias_cobradas_antes_del_cambio
-- Lo cobrado con el mecanismo anterior queda reconocido: los meses que cubrió la corrección de
-- con-3 en una liquidación enviada quedan saldados hasta el ajuste siguiente (agosto y septiembre;
-- octubre ya tiene otro ajuste), los de con-4 no (su liquidación está anulada), la de con-1 (en un
-- borrador) se reparte en un renglón por mes con su mes y la de con-2 (en revisión, con el importe
-- editado) se deja y sus meses se saldan para revisar. Los cargos de ajuste tardío con el mes en la
-- descripción (o en la de su alta) lo llevan, también el renglón del imputado; el que no lo dice y el
-- de un mes inválido quedan sin mes y sin saldar. Las columnas de la base al aprobar nacen vacías.
-- Devuelve filas SOLO si algo salió mal.

WITH esperado(contract, period, reason) AS (
  VALUES
    ('con-3', '2026-08-01'::timestamp, 'cobrada antes del cambio en la liquidación liq-dif-nov'),
    ('con-3', '2026-09-01'::timestamp, 'cobrada antes del cambio en la liquidación liq-dif-nov'),
    ('con-2', '2026-12-01'::timestamp, 'cobrada antes del cambio en el borrador liq-dif-borr2: importe editado, revisar'),
    ('con-2', '2027-01-01'::timestamp, 'cobrada antes del cambio en el borrador liq-dif-borr2: importe editado, revisar'),
    ('con-2', '2027-02-01'::timestamp, 'cobrada antes del cambio en el borrador liq-dif-borr2: importe editado, revisar')
), hay AS (
  SELECT s."contractId" AS contract, s."period", s."reason" FROM "rent_difference_settlements" s
)
SELECT 'mes saldado de más o con otro motivo' AS problema, h.contract || ' ' || to_char(h."period", 'YYYY-MM') || ': ' || h."reason" AS detalle
FROM hay h WHERE (h.contract, h."period", h."reason") NOT IN (SELECT contract, period, reason FROM esperado)
UNION ALL
SELECT 'mes cobrado antes del cambio sin saldar', e.contract || ' ' || to_char(e.period, 'YYYY-MM')
FROM esperado e WHERE (e.contract, e.period, e.reason) NOT IN (SELECT contract, "period", "reason" FROM hay)

UNION ALL
SELECT 'el borrador no tiene su corrección repartida por mes', coalesce(string_agg(to_char(li."forPeriod", 'YYYY-MM') || '=' || li."amount", ', '), 'nada')
FROM "liquidacion_line_items" li
WHERE li."liquidacionId" = 'liq-dif-borr'
HAVING coalesce(string_agg(to_char(li."forPeriod", 'YYYY-MM') || '=' || li."amount" || ':' || li."sourceId" || ':' || li."type", ',' ORDER BY li."forPeriod"), '')
       <> '2026-06=1000.00:adj-dif-final-1:AjusteRetroactivo,2026-07=1000.00:adj-dif-final-1:AjusteRetroactivo,2026-08=1000.00:adj-dif-final-1:AjusteRetroactivo'

UNION ALL
SELECT 'el renglón editado del borrador en revisión cambió', li."id"
FROM "liquidacion_line_items" li
WHERE li."liquidacionId" = 'liq-dif-borr2' AND (li."id" <> 'li-dif-5' OR li."forPeriod" IS NOT NULL OR li."amount" <> 5000.00)

UNION ALL
SELECT 'cargo o renglón con otro mes', x.id || ': ' || coalesce(to_char(x.fp, 'YYYY-MM'), 'sin mes')
FROM (
  SELECT pc."id", pc."forPeriod" AS fp,
         CASE pc."id" WHEN 'pc-dif-1' THEN '2026-09-01'::timestamp WHEN 'pc-dif-2' THEN '2026-10-01'::timestamp WHEN 'pc-dif-4' THEN '2026-09-01'::timestamp END AS want
  FROM "pending_charges" pc
  UNION ALL
  SELECT li."id", li."forPeriod",
         CASE li."id" WHEN 'li-dif-2' THEN '2026-10-01'::timestamp END
  FROM "liquidacion_line_items" li
  WHERE li."liquidacionId" <> 'liq-dif-borr'
) x
WHERE x.fp IS DISTINCT FROM x.want

UNION ALL
SELECT 'liquidación con una base al aprobar que nadie calculó', l."id"
FROM "liquidaciones" l
WHERE l."approvedRentNet" IS NOT NULL OR l."approvedAt" IS NOT NULL OR l."rentConfirmationCollectsDifference"

UNION ALL
SELECT 'saldo deshecho o atado a un cargo que nadie decidió', s."id"
FROM "rent_difference_settlements" s
WHERE s."revokedAt" IS NOT NULL OR s."pendingChargeId" IS NOT NULL;
