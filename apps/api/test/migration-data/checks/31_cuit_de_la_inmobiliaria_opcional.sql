-- migracion: 20261129063000_cuit_de_la_inmobiliaria_opcional
-- El CUIT de la inmobiliaria es opcional y la migración no cambió ningún valor existente.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'tenants.cuit sigue siendo obligatorio' AS problema, 'is_nullable=NO' AS detalle
FROM information_schema.columns
WHERE table_name = 'tenants' AND column_name = 'cuit' AND is_nullable = 'NO'
UNION ALL
SELECT 'se perdió el CUIT de una inmobiliaria de la semilla', "id"
FROM "tenants"
WHERE "id" IN ('tenant-a', 'tenant-b') AND "cuit" IS NULL;
