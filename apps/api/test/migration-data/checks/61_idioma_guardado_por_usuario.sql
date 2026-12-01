-- migracion: 20261201160000_idioma_guardado_por_usuario
-- Las cuentas que ya existían (staff y acceso del inquilino) quedan en español, el idioma con el que se usaban, y ninguna
-- toma un idioma que la aplicación no tenga. Devuelve filas SOLO si algo salió mal.

SELECT 'usuario con un idioma inesperado' AS problema, u."id" AS detalle
FROM "users" u
WHERE u."locale" IS DISTINCT FROM 'es'

UNION ALL
SELECT 'acceso de inquilino con un idioma inesperado', c."id"
FROM "inquilino_credentials" c
WHERE c."locale" IS DISTINCT FROM 'es'

UNION ALL
SELECT 'faltan las columnas de idioma', 'users / inquilino_credentials'
WHERE (
  SELECT count(*) FROM information_schema.columns
  WHERE table_schema = current_schema()
    AND column_name = 'locale'
    AND table_name IN ('users', 'inquilino_credentials')
    AND is_nullable = 'NO'
    AND column_default LIKE '%''es''%'
) <> 2;
