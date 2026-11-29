-- migracion: 20261129091500_mensajes_vencidos_sin_enviar_y_cambio_de_identificador
-- El estado «Expired» existe y la fecha del último cambio de identificador arranca en nulo para todas.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'falta el estado Expired en MessageStatus' AS problema, 'MessageStatus' AS detalle
WHERE NOT EXISTS (
  SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
  WHERE t.typname = 'MessageStatus' AND e.enumlabel = 'Expired'
)
UNION ALL
SELECT 'falta la columna slugChangedAt', 'tenants'
WHERE NOT EXISTS (
  SELECT 1 FROM information_schema.columns WHERE table_name = 'tenants' AND column_name = 'slugChangedAt'
)
UNION ALL
SELECT 'una inmobiliaria ya figura con un cambio de identificador', "id"
FROM "tenants" WHERE "slugChangedAt" IS NOT NULL;
