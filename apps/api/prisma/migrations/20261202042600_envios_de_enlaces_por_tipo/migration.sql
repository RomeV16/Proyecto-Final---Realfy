-- Los envíos de enlaces de acceso se cuentan por tipo: las invitaciones ('invite') y los pedidos públicos de contraseña
-- nueva del portal ('reset') tienen topes propios, así un pedido anónimo no agota el cupo con el que la inmobiliaria invita.
-- Aditiva: lo ya registrado queda como 'invite'.
ALTER TABLE "access_link_sends" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'invite';

CREATE INDEX "access_link_sends_tenantId_kind_createdAt_idx" ON "access_link_sends"("tenantId", "kind", "createdAt");
