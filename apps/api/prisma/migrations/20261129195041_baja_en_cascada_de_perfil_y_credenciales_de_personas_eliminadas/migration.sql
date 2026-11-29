-- Baja en cascada del perfil de proveedor y del acceso al portal (credencial, invitaciones y sesiones) de personas eliminadas.
--
-- Eliminar una persona dejaba vivo su perfil de proveedor (sin `deletedAt`) y activa su credencial del
-- portal (`isActive = true`) con invitaciones pendientes: el acceso ya estaba bloqueado, pero el dato mentía. Desde ahora la baja de
-- la persona las arrastra; esta migración corrige las filas que ya existen. Es idempotente: solo toca
-- perfiles vivos y credenciales activas de personas eliminadas, así que correrla de nuevo no cambia nada.
-- Un perfil que ya estaba dado de baja conserva su propia fecha.

-- El perfil cae con la fecha y el autor de la baja de su persona.
UPDATE "provider_profiles" pp
SET "deletedAt" = p."deletedAt", "deletedById" = p."deletedById", "updatedAt" = now()
FROM "persons" p
WHERE pp."personId" = p."id" AND p."deletedAt" IS NOT NULL AND pp."deletedAt" IS NULL;

-- La credencial del portal queda inactiva; restaurar a la persona no la reactiva (hay que volver a invitarla).
UPDATE "inquilino_credentials" c
SET "isActive" = false, "updatedAt" = now()
FROM "persons" p
WHERE c."personId" = p."id" AND p."deletedAt" IS NOT NULL AND c."isActive" = true;

-- Sus invitaciones pendientes (sin aceptar y todavía vigentes) vencen ahora.
UPDATE "portal_invitations" i
SET "expiresAt" = now()
FROM "persons" p
WHERE i."personId" = p."id" AND p."deletedAt" IS NOT NULL AND i."acceptedAt" IS NULL AND i."expiresAt" > now();

-- Sus sesiones del portal se revocan.
UPDATE "portal_refresh_tokens" t
SET "isRevoked" = true
FROM "persons" p
WHERE t."personId" = p."id" AND p."deletedAt" IS NOT NULL AND t."isRevoked" = false;
