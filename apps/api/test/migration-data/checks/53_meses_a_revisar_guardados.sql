-- migracion: 20261130065010_meses_a_revisar_guardados
-- La columna nace vacía en todas las inmobiliarias: la llena el proceso diario de las 07:00.
SELECT id FROM tenants WHERE "legacyReviewPending" IS NOT NULL;
