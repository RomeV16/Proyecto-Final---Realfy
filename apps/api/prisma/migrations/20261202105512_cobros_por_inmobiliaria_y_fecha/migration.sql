-- Índice de los cobros por inmobiliaria y fecha de cobro (DEF-724).
--
-- Los reportes de cobros (flujo de caja, rentabilidad por propiedad) leen los cobros de un rango de fechas de una
-- inmobiliaria. Con el índice por inmobiliaria solo, la base recorre todos los cobros de la inmobiliaria y descarta los
-- de fuera del rango; con este, recorre únicamente el rango. Un índice nuevo no cambia ningún dato.

-- CreateIndex
CREATE INDEX "payments_tenantId_paidAt_idx" ON "payments"("tenantId", "paidAt");
