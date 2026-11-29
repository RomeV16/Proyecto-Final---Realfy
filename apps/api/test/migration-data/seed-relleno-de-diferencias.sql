-- Tercera semilla: diferencias de alquiler cobradas con el mecanismo anterior a la cuenta mes por mes
-- (un solo renglón por la corrección de un provisorio y cargos de ajuste tardío sin mes). Se carga
-- sobre el esquema anterior a esa cuenta; la verificación 45 comprueba el relleno.
-- esquema: 20261129154500_eliminacion_logica_perfil_proveedor

BEGIN;
-- con-3: provisorio de agosto (130.000) corregido a 132.000; noviembre trajo la corrección de agosto a
-- octubre en un solo renglón y el definitivo quedó sellado. con-4: lo mismo, pero en una liquidación
-- anulada (esa corrección no se cobró).
INSERT INTO "contract_adjustments" ("id", "tenantId", "contractId", "periodNumber", "adjustmentDate", "previousAmount", "newAmount", "percentage", "calculatedAt", "appliedAt", "isProvisional", "trueUpOfId", "trueUpBilledAt") VALUES
  ('adj-dif-prov',  'tenant-a', 'con-3', 2, '2026-08-01', 120000.00, 130000.00, 8.3333, '2026-08-01', '2026-08-01', true,  NULL,           NULL),
  ('adj-dif-final', 'tenant-a', 'con-3', 2, '2026-08-01', 120000.00, 132000.00, 10.0000, '2026-10-15', '2026-10-15', false, 'adj-dif-prov', '2026-11-01'),
  ('adj-dif-prov-4',  'tenant-a', 'con-4', 1, '2027-04-01', 80000.00, 86000.00, 7.5000, '2027-04-01', '2027-04-01', true,  NULL,             NULL),
  ('adj-dif-final-4', 'tenant-a', 'con-4', 1, '2027-04-01', 80000.00, 88000.00, 10.0000, '2027-06-15', '2027-06-15', false, 'adj-dif-prov-4', '2027-07-01');

INSERT INTO "liquidaciones" ("id", "tenantId", "contractId", "period", "dueDate", "subtotal", "total", "status", "updatedAt") VALUES
  ('liq-dif-nov',  'tenant-a', 'con-3', '2026-11-01', '2026-11-10', 138000.00, 138000.00, 'Enviada', now()),
  ('liq-dif-anul', 'tenant-a', 'con-4', '2027-07-01', '2027-07-10',  94000.00,  94000.00, 'Anulada', now());

INSERT INTO "liquidacion_line_items" ("id", "tenantId", "liquidacionId", "type", "description", "amount", "commissionable", "beneficiary", "sourceType", "sourceId") VALUES
  ('li-dif-1', 'tenant-a', 'liq-dif-nov',  'AjusteRetroactivo', 'Corrección de ajuste provisorio (2026-08 a 2026-10)', 6000.00, true, 'Locador', 'ContractAdjustment', 'adj-dif-final'),
  ('li-dif-2', 'tenant-a', 'liq-dif-nov',  'AjusteRetroactivo', 'diferencia del ajuste del 01/08/2026 no incluida en la liquidación de 2026-10', 2000.00, true, 'Locador', 'PendingCharge', 'pc-dif-2'),
  ('li-dif-3', 'tenant-a', 'liq-dif-anul', 'AjusteRetroactivo', 'Corrección de ajuste provisorio (2027-04 a 2027-06)', 6000.00, true, 'Locador', 'ContractAdjustment', 'adj-dif-final-4');

-- Cargos de ajuste tardío sin mes: uno pendiente y uno ya imputado (con su renglón), con el mes en la
-- descripción, y uno cuya descripción no lo dice.
INSERT INTO "pending_charges" ("id", "tenantId", "propertyId", "contractId", "chargedTo", "kind", "description", "amount", "incurredAt", "status", "imputedLiquidacionId", "sourceType", "sourceId", "createdAt", "updatedAt") VALUES
  ('pc-dif-1', 'tenant-a', 'prop-3', 'con-3', 'Inquilino', 'AjusteRetroactivo', 'diferencia del ajuste del 01/08/2026 no incluida en la liquidación de 2026-09', 2000.00, '2026-10-15', 'Pendiente', NULL,          'ContractAdjustment', 'adj-dif-final', '2026-10-15', now()),
  ('pc-dif-2', 'tenant-a', 'prop-3', 'con-3', 'Inquilino', 'AjusteRetroactivo', 'diferencia del ajuste del 01/08/2026 no incluida en la liquidación de 2026-10', 2000.00, '2026-10-15', 'Imputado',  'liq-dif-nov', 'ContractAdjustment', 'adj-dif-final', '2026-10-15', now()),
  ('pc-dif-3', 'tenant-a', 'prop-3', 'con-3', 'Inquilino', 'AjusteRetroactivo', 'diferencia de un ajuste cargada a mano', 1500.00, '2026-12-05', 'Pendiente', NULL, 'ContractAdjustment', 'adj-dif-final', '2026-12-05', now());

COMMIT;
