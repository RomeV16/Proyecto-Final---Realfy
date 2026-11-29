-- migracion: 20261129223800_diferencias_de_alquiler_por_mes
-- Diferencias de alquiler mes por mes: las columnas nuevas nacen vacías y la tabla de diferencias
-- dadas por saldadas, sin filas. Ningún renglón ni cargo existente queda atribuido a un mes, tampoco
-- los del mecanismo anterior (la semilla los trae): los meses aprobados antes del cambio quedan fuera
-- de la cuenta automática y se revisan a mano.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'renglón con un mes de diferencia que no se calculó' AS problema, li."id" AS detalle
FROM "liquidacion_line_items" li
WHERE li."forPeriod" IS NOT NULL

UNION ALL
SELECT 'cargo con un mes de diferencia que no se calculó', pc."id"
FROM "pending_charges" pc
WHERE pc."forPeriod" IS NOT NULL

UNION ALL
SELECT 'diferencia dada por saldada sin que nadie la decida', s."id"
FROM "rent_difference_settlements" s;
