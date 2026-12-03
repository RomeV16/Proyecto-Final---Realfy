-- Segunda semilla: mensajes de la bandeja de salida. La tabla se crea en una migración posterior al esquema de
-- seed.sql, así que el ensayo aplica las migraciones hasta esta ancla y recién ahí carga estos datos.
-- esquema: 20261102235900_mensajeria

BEGIN;
-- Mensajes de la bandeja de salida: uno pendiente con motivo de retención, uno pendiente sin motivo y uno enviado.
INSERT INTO "message_outbox" ("id", "tenantId", "channel", "to", "templateKey", "status", "statusReason", "idempotencyKey", "scheduledAt", "updatedAt") VALUES
  ('msg-retenido', 'tenant-a', 'Email', 'retenido@ejemplo.invalid', 'receipt', 'Pending', 'MESSAGING_OFF', 'seed-msg-retenido', now() - interval '2 days', now()),
  ('msg-sin-motivo', 'tenant-a', 'Email', 'sin-motivo@ejemplo.invalid', 'receipt', 'Pending', NULL, 'seed-msg-sin-motivo', now(), now()),
  ('msg-enviado', 'tenant-a', 'Email', 'enviado@ejemplo.invalid', 'receipt', 'Sent', NULL, 'seed-msg-enviado', now() - interval '3 days', now());

COMMIT;
