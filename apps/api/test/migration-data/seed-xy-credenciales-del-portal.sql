-- Novena semilla: accesos al portal con correos que chocan (mismo correo con otra escritura, activo contra inactivo), una
-- credencial sin correo y otra de una persona eliminada, e invitaciones del portal con el token en claro (vigente, repetida,
-- vencida, aceptada y de una persona eliminada), para ensayar el paso a `loginEmail` y a los enlaces de acceso. Todo es
-- inventado. El nombre la deja última entre las semillas: su ancla no puede ir hacia atrás.
-- esquema: 20261201193822_enlaces_de_acceso

BEGIN;
INSERT INTO "persons" ("id", "firstName", "lastName", "email", "isActive", "tenantId", "createdAt", "updatedAt", "deletedAt") VALUES
  ('pp-ana',      'Ana',     'Portal Uno',    'Ana.Portal@Ejemplo.Invalid', true,  'tenant-a', '2026-01-10 09:00:00', now(), NULL),
  ('pp-ana2',     'Ana',     'Portal Dos',    ' ana.portal@ejemplo.invalid ', true, 'tenant-a', '2026-01-11 09:00:00', now(), NULL),
  ('pp-inact',    'Ines',    'Inactiva',      'ines.acceso@ejemplo.invalid', true,  'tenant-a', '2026-01-10 09:00:00', now(), NULL),
  ('pp-activa',   'Ines',    'Activa',        'INES.ACCESO@ejemplo.invalid', true,  'tenant-a', '2026-01-12 09:00:00', now(), NULL),
  ('pp-sincorreo', 'Sin',    'Correo',        NULL,                         true,  'tenant-a', '2026-01-10 09:00:00', now(), NULL),
  ('pp-borrada',  'Bruno',   'Eliminado',     'bruno.borrado@ejemplo.invalid', false, 'tenant-a', '2026-01-10 09:00:00', now(), '2026-08-01 10:00:00'),
  ('pp-inv-vig',  'Vera',    'Invitada',      'Vera.Invitada@Ejemplo.Invalid', true, 'tenant-a', '2026-01-10 09:00:00', now(), NULL),
  ('pp-inv-venc', 'Vicente', 'Vencido',       'vicente@ejemplo.invalid',    true,  'tenant-a', '2026-01-10 09:00:00', now(), NULL),
  ('pp-inv-acep', 'Alma',    'Aceptada',      'alma@ejemplo.invalid',       true,  'tenant-a', '2026-01-10 09:00:00', now(), NULL),
  ('pp-inv-borr', 'Beto',    'Borrado',       'beto@ejemplo.invalid',       false, 'tenant-a', '2026-01-10 09:00:00', now(), '2026-08-02 10:00:00');

INSERT INTO "inquilino_credentials" ("id", "personId", "tenantId", "passwordHash", "isActive", "createdAt", "updatedAt") VALUES
  ('cred-pp-ana',      'pp-ana',       'tenant-a', 'hash-inventado', true,  '2026-02-01 10:00:00', now()),
  ('cred-pp-ana2',     'pp-ana2',      'tenant-a', 'hash-inventado', true,  '2026-03-01 10:00:00', now()),
  ('cred-pp-inact',    'pp-inact',     'tenant-a', 'hash-inventado', false, '2026-02-01 10:00:00', now()),
  ('cred-pp-activa',   'pp-activa',    'tenant-a', 'hash-inventado', true,  '2026-04-01 10:00:00', now()),
  ('cred-pp-sincorreo', 'pp-sincorreo', 'tenant-a', 'hash-inventado', true,  '2026-02-01 10:00:00', now()),
  ('cred-pp-borrada',  'pp-borrada',   'tenant-a', 'hash-inventado', false, '2026-02-01 10:00:00', now());

-- Invitaciones: pp-inv-vig tiene dos pendientes vigentes (queda la más nueva), pp-inv-venc una vencida, pp-inv-acep una
-- aceptada y pp-inv-borr una pendiente de una persona eliminada.
INSERT INTO "portal_invitations" ("id", "personId", "tenantId", "invitedByUserId", "token", "expiresAt", "acceptedAt", "createdAt") VALUES
  ('pinv-vig-vieja', 'pp-inv-vig',  'tenant-a', 'user-a', 'invitacion-portal-vieja-0001', '2099-01-01 00:00:00', NULL,                  '2026-11-01 10:00:00'),
  ('pinv-vig-nueva', 'pp-inv-vig',  'tenant-a', 'user-a', 'invitacion-portal-nueva-0002', '2099-01-01 00:00:00', NULL,                  '2026-11-02 10:00:00'),
  ('pinv-venc',      'pp-inv-venc', 'tenant-a', 'user-a', 'invitacion-portal-venc-0003',  '2026-01-01 00:00:00', NULL,                  '2025-12-20 10:00:00'),
  ('pinv-acep',      'pp-inv-acep', 'tenant-a', 'user-a', 'invitacion-portal-acep-0004',  '2099-01-01 00:00:00', '2026-07-01 10:00:00', '2026-06-20 10:00:00'),
  ('pinv-borr',      'pp-inv-borr', 'tenant-a', 'user-a', 'invitacion-portal-borr-0005',  '2099-01-01 00:00:00', NULL,                  '2026-07-20 10:00:00');
COMMIT;
