-- migracion: 20261129155500_diferencias_de_alquiler_por_mes
-- Diferencias de alquiler mes por mes: las columnas nuevas nacen vacías y la tabla de diferencias
-- dadas por saldadas, sin filas. Ningún renglón ni cargo existente queda atribuido a otro mes. Lo que
-- rellena después la migración de lo cobrado antes del cambio lo comprueba la verificación 45.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'renglón con un mes de diferencia que no se calculó' AS problema, li."id" AS detalle
FROM "liquidacion_line_items" li
WHERE li."forPeriod" IS NOT NULL AND li."id" NOT LIKE 'li-dif-%' AND li."liquidacionId" <> 'liq-dif-borr'

UNION ALL
SELECT 'cargo con un mes de diferencia que no se calculó', pc."id"
FROM "pending_charges" pc
WHERE pc."forPeriod" IS NOT NULL AND pc."id" NOT LIKE 'pc-dif-%'

UNION ALL
SELECT 'diferencia dada por saldada sin que nadie la decida', s."id"
FROM "rent_difference_settlements" s
WHERE s."reason" NOT LIKE 'cobrada antes del cambio en la liquidación %'
  AND s."reason" NOT LIKE 'cobrada antes del cambio en el borrador %';
