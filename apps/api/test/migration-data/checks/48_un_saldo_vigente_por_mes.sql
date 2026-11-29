-- migracion: 20261129224100_un_saldo_vigente_por_mes
-- Un saldo vigente por mes: ningún saldo nace sin decidir, la marca de vigente coincide con
-- `revokedAt` (con su restricción) y el índice único (contrato, mes, vigente) existe. Los datos del mecanismo anterior de
-- la semilla siguen como estaban (sin mes y sin saldos).
-- Devuelve filas SOLO si algo salió mal.

SELECT 'saldo con la marca de vigente que no coincide' AS problema, s."id" AS detalle
FROM "rent_difference_settlements" s
WHERE (s."revokedAt" IS NULL) IS DISTINCT FROM (s."active" IS TRUE)

UNION ALL
SELECT 'falta el índice de un saldo vigente por mes', 'rent_difference_settlements_contractId_period_active_key'
WHERE NOT EXISTS (
  SELECT 1 FROM pg_indexes i
  WHERE i.tablename = 'rent_difference_settlements' AND i.indexname = 'rent_difference_settlements_contractId_period_active_key'
)

UNION ALL
SELECT 'falta la restricción que ata la marca de vigente a revokedAt', 'rent_difference_settlements_active_check'
WHERE NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conname = 'rent_difference_settlements_active_check')

UNION ALL
SELECT 'el mecanismo anterior ganó un mes o un saldo', x.id
FROM (
  SELECT li."id" FROM "liquidacion_line_items" li WHERE li."id" LIKE 'li-dif-%' AND li."forPeriod" IS NOT NULL
  UNION ALL SELECT pc."id" FROM "pending_charges" pc WHERE pc."id" LIKE 'pc-dif-%' AND pc."forPeriod" IS NOT NULL
  UNION ALL SELECT s."id" FROM "rent_difference_settlements" s
) x;
