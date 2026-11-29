-- migracion: 20261129155400_alquiler_conforme_al_contrato
-- El alquiler del borrador frente al contrato: las columnas nuevas nacen vacías. Un borrador que
-- ya existe no trae una huella, una confirmación ni una naturaleza que nadie calculó (se compara
-- como cualquier otro y sus renglones se reconocen por cómo los dejaba el generador), y sus
-- renglones no cambian.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'liquidación con huella o confirmación que no se calculó' AS problema, l."id" AS detalle
FROM "liquidaciones" l
WHERE l."expectedRentHash" IS NOT NULL
   OR l."rentConfirmationHash" IS NOT NULL
   OR l."rentConfirmationReason" IS NOT NULL
   OR l."rentConfirmedById" IS NOT NULL
   OR l."rentConfirmedAt" IS NOT NULL
   OR l."approvedLinesHash" IS NOT NULL

UNION ALL
SELECT 'renglón con una naturaleza que no se calculó', li."id"
FROM "liquidacion_line_items" li
WHERE li."rentOrigin" IS NOT NULL

UNION ALL
SELECT 'cambió un renglón de la semilla', li."id"
FROM "liquidacion_line_items" li
-- Los renglones de la semilla (la corrección del borrador de con-1 se reparte por mes en la verificación 45).
WHERE li."id" LIKE 'li-%' AND (li."id", li."type"::text, li."amount") NOT IN (
  ('li-1', 'Alquiler', 100000.00),
  ('li-2', 'Alquiler', 150000.00),
  ('li-b1', 'Alquiler', 90000.00),
  ('li-3', 'Extra', 8000.00),
  ('li-4', 'Multa', 1500.00),
  ('li-5', 'Descuento', 5000.00),
  ('li-6', 'Ajuste', 4000.00),
  ('li-dif-1', 'AjusteRetroactivo', 6000.00),
  ('li-dif-2', 'AjusteRetroactivo', 2000.00),
  ('li-dif-3', 'AjusteRetroactivo', 6000.00),
  ('li-dif-5', 'AjusteRetroactivo', 5000.00)
)

UNION ALL
SELECT 'faltan los renglones de la semilla', 'liquidacion_line_items: ' || j.hay
FROM (SELECT count(*) AS hay FROM "liquidacion_line_items" WHERE "id" LIKE 'li-%') j
WHERE j.hay <> 11;
