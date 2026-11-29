-- Tercera semilla: diferencias de alquiler cobradas con el mecanismo anterior a la cuenta mes por mes
-- (un solo renglón por la corrección de un provisorio y cargos de ajuste tardío sin mes). Se carga
-- sobre el esquema anterior a esa cuenta; la verificación 45 comprueba el relleno.
-- esquema: 20261129154500_eliminacion_logica_perfil_proveedor

BEGIN;
-- con-3: provisorio de agosto (130.000) corregido a 132.000 y un ajuste siguiente en octubre;
--   noviembre (enviada) trajo la corrección en un solo renglón y el definitivo quedó sellado.
-- con-4: lo mismo, pero en una liquidación anulada (esa corrección no se cobró).
-- con-1: la corrección (3 meses de 1.000) está en un borrador: se reparte por mes.
-- con-2: la corrección está en una liquidación en revisión con el importe editado (5.000 en lugar de
--   3 × 2.000): no se reparte; se salda y queda para revisar.
INSERT INTO "contract_adjustments" ("id", "tenantId", "contractId", "periodNumber", "adjustmentDate", "previousAmount", "newAmount", "percentage", "calculatedAt", "appliedAt", "isProvisional", "trueUpOfId", "trueUpBilledAt") VALUES
  ('adj-dif-prov',    'tenant-a', 'con-3', 2, '2026-08-01', 120000.00, 130000.00, 8.3333, '2026-08-01', '2026-08-01', true,  NULL,             NULL),
  ('adj-dif-final',   'tenant-a', 'con-3', 2, '2026-08-01', 120000.00, 132000.00, 10.0000, '2026-10-15', '2026-10-15', false, 'adj-dif-prov',   '2026-11-01'),
  ('adj-dif-next',    'tenant-a', 'con-3', 3, '2026-10-01', 132000.00, 140000.00, 6.0606, '2026-10-01', '2026-10-20', false, NULL,             NULL),
  ('adj-dif-prov-4',  'tenant-a', 'con-4', 1, '2027-04-01', 80000.00, 86000.00, 7.5000, '2027-04-01', '2027-04-01', true,  NULL,             NULL),
  ('adj-dif-final-4', 'tenant-a', 'con-4', 1, '2027-04-01', 80000.00, 88000.00, 10.0000, '2027-06-15', '2027-06-15', false, 'adj-dif-prov-4', '2027-07-01'),
  ('adj-dif-prov-1',  'tenant-a', 'con-1', 5, '2026-06-01', 100000.00, 104000.00, 4.0000, '2026-06-01', '2026-06-01', true,  NULL,             NULL),
  ('adj-dif-final-1', 'tenant-a', 'con-1', 5, '2026-06-01', 100000.00, 105000.00, 5.0000, '2026-08-15', '2026-08-15', false, 'adj-dif-prov-1', '2026-09-01'),
  ('adj-dif-prov-2',  'tenant-a', 'con-2', 2, '2026-12-01', 150000.00, 160000.00, 6.6667, '2026-12-01', '2026-12-01', true,  NULL,             NULL),
  ('adj-dif-final-2', 'tenant-a', 'con-2', 2, '2026-12-01', 150000.00, 162000.00, 8.0000, '2027-02-15', '2027-02-15', false, 'adj-dif-prov-2', '2027-03-01');

INSERT INTO "liquidaciones" ("id", "tenantId", "contractId", "period", "dueDate", "subtotal", "total", "status", "updatedAt") VALUES
  ('liq-dif-nov',   'tenant-a', 'con-3', '2026-11-01', '2026-11-10', 146000.00, 146000.00, 'Enviada',  now()),
  ('liq-dif-anul',  'tenant-a', 'con-4', '2027-07-01', '2027-07-10',  94000.00,  94000.00, 'Anulada',  now()),
  ('liq-dif-borr',  'tenant-a', 'con-1', '2026-09-01', '2026-09-10', 108000.00, 108000.00, 'Borrador', now()),
  ('liq-dif-borr2', 'tenant-a', 'con-2', '2027-03-01', '2027-03-10', 167000.00, 167000.00, 'Revision', now());

INSERT INTO "liquidacion_line_items" ("id", "tenantId", "liquidacionId", "type", "description", "amount", "commissionable", "beneficiary", "sourceType", "sourceId", "sortOrder") VALUES
  ('li-dif-1', 'tenant-a', 'liq-dif-nov',   'AjusteRetroactivo', 'Corrección de ajuste provisorio (2026-08 a 2026-10)', 6000.00, true, 'Locador', 'ContractAdjustment', 'adj-dif-final',   2),
  ('li-dif-2', 'tenant-a', 'liq-dif-nov',   'AjusteRetroactivo', 'diferencia del ajuste del 01/08/2026 no incluida en la liquidación de 2026-10', 2000.00, true, 'Locador', 'PendingCharge', 'pc-dif-2', 3),
  ('li-dif-3', 'tenant-a', 'liq-dif-anul',  'AjusteRetroactivo', 'Corrección de ajuste provisorio (2027-04 a 2027-06)', 6000.00, true, 'Locador', 'ContractAdjustment', 'adj-dif-final-4', 2),
  ('li-dif-4', 'tenant-a', 'liq-dif-borr',  'AjusteRetroactivo', 'Corrección de ajuste provisorio (2026-06 a 2026-08)', 3000.00, true, 'Locador', 'ContractAdjustment', 'adj-dif-final-1', 2),
  ('li-dif-5', 'tenant-a', 'liq-dif-borr2', 'AjusteRetroactivo', 'Corrección de ajuste provisorio (2026-12 a 2027-02)', 5000.00, true, 'Locador', 'ContractAdjustment', 'adj-dif-final-2', 2);

-- Cargos de ajuste tardío sin mes: con el mes en la descripción (uno pendiente y uno imputado, con su
-- renglón); uno cuya descripción no lo dice; uno cuya descripción se editó pero la de su alta (en la
-- auditoría) sí lo dice; y uno con un mes inválido.
INSERT INTO "pending_charges" ("id", "tenantId", "propertyId", "contractId", "chargedTo", "kind", "description", "amount", "incurredAt", "status", "imputedLiquidacionId", "sourceType", "sourceId", "createdAt", "updatedAt") VALUES
  ('pc-dif-1', 'tenant-a', 'prop-3', 'con-3', 'Inquilino', 'AjusteRetroactivo', 'diferencia del ajuste del 01/08/2026 no incluida en la liquidación de 2026-09', 2000.00, '2026-10-15', 'Pendiente', NULL,          'ContractAdjustment', 'adj-dif-final', '2026-10-15', now()),
  ('pc-dif-2', 'tenant-a', 'prop-3', 'con-3', 'Inquilino', 'AjusteRetroactivo', 'diferencia del ajuste del 01/08/2026 no incluida en la liquidación de 2026-10', 2000.00, '2026-10-15', 'Imputado',  'liq-dif-nov', 'ContractAdjustment', 'adj-dif-final', '2026-10-15', now()),
  ('pc-dif-3', 'tenant-a', 'prop-3', 'con-3', 'Inquilino', 'AjusteRetroactivo', 'diferencia de un ajuste cargada a mano', 1500.00, '2026-12-05', 'Pendiente', NULL, 'ContractAdjustment', 'adj-dif-final', '2026-12-05', now()),
  ('pc-dif-4', 'tenant-a', 'prop-3', 'con-3', 'Inquilino', 'AjusteRetroactivo', 'Diferencia de septiembre (corregida)', 2000.00, '2026-10-15', 'Pendiente', NULL, 'ContractAdjustment', 'adj-dif-final', '2026-10-15', now()),
  ('pc-dif-5', 'tenant-a', 'prop-3', 'con-3', 'Inquilino', 'AjusteRetroactivo', 'diferencia del ajuste del 01/08/2026 no incluida en la liquidación de 2026-13', 700.00, '2026-10-15', 'Pendiente', NULL, 'ContractAdjustment', 'adj-dif-final', '2026-10-15', now());

INSERT INTO "audit_logs" ("id", "tenantId", "userId", "action", "entity", "entityId", "changes", "createdAt") VALUES
  ('aud-dif-1', 'tenant-a', 'user-a', 'CREATE', 'PendingCharge', 'pc-dif-4',
   '{"after": {"id": "pc-dif-4", "description": "diferencia del ajuste del 01/08/2026 no incluida en la liquidación de 2026-09"}}', '2026-10-15 10:00:00');

COMMIT;
