-- Quinta semilla: contratos rescindidos antes de que la rescisión guardara la fecha, uno de cada caso, para ensayar
-- el relleno de su fin real. Se carga con el esquema de la nota de débito, el último anterior a la migración.
-- esquema: 20261129224300_nota_de_debito_con_el_cobro_de_su_comprobante

BEGIN;
INSERT INTO "contracts" ("id", "tenantId", "propertyId", "contractType", "status", "startDate", "endDate", "rentAmount", "adjustmentType", "adjustmentPeriod", "isActive", "closedAt", "actualEndDate", "updatedAt") VALUES
  -- Rescindido por la API el 27/11 al mediodía de Buenos Aires, sin liquidaciones desde ese mes: toma el 27/11.
  ('res-ok',                 'tenant-a', 'prop-1', 'Alquiler', 'Rescindido', '2026-01-01', '2028-01-01', 90000.00, 'IPC', 'Trimestral', false, '2026-11-27 15:00:00', NULL, now()),
  -- Rescindido a las 23 de Buenos Aires del 27/11 (02:00 UTC del 28): toma el 27/11, el día de Buenos Aires.
  ('res-noche',              'tenant-a', 'prop-1', 'Alquiler', 'Rescindido', '2026-01-01', '2028-01-01', 90000.00, 'IPC', 'Trimestral', false, '2026-11-28 02:00:00', NULL, now()),
  -- Con un borrador de diciembre vivo: no se toca (se lista y se resuelve a mano).
  ('res-borrador-posterior', 'tenant-a', 'prop-2', 'Alquiler', 'Rescindido', '2026-01-01', '2028-01-01', 90000.00, 'IPC', 'Trimestral', false, '2026-11-27 15:00:00', NULL, now()),
  -- Con la revisión de noviembre (el mes de la rescisión) por el mes entero: no se toca.
  ('res-borrador-mes',       'tenant-a', 'prop-2', 'Alquiler', 'Rescindido', '2026-01-01', '2028-01-01', 90000.00, 'IPC', 'Trimestral', false, '2026-11-27 15:00:00', NULL, now()),
  -- Con diciembre ya emitido: la fecha sería anterior al último período emitido; no se toca.
  ('res-emitida-posterior',  'tenant-a', 'prop-2', 'Alquiler', 'Rescindido', '2026-01-01', '2028-01-01', 90000.00, 'IPC', 'Trimestral', false, '2026-11-27 15:00:00', NULL, now()),
  -- Con noviembre ya pagado (y una anulada de diciembre, que no cuenta): toma el 27/11.
  ('res-emitida-mes',        'tenant-a', 'prop-3', 'Alquiler', 'Rescindido', '2026-01-01', '2028-01-01', 90000.00, 'IPC', 'Trimestral', false, '2026-11-27 15:00:00', NULL, now()),
  -- Importado ya rescindido: su cierre es el fin del archivo, sin la fila de auditoría del pedido. No se toca.
  ('res-importado',          'tenant-a', 'prop-3', 'Alquiler', 'Rescindido', '2025-01-01', '2026-06-30', 90000.00, 'IPC', 'Trimestral', false, '2026-06-30 00:00:00', NULL, now()),
  -- Ya tenía fin real: no se toca.
  ('res-con-fin',            'tenant-a', 'prop-3', 'Alquiler', 'Rescindido', '2026-01-01', '2028-01-01', 90000.00, 'IPC', 'Trimestral', false, '2026-10-15 15:00:00', '2026-10-15', now()),
  -- Prorrogado de palabra hasta junio de 2027 y rescindido el 15/10 con la rescisión anterior: el fin real baja al 15/10.
  ('res-prorrogado',         'tenant-a', 'prop-1', 'Alquiler', 'Rescindido', '2026-01-01', '2026-12-31', 90000.00, 'IPC', 'Trimestral', false, '2026-10-15 15:00:00', '2027-06-30', now()),
  -- El mismo caso sin la fila de auditoría del pedido: no se toca (la aplicación topea su facturación en el cierre).
  ('res-prorrogado-sin-aud', 'tenant-a', 'prop-1', 'Alquiler', 'Rescindido', '2026-01-01', '2026-12-31', 90000.00, 'IPC', 'Trimestral', false, '2026-10-15 15:00:00', '2027-06-30', now()),
  -- Su propiedad sigue figurando alquilada y no tiene otro contrato posterior: se fecha pero queda pendiente de entrega.
  ('res-pendiente',          'tenant-a', 'prop-2', 'Alquiler', 'Rescindido', '2026-04-01', '2028-04-01', 90000.00, 'IPC', 'Trimestral', false, '2026-11-27 15:00:00', NULL, now());

-- La operación de alquiler de prop-2 sigue en Alquilado (la de prop-1 no existe: no figura ocupada).
INSERT INTO "property_operations" ("id", "propertyId", "operationType", "state", "tenantId", "updatedAt") VALUES
  ('op-res-2', 'prop-2', 'Alquiler', 'Alquilado', 'tenant-a', now());

INSERT INTO "liquidaciones" ("id", "tenantId", "contractId", "period", "dueDate", "subtotal", "total", "status", "updatedAt") VALUES
  ('liq-res-bp', 'tenant-a', 'res-borrador-posterior', '2026-12-01', '2026-12-10', 90000.00, 90000.00, 'Borrador', now()),
  ('liq-res-bm', 'tenant-a', 'res-borrador-mes',       '2026-11-01', '2026-11-10', 90000.00, 90000.00, 'Revision', now()),
  ('liq-res-ep', 'tenant-a', 'res-emitida-posterior',  '2026-12-01', '2026-12-10', 90000.00, 90000.00, 'Enviada',  now()),
  ('liq-res-em', 'tenant-a', 'res-emitida-mes',        '2026-11-01', '2026-11-10', 90000.00, 90000.00, 'Pagada',   now()),
  ('liq-res-an', 'tenant-a', 'res-emitida-mes',        '2026-12-01', '2026-12-10', 90000.00, 90000.00, 'Anulada',  now());

-- La fila que escribía el pedido de la rescisión, segundos después del cierre (la del importado es de otro momento).
INSERT INTO "audit_logs" ("id", "tenantId", "userId", "action", "entity", "entityId", "changes", "createdAt") VALUES
  ('aud-res-1', 'tenant-a', 'user-a', 'CREATE', 'Contract', 'res-ok',                 '{}', '2026-11-27 15:00:01'),
  ('aud-res-2', 'tenant-a', 'user-a', 'CREATE', 'Contract', 'res-noche',              '{}', '2026-11-28 02:00:01'),
  ('aud-res-3', 'tenant-a', 'user-a', 'CREATE', 'Contract', 'res-borrador-posterior', '{}', '2026-11-27 15:00:01'),
  ('aud-res-4', 'tenant-a', 'user-a', 'CREATE', 'Contract', 'res-borrador-mes',       '{}', '2026-11-27 15:00:01'),
  ('aud-res-5', 'tenant-a', 'user-a', 'CREATE', 'Contract', 'res-emitida-posterior',  '{}', '2026-11-27 15:00:01'),
  ('aud-res-6', 'tenant-a', 'user-a', 'CREATE', 'Contract', 'res-emitida-mes',        '{}', '2026-11-27 15:00:01'),
  ('aud-res-7', 'tenant-a', 'user-a', 'CREATE', 'Contract', 'res-importado',          '{}', '2026-10-01 10:00:00'),
  ('aud-res-8', 'tenant-a', 'user-a', 'CREATE', 'Contract', 'res-prorrogado',         '{}', '2026-10-15 15:00:02'),
  ('aud-res-9', 'tenant-a', 'user-a', 'CREATE', 'Contract', 'res-pendiente',          '{}', '2026-11-27 15:00:01');
COMMIT;
