-- migracion: 20261128000500_notas_internas_de_reclamos
-- Visibilidad de los reclamos y de sus comentarios. Comentarios: lo escrito por el personal y lo
-- huérfano queda interno; lo escrito por el inquilino sigue visible. Reclamos: el abierto desde el
-- portal queda visible; el del personal y el que no tiene creador, internos.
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
SELECT 'reclamo del portal interno', "id"
FROM "tickets" WHERE "createdByPersonId" IS NOT NULL AND "createdByUserId" IS NULL AND "visibleToTenant" = false
UNION ALL
SELECT 'reclamo del personal visible', "id"
FROM "tickets" WHERE "createdByUserId" IS NOT NULL AND "visibleToTenant" = true
UNION ALL
SELECT 'reclamo sin creador visible', "id"
FROM "tickets" WHERE "createdByUserId" IS NULL AND "createdByPersonId" IS NULL AND "visibleToTenant" = true
UNION ALL
SELECT 'faltan los reclamos de la semilla', 'tickets: ' || j.hay
FROM (SELECT count(*) AS hay FROM "tickets" WHERE "id" IN ('tkt-8', 'tkt-9')) j
WHERE j.hay <> 2
UNION ALL
SELECT 'faltan los comentarios de la semilla', 'ticket_comments: ' || j.hay
FROM (SELECT count(*) AS hay FROM "ticket_comments" WHERE "id" IN ('tcm-1', 'tcm-2', 'tcm-3')) j
WHERE j.hay <> 3;
