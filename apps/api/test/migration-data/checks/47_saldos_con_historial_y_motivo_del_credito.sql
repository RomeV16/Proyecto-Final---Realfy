-- migracion: 20261129224000_saldos_con_historial_y_motivo_del_credito
-- Saldos con historial y motivo del crédito: los saldos que ya había siguen vigentes (sin deshacer
-- ni atados a un cargo), ningún cargo recibe un motivo de crédito que nadie escribió, y un mes puede
-- tener más de un saldo en su historial (el índice único del mes ya no está).
-- Devuelve filas SOLO si algo salió mal.

SELECT 'saldo que nació deshecho o atado a un cargo' AS problema, s."id" AS detalle
FROM "rent_difference_settlements" s
WHERE s."revokedAt" IS NOT NULL OR s."revokedById" IS NOT NULL OR s."revokeReason" IS NOT NULL OR s."pendingChargeId" IS NOT NULL

UNION ALL
SELECT 'cargo con un motivo de crédito que nadie escribió', pc."id"
FROM "pending_charges" pc
WHERE pc."creditReason" IS NOT NULL

UNION ALL
SELECT 'sigue el índice único del mes', i.indexname
FROM pg_indexes i
WHERE i.tablename = 'rent_difference_settlements' AND i.indexname = 'rent_difference_settlements_contractId_period_key';
