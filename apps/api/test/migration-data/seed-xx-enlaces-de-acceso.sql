-- Octava semilla: correos del equipo con mayúsculas (uno sin choque y un par que choca entre inmobiliarias), invitaciones
-- repetidas de un mismo correo escrito distinto, una revocada y mensajes en cola de esas invitaciones, para ensayar el
-- paso de las invitaciones a los enlaces de acceso. Todo es inventado. El nombre la deja última entre las semillas: su
-- ancla no puede ir hacia atrás.
-- esquema: 20261201193722_invitaciones_revocables

BEGIN;
INSERT INTO "users" ("id", "email", "passwordHash", "firstName", "lastName", "role", "tenantId", "isActive", "updatedAt") VALUES
  ('user-enl-mixto',   'Mixto.Uno@Ejemplo.Invalid', 'hash-ficticio', 'Mixto', 'Uno',   'Ventas', 'tenant-a', true, now()),
  ('user-enl-choque-a', 'Choque@Ejemplo.invalid',   'hash-ficticio', 'Choque', 'A',    'Ventas', 'tenant-a', true, now()),
  ('user-enl-choque-b', 'choque@ejemplo.invalid',   'hash-ficticio', 'Choque', 'B',    'Ventas', 'tenant-b', true, now());

INSERT INTO "user_invitations" ("id", "email", "role", "tenantId", "invitedByUserId", "token", "expiresAt", "acceptedAt", "revokedAt", "createdAt") VALUES
  ('inv-enl-vieja',   'Nueva.Persona@Ejemplo.Invalid', 'Ventas',  'tenant-a', 'user-a', 'hash-ficticio-enl-vieja',   '2099-01-01 00:00:00', NULL, NULL, '2026-11-01 10:00:00'),
  ('inv-enl-nueva',   'nueva.persona@ejemplo.invalid', 'Gerente', 'tenant-a', 'user-a', 'hash-ficticio-enl-nueva',   '2099-01-01 00:00:00', NULL, NULL, '2026-11-02 10:00:00'),
  ('inv-enl-revocada', 'revocada@ejemplo.invalid',      'Lectura', 'tenant-a', 'user-a', 'hash-ficticio-enl-revocada', '2099-01-01 00:00:00', NULL, '2026-11-03 00:00:00', '2026-11-02 11:00:00');

INSERT INTO "message_outbox" ("id", "tenantId", "channel", "to", "templateKey", "status", "statusReason", "idempotencyKey", "scheduledAt", "relatedType", "relatedId", "updatedAt") VALUES
  ('msg-enl-pendiente', 'tenant-a', 'Email', 'nueva.persona@ejemplo.invalid', 'user_invitation', 'Pending', 'MESSAGING_OFF', 'UserInvitation:inv-enl-nueva:0123456789abcdef', now(), 'UserInvitation', 'inv-enl-nueva', now()),
  ('msg-enl-enviado',   'tenant-a', 'Email', 'nueva.persona@ejemplo.invalid', 'user_invitation', 'Sent',    NULL,            'UserInvitation:inv-enl-vieja:fedcba9876543210', now() - interval '3 days', 'UserInvitation', 'inv-enl-vieja', now());
COMMIT;
