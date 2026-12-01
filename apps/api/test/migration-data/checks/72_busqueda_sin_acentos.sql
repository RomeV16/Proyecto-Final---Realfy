-- migracion: 20261201145100_busqueda_sin_acentos
-- Relleno de `searchText` en personas y propiedades: sin acentos, en minúsculas, con los espacios simplificados y sin
-- DNI, CUIT ni CBU. Devuelve filas SOLO si algo salió mal.

SELECT 'persona con searchText distinto del esperado' AS problema, x."id" || ': ' || coalesce(x."searchText", 'NULL') AS detalle
FROM "persons" x
WHERE x."searchText" IS DISTINCT FROM CASE x."id"
  WHEN 'p-acento-1' THEN 'jose maria gomez'
  WHEN 'p-acento-2' THEN 'nunez nandu cune'
  WHEN 'p-acento-3' THEN 'ana perez'
  WHEN 'p01' THEN 'persona uno'
  WHEN 'p16' THEN 'persona dieciseis'
  ELSE lower(x."firstName" || ' ' || x."lastName")
END

UNION ALL
SELECT 'propiedad con searchText distinto del esperado', x."id" || ': ' || coalesce(x."searchText", 'NULL')
FROM "properties" x
WHERE x."searchText" IS DISTINCT FROM CASE x."id"
  WHEN 'prop-acento-1' THEN 'depto en guemes avenida cordoba 1500 san martin de los andes'
  WHEN 'prop-acento-2' THEN 'casa sin direccion'
  WHEN 'prop-1' THEN 'departamento de prueba 1 calle inventada 100 ciudad de prueba'
  ELSE NULL
END
AND x."id" IN ('prop-acento-1', 'prop-acento-2', 'prop-1')

UNION ALL
SELECT 'searchText con documento', x."id"
FROM "persons" x
WHERE x."searchText" ~ '[0-9]'

UNION ALL
SELECT 'falta el disparador de ' || t.tabla, t.tabla
FROM (VALUES ('persons'), ('properties')) t(tabla)
WHERE NOT EXISTS (
  SELECT 1 FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid
  WHERE c.relname = t.tabla AND NOT g.tgisinternal AND g.tgname LIKE '%search_text'
);
