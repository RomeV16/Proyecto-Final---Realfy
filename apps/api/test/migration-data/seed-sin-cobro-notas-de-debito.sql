-- Cuarta semilla: notas de débito anteriores a que heredaran el cobro de su comprobante, una de cada caso, para ensayar el
-- relleno de su `paymentId`. Se carga con el esquema que ya tiene el ambiente de los comprobantes.
-- esquema: 20261129161900_envios_de_reportes_con_resultado

BEGIN;
INSERT INTO "comprobantes" ("id", "tenantId", "issuerId", "paymentId", "type", "cbteTipo", "puntoDeVenta", "numero", "environment", "cbteFch", "docTipo", "docNro", "impTotal", "impNeto", "impIva", "impExento", "currency", "cae", "caeFchVto", "emittedAt", "cbtesAsoc") VALUES
  -- Los originales: una factura con cobro y otra sin cobro, en homologación.
  ('nd-orig', 'tenant-a', 'iss-a', 'pay-1', 'FacturaC', 11, 1, 20, 'homologacion', '2026-03-10', 96, '00000007', 1000.00, 1000.00, 0, 0, 'ARS', '70000000000020', '2026-04-10', '2026-03-10', NULL),
  ('nd-orig-libre', 'tenant-a', 'iss-a', NULL, 'FacturaC', 11, 1, 21, 'homologacion', '2026-03-10', 96, '00000007', 1000.00, 1000.00, 0, 0, 'ARS', '70000000000021', '2026-04-10', '2026-03-10', NULL),
  -- Apunta sin ambigüedad a la factura con cobro: queda en pay-1.
  ('nd-completa', 'tenant-a', 'iss-a', NULL, 'NotaDebitoC', 12, 1, 1, 'homologacion', '2026-03-11', 96, '00000007', 200.00, 200.00, 0, 0, 'ARS', '70000000000101', '2026-04-11', '2026-03-11', '[{"tipo": 11, "ptoVta": 1, "nro": 20}]'),
  -- La factura asociada no tiene cobro: queda igual.
  ('nd-sin-cobro', 'tenant-a', 'iss-a', NULL, 'NotaDebitoC', 12, 1, 2, 'homologacion', '2026-03-11', 96, '00000007', 200.00, 200.00, 0, 0, 'ARS', '70000000000102', '2026-04-11', '2026-03-11', '[{"tipo": 11, "ptoVta": 1, "nro": 21}]'),
  -- Dos comprobantes asociados: ambigua, queda igual.
  ('nd-dos', 'tenant-a', 'iss-a', NULL, 'NotaDebitoC', 12, 1, 3, 'homologacion', '2026-03-11', 96, '00000007', 200.00, 200.00, 0, 0, 'ARS', '70000000000103', '2026-04-11', '2026-03-11', '[{"tipo": 11, "ptoVta": 1, "nro": 20}, {"tipo": 11, "ptoVta": 1, "nro": 21}]'),
  -- Número que no es un número: queda igual y no rompe la migración.
  ('nd-rara', 'tenant-a', 'iss-a', NULL, 'NotaDebitoC', 12, 1, 4, 'homologacion', '2026-03-11', 96, '00000007', 200.00, 200.00, 0, 0, 'ARS', '70000000000104', '2026-04-11', '2026-03-11', '[{"tipo": 11, "ptoVta": 1, "nro": "veinte"}]'),
  -- Mismo número, otro ambiente: no es su comprobante, queda igual.
  ('nd-otro-ambiente', 'tenant-a', 'iss-a', NULL, 'NotaDebitoC', 12, 1, 1, 'simulado', '2026-03-11', 96, '00000007', 200.00, 200.00, 0, 0, 'ARS', '12345678901234', '2026-04-11', '2026-03-11', '[{"tipo": 11, "ptoVta": 1, "nro": 20}]'),
  -- Ya tenía su cobro: no se toca.
  ('nd-con-cobro', 'tenant-a', 'iss-a', 'pay-2', 'NotaDebitoC', 12, 1, 5, 'homologacion', '2026-03-11', 96, '00000007', 200.00, 200.00, 0, 0, 'ARS', '70000000000105', '2026-04-11', '2026-03-11', '[{"tipo": 11, "ptoVta": 1, "nro": 20}]');
COMMIT;
