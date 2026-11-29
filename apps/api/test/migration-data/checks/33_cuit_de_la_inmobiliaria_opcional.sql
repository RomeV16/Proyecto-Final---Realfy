-- migracion: 20261129063000_cuit_de_la_inmobiliaria_opcional
-- El CUIT de la inmobiliaria es opcional. Devuelve filas SOLO si algo salió mal.

SELECT 'tenants.cuit sigue siendo obligatorio' AS problema, 'is_nullable=NO' AS detalle
FROM information_schema.columns
WHERE table_name = 'tenants' AND column_name = 'cuit' AND is_nullable = 'NO';
