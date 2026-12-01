-- El idioma de la interfaz que cada persona eligió, guardado en su cuenta para llevarla a él al ingresar desde cualquier
-- dispositivo: las cuentas existentes quedan en español, el idioma con el que se usaba la aplicación hasta ahora.
ALTER TABLE "users" ADD COLUMN "locale" TEXT NOT NULL DEFAULT 'es';
ALTER TABLE "inquilino_credentials" ADD COLUMN "locale" TEXT NOT NULL DEFAULT 'es';
