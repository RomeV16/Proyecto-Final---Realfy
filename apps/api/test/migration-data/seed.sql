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
-- bancarios (y 7 más dadas de baja o activas para la eliminación lógica), 3 propiedades
-- (y 2 dadas de baja), interesados, registros de auditoría, 4 contratos con partes y garantes (uno con tres propietarios, uno sin propietario), liquidaciones,
-- pagos y un comprobante. Inmobiliaria B (tenant-b): lo mínimo para comprobar
-- que ninguna migración mezcla datos entre inmobiliarias.
--
-- Si cambia la forma de los datos, actualizar también checks/*.sql, que
-- verifican los conteos de este archivo.

BEGIN;

INSERT INTO "tenants" ("id", "name", "slug", "cuit", "province", "updatedAt") VALUES
  ('tenant-a', 'Inmobiliaria Ficticia A', 'inmobiliaria-ficticia-a', '30000000001', 'Ciudad de prueba', now()),
  ('tenant-b', 'Inmobiliaria Ficticia B', NULL, '00-12345678-0', 'Ciudad de prueba', now());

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
  ('iss-a', 'tenant-a', '20000000011', 'Persona Uno', 'Monotributista', now()),
  ('iss-b', 'tenant-b', '20000000022', 'Persona Dos', 'ResponsableInscripto', now());

-- Certificados: la inmobiliaria A trabaja en homologación y la B en producción (claves cifradas ficticias).
INSERT INTO "arca_certificates" ("id", "tenantId", "commonName", "notBefore", "notAfter", "isProduction", "certEncrypted", "keyEncrypted", "dekWrapped", "updatedAt") VALUES
  ('cert-a', 'tenant-a', 'ficticio-a', '2026-01-01', '2027-01-01', false, '\x00', '\x00', '\x00', now()),
  ('cert-b', 'tenant-b', 'ficticio-b', '2026-01-01', '2027-01-01', true,  '\x00', '\x00', '\x00', now());

INSERT INTO "comprobantes" ("id", "tenantId", "issuerId", "paymentId", "type", "cbteTipo", "puntoDeVenta", "numero", "docTipo", "docNro", "receptorName", "receptorFiscalCondition", "impTotal", "impNeto", "impIva", "impExento", "currency", "cae", "caeFchVto", "emittedAt") VALUES
  ('cmp-1', 'tenant-a', 'iss-a', 'pay-1', 'FacturaC', 11, 1, 1, 96, '00000007', 'Persona Siete', 'ConsumidorFinal', 100000.00, 100000.00, 0, 0, 'ARS', '00000000000000', '2026-04-01', '2026-03-05'),
  ('cmp-b1', 'tenant-b', 'iss-b', NULL, 'FacturaC', 11, 1, 1, 96, '00000008', 'Persona Ocho', 'ConsumidorFinal', 1000.00, 1000.00, 0, 0, 'ARS', '12345678901234', '2026-04-01', '2026-04-01 01:30:00'),
  ('cmp-b2', 'tenant-b', 'iss-b', NULL, 'FacturaC', 11, 1, 2, 96, '00000009', 'Persona Nueve', 'ConsumidorFinal', 2000.00, 2000.00, 0, 0, 'ARS', '70000000000001', '2026-04-01', '2026-04-02 12:00:00');

-- Un libro IVA ya generado (anterior al libro por emisor).
INSERT INTO "libro_iva_exports" ("id", "tenantId", "period", "rowCount", "s3Key", "fileUrl", "generatedAt") VALUES
  ('lib-1', 'tenant-a', '2026-03', 1, 'fiscal/tenant-a/libro-iva-ventas/2026-03.xlsx', '', '2026-04-01');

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

-- Bajas lógicas con `isActive = false`, antes de `deletedAt`. Lo eliminado lo decide el estado
-- actual; la auditoría solo da la fecha y el autor. En los registros viejos, el DELETE de una
-- parte (un rol, un documento, una foto) quedó anotado con el id del padre.
--   p11: eliminada, con su DELETE y uno anterior de una parte (se toma el más reciente).
--   p12: eliminada sin auditoría (toma updatedAt); la otra inmobiliaria tiene un DELETE con el
--        mismo id, que no cuenta.
--   p13: activa con el DELETE de una parte suya: sigue viva.
--   p14: unida con p01 (registro persons.merge), con un DELETE anterior de una parte.
--   p15: eliminada, con un interesado activo (cae con ella) y uno ya eliminado.
--   p16: proveedor pausado con la persona activa: sigue viva.
--   p17: unida con una persona de otra inmobiliaria: no se toma el destino.
--   p18: eliminada sin DELETE propio, con el DELETE de una parte quitada después de la baja
--        (posterior a su última modificación): la fecha es updatedAt, no la de la parte.
-- `createdAt` va fijo: la fecha de la eliminación nunca puede quedar antes de la creación.
INSERT INTO "persons" ("id", "firstName", "lastName", "isActive", "cuit", "notes", "tenantId", "createdAt", "updatedAt") VALUES
  ('p11', 'Persona', 'Once',      false, NULL,          NULL,                             'tenant-a', '2026-01-10 09:00:00', '2026-06-10 09:00:00'),
  ('p12', 'Persona', 'Doce',      false, NULL,          NULL,                             'tenant-a', '2026-01-10 09:00:00', '2026-06-15 12:00:00'),
  ('p13', 'Persona', 'Trece',     true,  '20000000131', NULL,                             'tenant-a', '2026-01-10 09:00:00', '2026-06-20 08:00:00'),
  ('p14', 'Persona', 'Catorce',   false, NULL,          'Unida con Uno, Persona (p01)',   'tenant-a', '2026-01-10 09:00:00', '2026-07-01 10:00:00'),
  ('p15', 'Persona', 'Quince',    false, NULL,          NULL,                             'tenant-a', '2026-01-10 09:00:00', '2026-08-01 16:30:00'),
  ('p16', 'Persona', 'Dieciséis', true,  NULL,          NULL,                             'tenant-a', '2026-01-10 09:00:00', '2026-08-02 11:00:00'),
  ('p17', 'Persona', 'Diecisiete', false, NULL,         'Unida con B Uno, Persona (pb1)', 'tenant-a', '2026-01-10 09:00:00', '2026-08-03 11:00:00'),
  ('p18', 'Persona', 'Dieciocho', false, NULL,          NULL,                             'tenant-a', '2026-01-10 09:00:00', '2026-08-04 09:00:00');

INSERT INTO "provider_profiles" ("id", "personId", "tenantId", "rubros", "coverageZones", "isActive", "updatedAt") VALUES
  ('prv-16', 'p16', 'tenant-a', ARRAY['Plomería'], ARRAY['Ciudad de prueba'], false, '2026-08-02 11:00:00');

-- prop-4: eliminada con su DELETE; prop-5: eliminada sin auditoría. prop-1 (activa) tiene el
-- DELETE de una foto anotado con su id y sigue viva.
INSERT INTO "properties" ("id", "title", "type", "isActive", "tenantId", "createdAt", "updatedAt") VALUES
  ('prop-4', 'Local eliminado', 'Local', false, 'tenant-a', '2026-01-10 09:00:00', '2026-05-10 10:00:00'),
  ('prop-5', 'Casa eliminada',  'Casa',  false, 'tenant-a', '2026-01-10 09:00:00', '2026-05-20 10:00:00');

INSERT INTO "pipelines" ("id", "tenantId", "type", "name", "updatedAt") VALUES
  ('pl-a', 'tenant-a', 'Alquiler', 'Embudo de alquiler', now());
INSERT INTO "pipeline_stages" ("id", "pipelineId", "name", "sortOrder", "isDefault", "updatedAt") VALUES
  ('st-a1', 'pl-a', 'Nuevo', 1, true, now());

-- lead-1: abierto de p15 (eliminada): cae con ella. lead-2: de p15, eliminado antes, con su DELETE.
-- lead-3: activo de una persona activa. lead-4: eliminado sin auditoría, de una persona activa.
-- lead-5: convertido de p15: es historia del embudo y sigue vivo.
INSERT INTO "leads" ("id", "tenantId", "personId", "pipelineId", "currentStageId", "source", "status", "isActive", "createdAt", "updatedAt") VALUES
  ('lead-1', 'tenant-a', 'p15', 'pl-a', 'st-a1', 'WebInquiry', 'Nuevo',      true,  '2026-02-01 10:00:00', '2026-07-20 10:00:00'),
  ('lead-2', 'tenant-a', 'p15', 'pl-a', 'st-a1', 'PhoneCall',  'Nuevo',      false, '2026-02-01 10:00:00', '2026-07-16 10:00:00'),
  ('lead-3', 'tenant-a', 'p07', 'pl-a', 'st-a1', 'WebInquiry', 'Nuevo',      true,  '2026-02-01 10:00:00', '2026-07-21 10:00:00'),
  ('lead-4', 'tenant-a', 'p08', 'pl-a', 'st-a1', 'Email',      'Nuevo',      false, '2026-02-01 10:00:00', '2026-07-22 10:00:00'),
  ('lead-5', 'tenant-a', 'p15', 'pl-a', 'st-a1', 'WalkIn',     'Convertido', true,  '2026-02-01 10:00:00', '2026-07-23 10:00:00');

INSERT INTO "audit_logs" ("id", "tenantId", "userId", "action", "entity", "entityId", "changes", "createdAt") VALUES
  ('aud-1',  'tenant-a', 'user-a', 'DELETE', 'Person',    'p11',    NULL, '2026-05-01 10:00:00'),
  ('aud-2',  'tenant-a', 'user-a', 'DELETE', 'Person',    'p11',    NULL, '2026-06-01 10:00:00'),
  ('aud-3',  'tenant-b', 'user-b', 'DELETE', 'Person',    'p12',    NULL, '2026-09-01 10:00:00'),
  ('aud-4',  'tenant-a', 'user-a', 'DELETE', 'Person',    'p13',    NULL, '2026-06-20 08:00:00'),
  ('aud-5',  'tenant-a', 'user-a', 'DELETE', 'Person',    'p14',    NULL, '2026-06-25 10:00:00'),
  ('aud-6',  'tenant-a', 'user-a', 'UPDATE', 'Person',    'p14',
     '{"operation": "persons.merge", "before": {"id": "p14", "isActive": true}, "after": {"isActive": false, "cuit": null, "mergedInto": "p01"}}',
     '2026-07-01 10:00:00'),
  ('aud-7',  'tenant-a', 'user-a', 'UPDATE', 'Person',    'p01',
     '{"operation": "persons.merge", "mergedIds": ["p14"], "before": {"id": "p01"}, "after": {"id": "p01"}}',
     '2026-07-01 10:00:00'),
  ('aud-8',  'tenant-a', 'user-a', 'UPDATE', 'Person',    'p17',
     '{"operation": "persons.merge", "after": {"isActive": false, "cuit": null, "mergedInto": "pb1"}}',
     '2026-08-03 11:00:00'),
  ('aud-9',  'tenant-a', 'user-a', 'DELETE', 'Lead',      'lead-2', NULL, '2026-07-15 09:00:00'),
  ('aud-10', 'tenant-a', 'user-a', 'DELETE', 'Propertie', 'prop-4', NULL, '2026-05-05 10:00:00'),
  ('aud-11', 'tenant-a', 'user-a', 'DELETE', 'Propertie', 'prop-1', NULL, '2026-05-06 10:00:00'),
  ('aud-12', 'tenant-a', 'user-a', 'DELETE', 'Person',    'p18',    NULL, '2026-08-20 10:00:00');

COMMIT;

-- Depósitos declarados en el contrato (columnas heredadas): uno en pesos con moneda,
-- uno en dólares y uno sin moneda (toma la del alquiler).
UPDATE "contracts" SET "depositAmount" = 100000.00, "depositCurrency" = 'ARS' WHERE "id" = 'con-1';
UPDATE "contracts" SET "depositAmount" = 1500.00, "depositCurrency" = 'USD' WHERE "id" = 'con-2';
UPDATE "contracts" SET "depositAmount" = 120000.00 WHERE "id" = 'con-3';

-- Baja en cascada de personas eliminadas: perfiles de proveedor y credenciales del portal.
--   p12 y p18 (eliminadas): perfil vivo y credencial activa con una sesión.
--   p13 (viva): credencial activa con una sesión; no cambia.
INSERT INTO "provider_profiles" ("id", "personId", "tenantId", "rubros", "coverageZones", "isActive", "updatedAt") VALUES
  ('prv-12', 'p12', 'tenant-a', ARRAY['Gas'], ARRAY['Ciudad de prueba'], true,  '2026-06-15 12:00:00'),
  ('prv-18', 'p18', 'tenant-a', ARRAY['Pintura'], ARRAY['Ciudad de prueba'], false, '2026-08-04 09:00:00');
INSERT INTO "inquilino_credentials" ("id", "personId", "tenantId", "passwordHash", "isActive", "updatedAt") VALUES
  ('cred-12', 'p12', 'tenant-a', 'hash-inventado', true, '2026-06-15 12:00:00'),
  ('cred-18', 'p18', 'tenant-a', 'hash-inventado', true, '2026-08-04 09:00:00'),
  ('cred-13', 'p13', 'tenant-a', 'hash-inventado', true, '2026-06-20 08:00:00');
INSERT INTO "portal_refresh_tokens" ("id", "token", "personId", "tenantId", "expiresAt") VALUES
  ('rt-12', 'token-inventado-12', 'p12', 'tenant-a', '2027-01-01 00:00:00'),
  ('rt-13', 'token-inventado-13', 'p13', 'tenant-a', '2027-01-01 00:00:00');
--   Invitaciones: la de p12 (eliminada) está pendiente y vigente: vence; la de p13 (viva) no cambia; la de p18, ya
--   aceptada, tampoco.
INSERT INTO "portal_invitations" ("id", "personId", "tenantId", "invitedByUserId", "token", "expiresAt", "acceptedAt") VALUES
  ('inv-12', 'p12', 'tenant-a', 'user-a', 'invitacion-inventada-12', '2099-01-01 00:00:00', NULL),
  ('inv-13', 'p13', 'tenant-a', 'user-a', 'invitacion-inventada-13', '2099-01-01 00:00:00', NULL),
  ('inv-18', 'p18', 'tenant-a', 'user-a', 'invitacion-inventada-18', '2099-01-01 00:00:00', '2026-07-01 10:00:00');

-- Plantillas y envíos programados, para su eliminación lógica (verificación 59): el mismo nombre de plantilla en
-- las dos inmobiliarias, una plantilla de contrato y una de correo pausadas, y un envío pausado.
INSERT INTO "contract_templates" ("id", "tenantId", "name", "contractType", "body", "variables", "isDefault", "isActive", "updatedAt") VALUES
  ('ct-a1', 'tenant-a', 'Locación vivienda', 'Alquiler', 'Texto inventado {{inmobiliaria.nombre}}', ARRAY['inmobiliaria.nombre'], true, true, '2026-07-10 10:00:00'),
  ('ct-a2', 'tenant-a', 'Comodato', 'Alquiler', 'Texto inventado', ARRAY[]::TEXT[], false, false, '2026-07-11 10:00:00'),
  ('ct-b1', 'tenant-b', 'Locación vivienda', 'Alquiler', 'Texto inventado', ARRAY[]::TEXT[], true, true, '2026-07-12 10:00:00');
INSERT INTO "email_templates" ("id", "tenantId", "name", "subject", "body", "variables", "isActive", "updatedAt") VALUES
  ('et-a1', 'tenant-a', 'Bienvenida', 'Hola {{nombre}}', 'Cuerpo inventado', ARRAY['nombre'], true, '2026-08-10 10:00:00'),
  ('et-a2', 'tenant-a', 'Seguimiento', 'Asunto inventado', 'Cuerpo inventado', ARRAY[]::TEXT[], false, '2026-08-11 10:00:00');
INSERT INTO "report_schedules" ("id", "tenantId", "reportType", "frequency", "recipients", "format", "isActive", "nextRunAt", "updatedAt") VALUES
  ('rs-a1', 'tenant-a', 'cashFlow', 'daily', ARRAY['caja@ficticia.test'], 'excel', true, '2026-09-01 12:00:00', '2026-08-20 10:00:00'),
  ('rs-a2', 'tenant-a', 'cashFlow', 'weekly', ARRAY['pausa@ficticia.test'], 'pdf', false, '2026-09-07 12:00:00', '2026-08-21 10:00:00');

-- Embudos y etapas, para su eliminación lógica (verificación 64): un embudo pausado en la otra inmobiliaria, con dos
-- etapas, y una segunda etapa en el de tenant-a.
INSERT INTO "pipelines" ("id", "tenantId", "type", "name", "isActive", "updatedAt") VALUES
  ('pl-b', 'tenant-b', 'Venta', 'Embudo de venta', false, '2026-07-15 10:00:00');
INSERT INTO "pipeline_stages" ("id", "pipelineId", "name", "sortOrder", "isDefault", "updatedAt") VALUES
  ('st-a2', 'pl-a', 'En visita', 2, false, '2026-07-15 10:00:00'),
  ('st-b1', 'pl-b', 'Nuevo', 0, true, '2026-07-15 10:00:00'),
  ('st-b2', 'pl-b', 'Oferta', 1, false, '2026-07-15 10:00:00');

-- Índices, para su eliminación lógica (verificación 62): un valor del sistema y uno propio de tenant-a para el mismo
-- período (el propio tapa al del sistema), y uno propio de tenant-b. Ninguno estimado (verificación 05).
INSERT INTO "index_data" ("id", "tenantId", "indexType", "period", "value", "source") VALUES
  ('ix-sys', '__system__', 'IPC', '2026-05-01 00:00:00', 2.100000, 'INDEC'),
  ('ix-a1', 'tenant-a', 'IPC', '2026-05-01 00:00:00', 2.700000, 'Carga manual'),
  ('ix-b1', 'tenant-b', 'ICL', '2026-05-15 00:00:00', 25.123456, NULL);

-- Emisores dados de baja, para la eliminación lógica de ARCA (verificación 63): iss-a2 con su DELETE en la auditoría
-- (y uno anterior a su alta, que no cuenta), iss-a3 sin auditoría; y un punto de venta vivo de iss-a. iss-a, iss-b y
-- los certificados de arriba siguen vivos.
INSERT INTO "arca_issuers" ("id", "tenantId", "cuit", "businessName", "fiscalCondition", "isActive", "createdAt", "updatedAt") VALUES
  ('iss-a2', 'tenant-a', '20000000033', 'Persona Tres', 'Monotributista', false, '2026-06-01 10:00:00', '2026-07-01 10:00:00'),
  ('iss-a3', 'tenant-a', '20000000044', 'Persona Cuatro', 'Monotributista', false, '2026-06-01 10:00:00', '2026-08-10 10:00:00');
INSERT INTO "arca_puntos_de_venta" ("id", "tenantId", "issuerId", "number", "updatedAt") VALUES
  ('pdv-a1', 'tenant-a', 'iss-a', 1, '2026-06-01 10:00:00');
INSERT INTO "audit_logs" ("id", "tenantId", "userId", "action", "entity", "entityId", "changes", "createdAt") VALUES
  ('aud-iss-1', 'tenant-a', 'user-a', 'DELETE', 'Comprobante', 'iss-a2', NULL, '2026-05-01 10:00:00'),
  ('aud-iss-2', 'tenant-a', 'user-a', 'DELETE', 'Comprobante', 'iss-a2', NULL, '2026-06-20 10:00:00');

-- Servicios y categorías dados de baja antes de separar pausa y eliminación (verificación 67): svc-2 apagado por
-- DELETE (con su auditoría) y una categoría apagada; todos tienen que quedar vivos y pausados.
UPDATE "services" SET "isActive" = false WHERE "id" = 'svc-2';
INSERT INTO "ticket_categories" ("id", "tenantId", "name", "isActive", "sortOrder", "updatedAt") VALUES
  ('tc-a1', 'tenant-a', 'Plomería', true, 1, '2026-07-01 10:00:00'),
  ('tc-a2', 'tenant-a', 'Electricidad', false, 2, '2026-07-02 10:00:00'),
  ('tc-b1', 'tenant-b', 'Electricidad', true, 1, '2026-07-03 10:00:00');
INSERT INTO "audit_logs" ("id", "tenantId", "userId", "action", "entity", "entityId", "changes", "createdAt") VALUES
  ('aud-svc-2', 'tenant-a', 'user-a', 'DELETE', 'Service', 'svc-2', NULL, '2026-07-05 10:00:00');

-- Cuentas bancarias y un poder, para su eliminación lógica (verificación 68): dos cuentas en pesos de p01 (una
-- predeterminada), una en dólares de p05 y una de pb1 en la otra inmobiliaria; un poder de cobro de p01 a p09.
INSERT INTO "person_bank_accounts" ("id", "tenantId", "personId", "currency", "bankName", "cbu", "alias", "isDefault", "updatedAt") VALUES
  ('ba-1', 'tenant-a', 'p01', 'ARS', 'Banco Ficticio', '0000000000000000000001', 'alias.uno', true, '2026-07-15 10:00:00'),
  ('ba-2', 'tenant-a', 'p01', 'ARS', 'Banco Ejemplo', '0000000000000000000011', NULL, false, '2026-07-15 10:00:00'),
  ('ba-3', 'tenant-a', 'p05', 'USD', NULL, NULL, 'alias.cinco.usd', true, '2026-07-15 10:00:00'),
  ('ba-b1', 'tenant-b', 'pb1', 'ARS', 'Banco Ficticio', '0000000000000000000101', 'alias.b.uno', true, '2026-07-15 10:00:00');
INSERT INTO "powers_of_attorney" ("id", "tenantId", "principalId", "agentId", "scopes", "validFrom", "updatedAt") VALUES
  ('poa-1', 'tenant-a', 'p01', 'p09', ARRAY['Cobrar'], '2026-07-01 00:00:00', '2026-07-15 10:00:00');

-- Titularidades y tasaciones, para su eliminación lógica (verificación 69): una titularidad por cada asignación
-- Propietario con propiedad de arriba (como las deriva la migración de locadores), y tres tasaciones, dos de prop-1 y
-- una de prop-b1.
INSERT INTO "property_ownerships" ("id", "tenantId", "propertyId", "personId", "updatedAt") VALUES
  ('own-a1', 'tenant-a', 'prop-1',  'p01', '2026-01-10 10:00:00'),
  ('own-a2', 'tenant-a', 'prop-2',  'p05', '2026-01-10 10:00:00'),
  ('own-b1', 'tenant-b', 'prop-b1', 'pb1', '2026-01-10 10:00:00');
INSERT INTO "property_valuations" ("id", "tenantId", "propertyId", "valuationDate", "value", "currency", "method", "updatedAt") VALUES
  ('val-a1', 'tenant-a', 'prop-1', '2026-02-10 00:00:00', 90000.00, 'USD', 'Comparativo', '2026-02-10 10:00:00'),
  ('val-a2', 'tenant-a', 'prop-1', '2026-06-10 00:00:00', 120000.00, 'USD', 'Comparativo', '2026-06-10 10:00:00'),
  ('val-b1', 'tenant-b', 'prop-b1', '2026-03-05 00:00:00', 70000.00, 'USD', 'Comparativo', '2026-03-05 10:00:00');
