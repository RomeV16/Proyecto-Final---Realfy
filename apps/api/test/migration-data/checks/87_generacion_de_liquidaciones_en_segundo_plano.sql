-- migracion: 20261202152000_generacion_de_liquidaciones_en_segundo_plano
-- La tabla de generaciones en segundo plano existe, vacía (no se sembró nada) y con los cuatro estados.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'falta la tabla de generaciones' AS problema, 'liquidacion_generation_jobs' AS detalle
WHERE to_regclass('public.liquidacion_generation_jobs') IS NULL

UNION ALL
SELECT 'la tabla de generaciones trae filas', count(*)::text
FROM "liquidacion_generation_jobs"
HAVING count(*) > 0

UNION ALL
SELECT 'faltan estados de la generación', string_agg(e.v, ', ')
FROM (VALUES ('Pendiente'), ('EnCurso'), ('Terminada'), ('Fallida')) AS e(v)
WHERE NOT EXISTS (
  SELECT 1 FROM pg_enum en JOIN pg_type t ON t.oid = en.enumtypid
  WHERE t.typname = 'LiquidacionGenerationStatus' AND en.enumlabel = e.v
)
HAVING count(*) > 0;
