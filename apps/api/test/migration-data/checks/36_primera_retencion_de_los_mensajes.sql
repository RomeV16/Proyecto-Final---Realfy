-- migracion: 20261129111000_primera_retencion_de_los_mensajes
-- La columna existe; los pendientes que ya tenían un motivo de retención arrancan con su fecha programada como primera
-- retención; el pendiente sin motivo y el enviado quedan sin marca. Devuelve filas SOLO si algo salió mal.

SELECT 'falta la columna firstHeldAt' AS problema, 'message_outbox' AS detalle
WHERE NOT EXISTS (
  SELECT 1 FROM information_schema.columns WHERE table_name = 'message_outbox' AND column_name = 'firstHeldAt'
)
UNION ALL
SELECT 'el pendiente retenido no arrancó desde su fecha programada', "id"
FROM "message_outbox" WHERE "id" = 'msg-retenido' AND "firstHeldAt" IS DISTINCT FROM "scheduledAt"
UNION ALL
SELECT 'el pendiente sin motivo quedó con primera retención', "id"
FROM "message_outbox" WHERE "id" = 'msg-sin-motivo' AND "firstHeldAt" IS NOT NULL
UNION ALL
SELECT 'el enviado quedó con primera retención', "id"
FROM "message_outbox" WHERE "id" = 'msg-enviado' AND "firstHeldAt" IS NOT NULL
UNION ALL
SELECT 'faltan los mensajes de la semilla', 'message_outbox'
WHERE (SELECT count(*) FROM "message_outbox" WHERE "id" IN ('msg-retenido', 'msg-sin-motivo', 'msg-enviado')) <> 3;
