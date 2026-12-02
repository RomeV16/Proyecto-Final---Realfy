-- migracion: 20261202025100_identidad_cifrada_unicos
-- Identidad sobre los índices ciegos (ADR-0027): marcas de conflicto y dos únicos parciales. La migración no falla por datos
-- viejos: marca antes de crear los únicos, deja sin marcar a la fila más antigua de cada grupo y no toca a nadie más. La
-- semilla seed-yz-identidad-cifrada.sql trae los grupos repetidos con índices inventados. Devuelve filas SOLO si algo salió mal.

WITH esperado(id, conflicto, compartido) AS (
  VALUES
    ('ident-cuit-1', false, false), ('ident-cuit-2', true, false), ('ident-cuit-3', true, false), ('ident-otra-t', false, false),
    ('ident-le-1', false, false), ('ident-le-2', false, true),
    ('ident-dni-1', false, false), ('ident-dni-2', true, false),
    ('ident-x-1', false, false), ('ident-x-2', true, false),
    ('ident-unida', false, false), ('ident-pend', false, false)
)
SELECT 'marca inesperada en ' || e.id, 'conflicto=' || p."identityConflict" || ' compartido=' || p."dniShared"
FROM esperado e JOIN "persons" p ON p.id = e.id
WHERE p."identityConflict" <> e.conflicto OR p."dniShared" <> e.compartido

UNION ALL
-- En cada grupo queda marcada exactamente la fila más nueva (o las más nuevas): ninguna de las más antiguas.
SELECT 'la fila más antigua quedó marcada', p.id
FROM "persons" p
WHERE p.id IN ('ident-cuit-1', 'ident-le-1', 'ident-dni-1', 'ident-x-1') AND (p."identityConflict" OR p."dniShared")

UNION ALL
-- No hay índices repetidos entre las filas sin marcar.
SELECT 'índice de CUIT repetido entre filas sin marcar', p."cuitBidx"
FROM "persons" p WHERE p."cuitBidx" IS NOT NULL AND NOT p."identityConflict"
GROUP BY p."tenantId", p."cuitBidx" HAVING count(*) > 1

UNION ALL
SELECT 'índice de DNI repetido entre filas sin marcar', p."dniBidx"
FROM "persons" p WHERE p."dniBidx" IS NOT NULL AND NOT p."identityConflict" AND NOT p."dniShared"
GROUP BY p."tenantId", p."dniBidx" HAVING count(*) > 1

UNION ALL
-- La unida con otra quedó sin documento ni índices.
SELECT 'la unida conserva documento', p.id
FROM "persons" p
WHERE p."mergedIntoId" IS NOT NULL
  AND (p.cuit IS NOT NULL OR p.dni IS NOT NULL OR p."cuitEnc" IS NOT NULL OR p."dniEnc" IS NOT NULL
       OR p."cuitBidx" IS NOT NULL OR p."dniBidx" IS NOT NULL OR p."cuilDniBidx" IS NOT NULL)

UNION ALL
-- Los dos únicos existen, son únicos y tienen predicado (parciales).
SELECT 'falta el único parcial o no tiene predicado', n.nombre
FROM (VALUES ('persons_cuitBidx_unique'), ('persons_dniBidx_unique')) AS n(nombre)
WHERE NOT EXISTS (
  SELECT 1 FROM pg_index ix JOIN pg_class c ON c.oid = ix.indexrelid
  WHERE c.relname = n.nombre AND ix.indisunique AND ix.indpred IS NOT NULL
)

UNION ALL
-- Cada predicado excluye las marcas que corresponden.
SELECT 'el predicado del único no excluye las marcas', c.relname
FROM pg_index ix JOIN pg_class c ON c.oid = ix.indexrelid
WHERE c.relname = 'persons_cuitBidx_unique' AND pg_get_expr(ix.indpred, ix.indrelid) NOT LIKE '%identityConflict%'
UNION ALL
SELECT 'el predicado del único no excluye las marcas', c.relname
FROM pg_index ix JOIN pg_class c ON c.oid = ix.indexrelid
WHERE c.relname = 'persons_dniBidx_unique'
  AND (pg_get_expr(ix.indpred, ix.indrelid) NOT LIKE '%identityConflict%' OR pg_get_expr(ix.indpred, ix.indrelid) NOT LIKE '%dniShared%')

UNION ALL
-- Las columnas nuevas existen y las demás filas (las de la semilla de siempre) no quedaron marcadas.
SELECT 'falta una columna de marca', t.columna
FROM (VALUES ('identityConflict'), ('dniShared')) AS t(columna)
WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_name = 'persons' AND c.column_name = t.columna)

UNION ALL
SELECT 'marca en una fila de la semilla de siempre', p.id
FROM "persons" p WHERE p.id NOT LIKE 'ident-%' AND (p."identityConflict" OR p."dniShared");
