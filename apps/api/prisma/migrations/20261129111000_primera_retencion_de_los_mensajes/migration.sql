-- Primera retención de cada mensaje de la bandeja de salida.
--
-- Un mensaje retenido por el envío apagado podía pasar a otro motivo de retención (proveedor sin configurar, horario)
-- y así saltearse el vencimiento. `firstHeldAt` guarda cuándo quedó retenido por primera vez y no se pisa: el máximo
-- de antigüedad se cuenta desde ahí. Los pendientes que ya tienen un motivo arrancan desde su fecha programada.

-- AlterTable
ALTER TABLE "message_outbox" ADD COLUMN     "firstHeldAt" TIMESTAMP(3);

-- Los que hoy están retenidos por algún motivo
UPDATE "message_outbox" SET "firstHeldAt" = "scheduledAt" WHERE "status" = 'Pending' AND "statusReason" IS NOT NULL;
