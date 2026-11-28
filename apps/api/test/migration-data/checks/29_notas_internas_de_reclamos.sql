-- migracion: 20261128000500_notas_internas_de_reclamos
-- Marca de nota interna en los comentarios de un reclamo: lo escrito por el personal y lo
-- huérfano queda interno; lo escrito por el inquilino sigue visible; nada queda sin marca.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'comentario del personal visible' AS problema, "id" AS detalle
FROM "ticket_comments" WHERE "userId" IS NOT NULL AND "internalNote" = false
UNION ALL
SELECT 'comentario del inquilino interno', "id"
FROM "ticket_comments" WHERE "userId" IS NULL AND "personId" IS NOT NULL AND "internalNote" = true
UNION ALL
SELECT 'comentario huérfano visible', "id"
FROM "ticket_comments" WHERE "userId" IS NULL AND "personId" IS NULL AND "internalNote" = false
UNION ALL
SELECT 'faltan los comentarios de la semilla', 'ticket_comments: ' || j.hay
FROM (SELECT count(*) AS hay FROM "ticket_comments" WHERE "id" IN ('tcm-1', 'tcm-2', 'tcm-3')) j
WHERE j.hay <> 3;
