-- migracion: 20261130002519_rescision_con_fecha_motivo_y_entrega
-- Los contratos rescindidos antes de que la rescisión guardara la fecha toman como fecha de la rescisión y fin real el
-- día de su cierre en Buenos Aires (un fin real posterior, de una prórroga de palabra, baja a ese día), solo con la
-- auditoría del pedido y sin liquidaciones que lo contradigan, con su fila de auditoría; la entrega se completa solo si
-- la propiedad ya no figura ocupada o tiene otro contrato posterior. Los demás quedan como estaban, ninguno recibe
-- motivo y la ocupación de las propiedades no cambia. Devuelve filas SOLO si algo salió mal.

SELECT 'rescindido sin completar' AS problema, c."id" AS detalle
FROM "contracts" c
WHERE c."id" IN ('res-ok', 'res-noche', 'res-emitida-mes', 'res-pendiente')
  AND (c."actualEndDate" IS DISTINCT FROM '2026-11-27'::timestamp OR c."terminationDate" IS DISTINCT FROM '2026-11-27'::timestamp)
UNION ALL
SELECT 'prorrogado sin bajar el fin real', 'res-prorrogado'
WHERE NOT EXISTS (
  SELECT 1 FROM "contracts"
  WHERE "id" = 'res-prorrogado' AND "actualEndDate" = '2026-10-15'::timestamp AND "terminationDate" = '2026-10-15'::timestamp
)
UNION ALL
SELECT 'rescindido completado sin poder', c."id"
FROM "contracts" c
WHERE c."id" IN ('res-borrador-posterior', 'res-borrador-mes', 'res-emitida-posterior', 'res-importado', 'res-prorrogado-sin-aud')
  AND (c."terminationDate" IS NOT NULL OR c."deliveredAt" IS NOT NULL)
UNION ALL
SELECT 'fin real tocado sin poder', c."id"
FROM "contracts" c
WHERE (c."id" = 'res-prorrogado-sin-aud' AND c."actualEndDate" IS DISTINCT FROM '2027-06-30'::timestamp)
   OR (c."id" IN ('res-borrador-posterior', 'res-borrador-mes', 'res-emitida-posterior', 'res-importado') AND c."actualEndDate" IS NOT NULL)
UNION ALL
SELECT 'rescindido con fin real tocado', 'res-con-fin'
WHERE NOT EXISTS (
  SELECT 1 FROM "contracts"
  WHERE "id" = 'res-con-fin' AND "actualEndDate" = '2026-10-15'::timestamp AND "terminationDate" IS NULL AND "deliveredAt" IS NULL
)
UNION ALL
-- La entrega: entregados de hecho (propiedad sin ocupar u otro contrato posterior) sí; con la propiedad ocupada, no.
SELECT 'entrega sin completar', c."id"
FROM "contracts" c
WHERE c."id" IN ('res-ok', 'res-noche', 'res-emitida-mes', 'res-prorrogado') AND c."deliveredAt" IS DISTINCT FROM c."terminationDate"
UNION ALL
SELECT 'entrega inventada', 'res-pendiente'
FROM "contracts" c
WHERE c."id" = 'res-pendiente' AND c."deliveredAt" IS NOT NULL
UNION ALL
-- El motivo no se inventa.
SELECT 'motivo inventado', c."id"
FROM "contracts" c
WHERE c."terminationReason" IS NOT NULL
UNION ALL
-- Ningún contrato que no estaba rescindido cambia (los vencidos «sin decisión» los fecha otra migración, con su auditoría).
SELECT 'contrato no rescindido tocado', c."id"
FROM "contracts" c
WHERE c."status" <> 'Rescindido' AND (c."terminationDate" IS NOT NULL OR c."deliveredAt" IS NOT NULL)
  AND NOT EXISTS (
    SELECT 1 FROM "audit_logs" a WHERE a."entityId" = c."id" AND a."changes" ->> 'operation' = 'expired-delivery-backfill'
  )
UNION ALL
SELECT 'auditoría del relleno', count(*)::text
FROM "audit_logs"
WHERE "changes" ->> 'operation' = 'termination-backfill'
HAVING count(*) <> 5
    OR bool_or("entityId" NOT IN ('res-ok', 'res-noche', 'res-emitida-mes', 'res-prorrogado', 'res-pendiente'))
UNION ALL
SELECT 'auditoría sin el fin anterior', 'res-prorrogado'
WHERE NOT EXISTS (
  SELECT 1 FROM "audit_logs"
  WHERE "entityId" = 'res-prorrogado' AND "changes" ->> 'operation' = 'termination-backfill'
    AND "changes" ->> 'previousActualEndDate' = '2027-06-30' AND "changes" ->> 'terminationDate' = '2026-10-15'
)
UNION ALL
-- La ocupación de las propiedades no cambia.
SELECT 'ocupación tocada', po."id"
FROM "property_operations" po
WHERE po."id" = 'op-res-2' AND po."state" <> 'Alquilado'
UNION ALL
-- Las liquidaciones no cambian.
SELECT 'liquidación tocada', l."id"
FROM "liquidaciones" l
WHERE l."id" LIKE 'liq-res-%' AND l."total" <> 90000.00;
