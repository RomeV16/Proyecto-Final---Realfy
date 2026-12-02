-- Décima semilla: tokens de renovación en claro del personal y del portal (vigente, revocado y vencido de cada uno), para
-- ensayar que se hashean en el lugar y que la sesión abierta sigue sirviendo. Todo es inventado. El nombre la deja última
-- entre las semillas: su ancla no puede ir hacia atrás. Los usuarios y las personas son los de seed.sql.
-- esquema: 20261202005006_datos_personales_cifrados

BEGIN;
INSERT INTO "refresh_tokens" ("id", "token", "userId", "expiresAt", "isRevoked") VALUES
  ('rt-st-vigente',  '3f2a6c1e-8b4d-4f6a-9c2e-5d7b1a0e4c11', 'user-a', '2099-01-01 00:00:00', false),
  ('rt-st-revocado', '9d1b7e52-0c3a-4a8f-b6d4-2e8f5c7a9b22', 'user-a', '2099-01-01 00:00:00', true),
  ('rt-st-vencido',  'c4e8a0b3-6d1f-4e29-8a7b-1f3d9e5c6a33', 'user-a', '2020-01-01 00:00:00', false);

INSERT INTO "portal_refresh_tokens" ("id", "token", "personId", "tenantId", "expiresAt", "isRevoked") VALUES
  ('rt-pt-vigente',  '7a5c3e91-2b4d-4c6e-9f08-d1a2b3c4e544', 'p13', 'tenant-a', '2099-01-01 00:00:00', false),
  ('rt-pt-revocado', 'e0f1a2b3-c4d5-4e6f-8a9b-0c1d2e3f4a55', 'p13', 'tenant-a', '2099-01-01 00:00:00', true),
  ('rt-pt-vencido',  '1b2c3d4e-5f6a-4b7c-8d9e-a0b1c2d3e466', 'p13', 'tenant-a', '2020-01-01 00:00:00', false);
COMMIT;
