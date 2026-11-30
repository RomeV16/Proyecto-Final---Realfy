-- Séptima semilla: contratos vencidos «sin decisión» (siguen activos, sin fecha de cierre, sin fin real ni entrega),
-- uno de cada caso, para ensayar el relleno de su entrega cuando la propiedad tiene un contrato posterior. Se carga con
-- el esquema de los meses a revisar guardados, el último anterior a la migración.
-- esquema: 20261130065010_meses_a_revisar_guardados

BEGIN;
INSERT INTO "contracts" ("id", "tenantId", "propertyId", "contractType", "status", "startDate", "endDate", "rentAmount", "adjustmentType", "adjustmentPeriod", "isActive", "closedAt", "actualEndDate", "updatedAt") VALUES
  -- prop-3 tiene un contrato posterior desde el 01/01/2025 (res-importado): manda su fin pactado, el 30/06/2024.
  ('venc-fin-pactado',       'tenant-a', 'prop-3',  'Alquiler', 'Vencido',  '2024-01-01', '2024-06-30', 80000.00, 'IPC', 'Trimestral', true,  NULL, NULL, now()),
  -- prop-1 tiene contratos desde el 01/01/2026: manda el día anterior a ese inicio, el 31/12/2025.
  ('venc-dia-anterior',      'tenant-a', 'prop-1',  'Alquiler', 'Vencido',  '2024-01-01', '2026-06-30', 80000.00, 'IPC', 'Trimestral', true,  NULL, NULL, now()),
  -- prop-b1 no tiene contratos que empiecen después del 01/03/2026: queda sin decisión.
  ('venc-sin-posterior',     'tenant-b', 'prop-b1', 'Alquiler', 'Vencido',  '2026-03-01', '2026-08-31', 80000.00, 'IPC', 'Trimestral', true,  NULL, NULL, now()),
  -- En prop-2 lo único posterior es un borrador: no cuenta, queda sin decisión.
  ('venc-posterior-borrador', 'tenant-a', 'prop-2', 'Alquiler', 'Vencido',  '2026-06-01', '2026-08-31', 80000.00, 'IPC', 'Trimestral', true,  NULL, NULL, now()),
  ('borr-posterior',         'tenant-a', 'prop-2',  'Alquiler', 'Borrador', '2026-09-01', '2028-08-31', 80000.00, 'IPC', 'Trimestral', true,  NULL, NULL, now()),
  -- Ya tiene fin real: no se toca.
  ('venc-con-fin-real',      'tenant-b', 'prop-b1', 'Alquiler', 'Vencido',  '2025-01-01', '2025-12-31', 80000.00, 'IPC', 'Trimestral', true,  NULL, '2025-12-31', now()),
  -- Cerrado (por una entrega de antes de que se guardara la fecha de entrega): no es «sin decisión».
  ('venc-cerrado',           'tenant-b', 'prop-b1', 'Alquiler', 'Vencido',  '2024-01-01', '2024-12-31', 80000.00, 'IPC', 'Trimestral', false, '2025-01-05 12:00:00', NULL, now()),
  -- En prop-5 lo único posterior es un borrador que se descartó (Archivado): nunca estuvo vigente, queda sin decisión.
  ('venc-posterior-archivado', 'tenant-a', 'prop-5', 'Alquiler', 'Vencido',  '2025-01-01', '2025-12-31', 80000.00, 'IPC', 'Trimestral', true,  NULL, NULL, now()),
  ('arch-posterior',         'tenant-a', 'prop-5',  'Alquiler', 'Archivado', '2026-01-01', '2027-12-31', 80000.00, 'IPC', 'Trimestral', false, '2026-02-01 12:00:00', NULL, now());
COMMIT;
