-- Última semilla: dos personas y dos cuentas para ensayar el retiro del texto en claro de los datos personales. Una persona y
-- una cuenta traen el texto junto con su copia cifrada (inventada, sin valor real): la migración vacía el texto. La otra
-- persona y la otra cuenta solo tienen el texto en claro, como una fila que el relleno de la API todavía no cifró: en el
-- ensayo la migración lo conserva (la guarda que lo impide en un despliegue real se apaga a propósito en el ensayo). Todo es
-- inventado. El nombre la deja después de las demás: su ancla no puede ir hacia atrás.
-- esquema: 20261202025100_identidad_cifrada_unicos

BEGIN;
INSERT INTO "persons" ("id", "firstName", "lastName", "tenantId", "cuit", "dni", "cuitEnc", "dniEnc", "createdAt", "updatedAt") VALUES
  ('retiro-1', 'Retiro', 'ConCifrado', 'tenant-a', '20300004017', '30000401', '\x01', '\x02', '2026-03-01 10:00:00', now()),
  ('retiro-2', 'Retiro', 'SinCifrado', 'tenant-a', '20300004025', NULL, NULL, NULL, '2026-03-02 10:00:00', now());
INSERT INTO "person_bank_accounts" ("id", "tenantId", "personId", "currency", "cbu", "alias", "holder", "cbuEnc", "aliasEnc", "isDefault", "updatedAt") VALUES
  ('retiro-a1', 'tenant-a', 'retiro-1', 'ARS', '0000000000000000004011', 'retiro.alias.uno', 'Titular Retiro Uno', '\x03', '\x04', true, now()),
  ('retiro-a2', 'tenant-a', 'retiro-2', 'ARS', '0000000000000000004022', NULL, NULL, NULL, NULL, true, now());
COMMIT;
