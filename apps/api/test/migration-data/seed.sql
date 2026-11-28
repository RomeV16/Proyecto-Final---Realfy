-- esquema: 20261031120000_ajuste_corregido_pendiente
-- Datos sintéticos con la forma de los reales, para ensayar migraciones.
--
-- Se cargan sobre el esquema que declara la primera línea (el "ancla") y las
-- migraciones posteriores se aplican sobre estos datos, por eso solo usan
-- columnas de ese esquema. Todo es inventado:
-- nombres, documentos, CUIT y CBU son valores obviamente falsos (ceros y
-- secuencias), nada proviene de una persona o una inmobiliaria real.
--
-- Inmobiliaria A (tenant-a): 10 personas con distintas combinaciones de datos
-- bancarios, 3 propiedades, 4 contratos con partes y garantes (uno con tres propietarios, uno sin propietario), liquidaciones,
-- pagos y un comprobante. Inmobiliaria B (tenant-b): lo mínimo para comprobar
-- que ninguna migración mezcla datos entre inmobiliarias.
--
-- Si cambia la forma de los datos, actualizar también checks/*.sql, que
-- verifican los conteos de este archivo.

BEGIN;

INSERT INTO "tenants" ("id", "name", "cuit", "province", "updatedAt") VALUES
  ('tenant-a', 'Inmobiliaria Ficticia A', '30000000001', 'Ciudad de prueba', now()),
  ('tenant-b', 'Inmobiliaria Ficticia B', '30000000002', 'Ciudad de prueba', now());

INSERT INTO "users" ("id", "email", "passwordHash", "firstName", "lastName", "tenantId", "updatedAt") VALUES
  ('user-a', 'admin-a@ejemplo.invalid', 'hash-ficticio', 'Admin', 'Ficticio A', 'tenant-a', now()),
  ('user-b', 'admin-b@ejemplo.invalid', 'hash-ficticio', 'Admin', 'Ficticio B', 'tenant-b', now());

-- Personas. Los datos bancarios viejos cubren todas las combinaciones:
--   p01, p05, p09: banco, CBU y alias        p02: solo CBU
--   p03: solo alias                           p04: solo banco
--   p10: CBU y alias                          p06: cadenas vacías y espacios (no cuenta)
--   p07, p08: sin datos bancarios
INSERT INTO "persons" ("id", "firstName", "lastName", "email", "phone", "cuit", "fiscalCondition", "bankName", "cbu", "bankAlias", "tenantId", "updatedAt") VALUES
  ('p01', 'Persona', 'Uno',    'p01@ejemplo.invalid', '0000-0001', '20000000011', 'Monotributista',      'Banco Ficticio', '0000000000000000000001', 'alias.uno',    'tenant-a', now()),
  ('p02', 'Persona', 'Dos',    'p02@ejemplo.invalid', '0000-0002', '20000000021', 'ResponsableInscripto', NULL,            '0000000000000000000002', NULL,           'tenant-a', now()),
  ('p03', 'Persona', 'Tres',   'p03@ejemplo.invalid', '0000-0003', '20000000031', 'ConsumidorFinal',     NULL,             NULL,                     'alias.tres',   'tenant-a', now()),
  ('p04', 'Persona', 'Cuatro', 'p04@ejemplo.invalid', '0000-0004', NULL,          NULL,                  'Banco Ficticio', NULL,                     NULL,           'tenant-a', now()),
  ('p05', 'Persona', 'Cinco',  'p05@ejemplo.invalid', '0000-0005', '20000000051', 'Monotributista',      'Banco Ejemplo',  '0000000000000000000005', 'alias.cinco',  'tenant-a', now()),
  ('p06', 'Persona', 'Seis',   'p06@ejemplo.invalid', '0000-0006', NULL,          NULL,                  '',               '   ',                    '',             'tenant-a', now()),
  ('p07', 'Persona', 'Siete',  'p07@ejemplo.invalid', '0000-0007', NULL,          NULL,                  NULL,             NULL,                     NULL,           'tenant-a', now()),
  ('p08', 'Persona', 'Ocho',   'p08@ejemplo.invalid', '0000-0008', NULL,          NULL,                  NULL,             NULL,                     NULL,           'tenant-a', now()),
  ('p09', 'Persona', 'Nueve',  'p09@ejemplo.invalid', '0000-0009', '20000000091', 'Exento',              'Banco Ejemplo',  '0000000000000000000009', 'alias.nueve',  'tenant-a', now()),
  ('p10', 'Persona', 'Diez',   'p10@ejemplo.invalid', '0000-0010', '20000000101', 'Monotributista',      NULL,             '0000000000000000000010', 'alias.diez',   'tenant-a', now()),
  ('pb1', 'Persona', 'B Uno',  'pb1@ejemplo.invalid', '0000-0101', '20000000111', 'Monotributista',      'Banco Ficticio', '0000000000000000000101', 'alias.b.uno',  'tenant-b', now()),
  ('pb2', 'Persona', 'B Dos',  'pb2@ejemplo.invalid', '0000-0102', NULL,          NULL,                  NULL,             NULL,                     NULL,           'tenant-b', now());

INSERT INTO "person_role_assignments" ("id", "personId", "role", "tenantId") VALUES
  ('r01', 'p01', 'Propietario', 'tenant-a'),
  ('r05', 'p05', 'Propietario', 'tenant-a'),
  ('r07', 'p07', 'Inquilino',   'tenant-a'),
  ('r08', 'p08', 'Inquilino',   'tenant-a'),
  ('r09', 'p09', 'Garante',     'tenant-a'),
  ('rb1', 'pb1', 'Propietario', 'tenant-b'),
  ('rb2', 'pb2', 'Inquilino',   'tenant-b');

INSERT INTO "properties" ("id", "title", "type", "street", "number", "city", "tenantId", "updatedAt") VALUES
  ('prop-1',  'Departamento de prueba 1', 'Departamento', 'Calle Inventada', '100', 'Ciudad de prueba', 'tenant-a', now()),
  ('prop-2',  'Casa de prueba',           'Casa',         'Calle Inventada', '200', 'Ciudad de prueba', 'tenant-a', now()),
  ('prop-3',  'Edificio de prueba',       'Edificio',     'Calle Inventada', '300', 'Ciudad de prueba', 'tenant-a', now()),
  ('prop-b1', 'Departamento de prueba B', 'Departamento', 'Calle Inventada', '400', 'Ciudad de prueba', 'tenant-b', now());

INSERT INTO "contracts" ("id", "tenantId", "propertyId", "contractType", "status", "startDate", "endDate", "rentAmount", "adjustmentType", "adjustmentPeriod", "updatedAt") VALUES
  ('con-1',  'tenant-a', 'prop-1',  'Alquiler', 'Activo', '2026-01-01', '2028-01-01', 100000.00, 'IPC', 'Trimestral', now()),
  ('con-2',  'tenant-a', 'prop-2',  'Alquiler', 'Activo', '2026-03-01', '2028-03-01', 150000.00, 'ICL', 'Semestral',  now()),
  ('con-b1', 'tenant-b', 'prop-b1', 'Alquiler', 'Activo', '2026-02-01', '2028-02-01',  90000.00, 'IPC', 'Trimestral', now());

INSERT INTO "contract_persons" ("id", "tenantId", "contractId", "personId", "role") VALUES
  ('cp-1',  'tenant-a', 'con-1',  'p01', 'Propietario'),
  ('cp-2',  'tenant-a', 'con-1',  'p07', 'Inquilino'),
  ('cp-3',  'tenant-a', 'con-1',  'p09', 'Garante'),
  ('cp-4',  'tenant-a', 'con-2',  'p05', 'Propietario'),
  ('cp-5',  'tenant-a', 'con-2',  'p08', 'Inquilino'),
  ('cp-6',  'tenant-a', 'con-2',  'p10', 'Garante'),
  ('cp-b1', 'tenant-b', 'con-b1', 'pb1', 'Propietario'),
  ('cp-b2', 'tenant-b', 'con-b1', 'pb2', 'Inquilino');

-- Propietarios con la propiedad guardada en la asignación de rol (forma vieja).
UPDATE "person_role_assignments" SET "propertyId" = 'prop-1'  WHERE "id" = 'r01';
UPDATE "person_role_assignments" SET "propertyId" = 'prop-2'  WHERE "id" = 'r05';
UPDATE "person_role_assignments" SET "propertyId" = 'prop-b1' WHERE "id" = 'rb1';

-- con-3: tres propietarios (el reparto en partes iguales no cierra en centésimas);
-- con-4: un borrador sin propietario.
INSERT INTO "contracts" ("id", "tenantId", "propertyId", "contractType", "status", "startDate", "endDate", "rentAmount", "adjustmentType", "adjustmentPeriod", "updatedAt") VALUES
  ('con-3', 'tenant-a', 'prop-3', 'Alquiler', 'Activo',   '2026-05-01', '2028-05-01', 120000.00, 'IPC', 'Trimestral', now()),
  ('con-4', 'tenant-a', 'prop-3', 'Alquiler', 'Borrador', '2027-01-01', '2029-01-01',  80000.00, 'IPC', 'Trimestral', now());

INSERT INTO "contract_persons" ("id", "tenantId", "contractId", "personId", "role") VALUES
  ('cp-7',  'tenant-a', 'con-3', 'p02', 'Propietario'),
  ('cp-8',  'tenant-a', 'con-3', 'p03', 'Propietario'),
  ('cp-9',  'tenant-a', 'con-3', 'p04', 'Propietario'),
  ('cp-10', 'tenant-a', 'con-3', 'p07', 'Inquilino'),
  ('cp-11', 'tenant-a', 'con-4', 'p08', 'Inquilino');

-- Una rendición ya generada: la clave única pasa a incluir al locador.
INSERT INTO "owner_rendiciones" ("id", "tenantId", "contractId", "ownerId", "period", "rentCollected", "commissionAmount", "adminFeeAmount", "deductionTotal", "netDeposit", "updatedAt") VALUES
  ('rnd-1', 'tenant-a', 'con-1', 'p01', '2026-03-01', 100000.00, 5000.00, 0.00, 0.00, 95000.00, now());

INSERT INTO "liquidaciones" ("id", "tenantId", "contractId", "period", "dueDate", "subtotal", "total", "updatedAt") VALUES
  ('liq-1',  'tenant-a', 'con-1',  '2026-03-01', '2026-03-10', 100000.00, 100000.00, now()),
  ('liq-2',  'tenant-a', 'con-2',  '2026-03-01', '2026-03-10', 150000.00, 150000.00, now()),
  ('liq-b1', 'tenant-b', 'con-b1', '2026-03-01', '2026-03-10',  90000.00,  90000.00, now());

INSERT INTO "liquidacion_line_items" ("id", "tenantId", "liquidacionId", "type", "description", "amount") VALUES
  ('li-1',  'tenant-a', 'liq-1',  'Alquiler', 'Alquiler marzo', 100000.00),
  ('li-2',  'tenant-a', 'liq-2',  'Alquiler', 'Alquiler marzo', 150000.00),
  ('li-b1', 'tenant-b', 'liq-b1', 'Alquiler', 'Alquiler marzo',  90000.00),
  ('li-3',  'tenant-a', 'liq-2',  'Extra',     'Reparación a cargo del inquilino', 8000.00),
  ('li-4',  'tenant-a', 'liq-2',  'Multa',     'Punitorio 3 días de mora',          1500.00),
  ('li-5',  'tenant-a', 'liq-2',  'Descuento', 'Bonificación',                      5000.00),
  ('li-6',  'tenant-a', 'liq-2',  'Ajuste',    'Ajuste por índice',                 4000.00);

INSERT INTO "payments" ("id", "tenantId", "liquidacionId", "amount", "method", "paidAt") VALUES
  ('pay-1', 'tenant-a', 'liq-1', 100000.00, 'Transferencia', '2026-03-05'),
  ('pay-2', 'tenant-a', 'liq-2',  50000.00, 'Efectivo',      '2026-03-06');

INSERT INTO "arca_issuers" ("id", "tenantId", "cuit", "businessName", "fiscalCondition", "updatedAt") VALUES
  ('iss-a', 'tenant-a', '20000000011', 'Persona Uno', 'Monotributista', now());

INSERT INTO "comprobantes" ("id", "tenantId", "issuerId", "paymentId", "type", "cbteTipo", "puntoDeVenta", "numero", "docTipo", "docNro", "receptorName", "receptorFiscalCondition", "impTotal", "impNeto", "impIva", "impExento", "currency", "cae", "caeFchVto", "emittedAt") VALUES
  ('cmp-1', 'tenant-a', 'iss-a', 'pay-1', 'FacturaC', 11, 1, 1, 96, '00000007', 'Persona Siete', 'ConsumidorFinal', 100000.00, 100000.00, 0, 0, 'ARS', '00000000000000', '2026-04-01', '2026-03-05');

-- Un ajuste ya aplicado de con-2: su alquiler inicial era 120000.
INSERT INTO "contract_adjustments" ("id", "tenantId", "contractId", "periodNumber", "adjustmentDate", "previousAmount", "newAmount", "percentage", "calculatedAt", "appliedAt") VALUES
  ('adj-1', 'tenant-a', 'con-2', 1, '2026-09-01', 120000.00, 150000.00, 25.0000, '2026-09-01', '2026-09-01');

-- Servicios de las propiedades (antes de las boletas): dos de la inmobiliaria A y uno de la B.
INSERT INTO "services" ("id", "tenantId", "propertyId", "serviceType", "providerName", "amount", "dueDay", "updatedAt") VALUES
  ('svc-1',  'tenant-a', 'prop-1',  'Electricidad', 'Ente de prueba 1', 18000.00, 10, now()),
  ('svc-2',  'tenant-a', 'prop-1',  'Municipal',    'Ente de prueba 2',  9000.00, 15, now()),
  ('svc-b1', 'tenant-b', 'prop-b1', 'Gas',          'Ente de prueba 3',  7000.00, 12, now());

-- Incidencias: "costPayer" era texto libre; cada valor ejercita una rama del mapeo de la migración.
INSERT INTO "tickets" ("id", "tenantId", "propertyId", "title", "status", "priority", "costPayer", "providerNotes", "updatedAt") VALUES
  ('tkt-1', 'tenant-a', 'prop-1', 'Pérdida en la cocina',  'Abierto',  'Media', 'Inquilino',     NULL,          now()),
  ('tkt-2', 'tenant-a', 'prop-1', 'Humedad en el baño',    'Resuelto', 'Alta',  '  Propietario ', 'Nota previa', now()),
  ('tkt-3', 'tenant-a', 'prop-1', 'Portero eléctrico',     'Cerrado',  'Baja',  'DUEÑO',         NULL,          now()),
  ('tkt-4', 'tenant-a', 'prop-1', 'Cerradura',             'Abierto',  'Media', 'Agencia',       NULL,          now()),
  ('tkt-5', 'tenant-a', 'prop-1', 'Pintura del palier',    'Abierto',  'Baja',  'mitad y mitad', NULL,          now()),
  ('tkt-6', 'tenant-a', 'prop-1', 'Timbre',                'Abierto',  'Baja',  NULL,            NULL,          now()),
  ('tkt-7', 'tenant-a', 'prop-1', 'Persiana',              'Abierto',  'Baja',  '',              NULL,          now());

-- Quién abrió el reclamo: uno desde el portal (persona, sin usuario) y uno el personal (usuario). La
-- migración que agrega la visibilidad deja visible el primero e interno el segundo; los anteriores,
-- que no tienen creador, quedan internos.
INSERT INTO "tickets" ("id", "tenantId", "propertyId", "title", "status", "priority", "createdByPersonId", "createdByUserId", "updatedAt") VALUES
  ('tkt-8', 'tenant-a', 'prop-1', 'Reclamo abierto desde el portal', 'Abierto', 'Media', 'p01', NULL,     now()),
  ('tkt-9', 'tenant-a', 'prop-1', 'Reclamo cargado por el personal', 'Abierto', 'Media', NULL,  'user-a', now());

-- Comentarios de un reclamo: uno del personal (userId), uno del inquilino (personId) y uno
-- huérfano (ni usuario ni persona: p. ej. la persona se borró). La migración que agrega la
-- marca de nota interna deja interno lo del personal y lo huérfano, y visible lo del inquilino.
INSERT INTO "ticket_comments" ("id", "tenantId", "ticketId", "userId", "personId", "content", "updatedAt") VALUES
  ('tcm-1', 'tenant-a', 'tkt-1', 'user-a', NULL,  'Comentario del personal',  now()),
  ('tcm-2', 'tenant-a', 'tkt-1', NULL,     'p01', 'Comentario del inquilino', now()),
  ('tcm-3', 'tenant-a', 'tkt-1', NULL,     NULL,  'Comentario huérfano',      now());

COMMIT;

-- Depósitos declarados en el contrato (columnas heredadas): uno en pesos con moneda,
-- uno en dólares y uno sin moneda (toma la del alquiler).
UPDATE "contracts" SET "depositAmount" = 100000.00, "depositCurrency" = 'ARS' WHERE "id" = 'con-1';
UPDATE "contracts" SET "depositAmount" = 1500.00, "depositCurrency" = 'USD' WHERE "id" = 'con-2';
UPDATE "contracts" SET "depositAmount" = 120000.00 WHERE "id" = 'con-3';
