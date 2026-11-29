-- migracion: 20261129111000_primera_retencion_de_los_mensajes
-- La columna existe y los pendientes que ya tenían un motivo de retención arrancan desde su fecha programada.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'falta la columna firstHeldAt' AS problema, 'message_outbox' AS detalle
WHERE NOT EXISTS (
  SELECT 1 FROM information_schema.columns WHERE table_name = 'message_outbox' AND column_name = 'firstHeldAt'
)
UNION ALL
SELECT 'un pendiente retenido quedó sin primera retención', "id"
FROM "message_outbox" WHERE "status" = 'Pending' AND "statusReason" IS NOT NULL AND "firstHeldAt" IS NULL
UNION ALL
SELECT 'un mensaje no retenido quedó con primera retención', "id"
FROM "message_outbox" WHERE ("status" <> 'Pending' OR "statusReason" IS NULL) AND "firstHeldAt" IS NOT NULL;
