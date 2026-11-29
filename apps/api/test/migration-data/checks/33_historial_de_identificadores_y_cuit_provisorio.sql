-- migracion: 20261129080000_historial_de_identificadores_respuesta_retenida_y_cuit_provisorio
-- Los identificadores actuales quedan en el historial, el CUIT provisorio del registro (`00-NNNNNNNN-0`) pasa a
-- nulo y cualquier otro se conserva, y la consulta nueva tiene la columna de respuesta retenida.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'el identificador de tenant-a no quedó en el historial' AS problema, 'tenant_slugs' AS detalle
WHERE (SELECT count(*) FROM "tenant_slugs" WHERE "tenantId" = 'tenant-a' AND "slug" = 'inmobiliaria-ficticia-a') <> 1
UNION ALL
SELECT 'una inmobiliaria sin identificador entró al historial', "tenantId"
FROM "tenant_slugs" WHERE "tenantId" = 'tenant-b'
UNION ALL
SELECT 'el CUIT provisorio de tenant-b no pasó a nulo', "cuit"
FROM "tenants" WHERE "id" = 'tenant-b' AND "cuit" IS NOT NULL
UNION ALL
SELECT 'se perdió el CUIT cargado de tenant-a', coalesce("cuit", 'NULL')
FROM "tenants" WHERE "id" = 'tenant-a' AND "cuit" IS DISTINCT FROM '30000000001'
UNION ALL
SELECT 'falta la columna replyHeldAt', 'conversations'
WHERE NOT EXISTS (
  SELECT 1 FROM information_schema.columns WHERE table_name = 'conversations' AND column_name = 'replyHeldAt'
);
