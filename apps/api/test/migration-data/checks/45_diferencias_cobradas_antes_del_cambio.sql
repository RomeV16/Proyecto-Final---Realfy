-- migracion: 20261129165910_diferencias_cobradas_antes_del_cambio
-- Lo cobrado con el mecanismo anterior queda reconocido: los meses que cubrió la corrección de
-- con-3 (agosto a octubre, cobrados en liq-dif-nov) quedan saldados con su motivo, los de con-4 no
-- (su liquidación está anulada), los cargos de ajuste tardío con el mes en la descripción lo llevan
-- (también el renglón del imputado), el que no lo dice salda los meses que pudo cubrir y nada más
-- cambia. Las columnas de la base al aprobar nacen vacías.
-- Devuelve filas SOLO si algo salió mal.

WITH esperado(period, reason) AS (
  VALUES
    ('2026-08-01'::timestamp, 'cobrada antes del cambio en la liquidación liq-dif-nov'),
    ('2026-09-01'::timestamp, 'cobrada antes del cambio en la liquidación liq-dif-nov'),
    ('2026-10-01'::timestamp, 'cobrada antes del cambio en la liquidación liq-dif-nov'),
    ('2026-11-01'::timestamp, 'cargo de ajuste tardío anterior al cambio sin mes identificable (pc-dif-3)')
), hay AS (
  SELECT s."period", s."reason" FROM "rent_difference_settlements" s WHERE s."contractId" = 'con-3'
)
SELECT 'mes saldado de más o con otro motivo' AS problema, to_char(h."period", 'YYYY-MM') || ': ' || h."reason" AS detalle
FROM hay h WHERE (h."period", h."reason") NOT IN (SELECT period, reason FROM esperado)
UNION ALL
SELECT 'mes cobrado antes del cambio sin saldar', to_char(e.period, 'YYYY-MM')
FROM esperado e WHERE (e.period, e.reason) NOT IN (SELECT "period", "reason" FROM hay)

UNION ALL
SELECT 'mes saldado de una corrección que estaba en una liquidación anulada', s."id"
FROM "rent_difference_settlements" s WHERE s."contractId" <> 'con-3'

UNION ALL
SELECT 'cargo o renglón con otro mes', x.id || ': ' || coalesce(to_char(x.fp, 'YYYY-MM'), 'sin mes')
FROM (
  SELECT pc."id", pc."forPeriod" AS fp,
         CASE pc."id" WHEN 'pc-dif-1' THEN '2026-09-01'::timestamp WHEN 'pc-dif-2' THEN '2026-10-01'::timestamp END AS want
  FROM "pending_charges" pc
  UNION ALL
  SELECT li."id", li."forPeriod",
         CASE li."id" WHEN 'li-dif-2' THEN '2026-10-01'::timestamp END
  FROM "liquidacion_line_items" li
) x
WHERE x.fp IS DISTINCT FROM x.want

UNION ALL
SELECT 'liquidación con una base al aprobar que nadie calculó', l."id"
FROM "liquidaciones" l
WHERE l."approvedRentNet" IS NOT NULL OR l."approvedAt" IS NOT NULL OR l."rentConfirmationCollectsDifference";
