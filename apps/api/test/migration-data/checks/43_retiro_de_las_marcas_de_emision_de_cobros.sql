-- migracion: 20261129155300_retiro_de_las_marcas_de_emision_de_cobros
-- Las marcas de emisión por cobro se retiran: la tabla ya no existe y ninguna marca vigente se perdió (cada una pasó a un
-- intento sin resolver sobre el mismo cobro). Con los datos de la semilla no había ninguna marca. Devuelve filas SOLO si
-- algo salió mal.

SELECT 'la tabla de marcas sigue existiendo' AS problema, table_name::text AS detalle
FROM information_schema.tables
WHERE table_schema = current_schema() AND table_name = 'payment_invoicing_claims'
UNION ALL
SELECT 'intento heredado sin cobro', a."id"
FROM "emission_attempts" a
WHERE a."requestHash" = 'marca-heredada' AND a."paymentId" IS NULL;
