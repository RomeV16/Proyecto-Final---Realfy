-- Los tokens de renovación de las sesiones (del personal y del portal) pasan a guardarse como su SHA-256 en hexadecimal.
--
-- Hasta ahora `refresh_tokens.token` y `portal_refresh_tokens.token` guardaban el valor en claro: una copia de la base
-- alcanzaba para abrir sesiones. Desde esta migración la aplicación hashea el valor que recibe antes de buscarlo.
-- Los tokens existentes se hashean en el lugar, así que las sesiones abiertas siguen sirviendo y nadie tiene que volver a
-- ingresar. Solo cambia el contenido de la columna: ni el tipo ni el índice único.
--
-- Es idempotente: un valor ya hasheado tiene 64 caracteres hexadecimales y no se toca (un token en claro es un UUID de 36
-- caracteres, o un valor de otra forma, y nunca cumple ese patrón). `sha256()` es nativa desde PostgreSQL 11.
-- No es reversible en los datos: con el código anterior las sesiones abiertas dejan de servir y se vuelve a ingresar.

UPDATE "refresh_tokens"
SET "token" = encode(sha256(convert_to("token", 'UTF8')), 'hex')
WHERE "token" !~ '^[0-9a-f]{64}$';

UPDATE "portal_refresh_tokens"
SET "token" = encode(sha256(convert_to("token", 'UTF8')), 'hex')
WHERE "token" !~ '^[0-9a-f]{64}$';

-- La gracia de la renovación (10 s para una segunda pestaña) se mide desde que se rotó ese mismo token y se concede una
-- sola vez: `rotatedAt` lo marca la rotación y `graceUsedAt` el uso de la gracia. Nulas en las filas existentes: un token
-- ya rotado antes del despliegue no tiene gracia (una reutilización suya revoca la familia, que es lo seguro).
ALTER TABLE "portal_refresh_tokens" ADD COLUMN IF NOT EXISTS "rotatedAt" TIMESTAMP(3);
ALTER TABLE "portal_refresh_tokens" ADD COLUMN IF NOT EXISTS "graceUsedAt" TIMESTAMP(3);
