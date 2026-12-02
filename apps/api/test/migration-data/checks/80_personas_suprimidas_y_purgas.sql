-- migracion: 20261202154500_personas_suprimidas_y_purgas_pendientes
-- Ninguna persona existente queda marcada como suprimida (`erasedAt` nace en NULL) y la tabla de objetos pendientes de borrar
-- nace vacía: solo el comando de supresión escribe en ellas.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'persona existente marcada como suprimida' AS problema, p."id" AS detalle
FROM "persons" p
WHERE p."erasedAt" IS NOT NULL

UNION ALL
SELECT 'objetos pendientes de borrar en una base recién migrada', i."id"
FROM "erasure_purge_intents" i
