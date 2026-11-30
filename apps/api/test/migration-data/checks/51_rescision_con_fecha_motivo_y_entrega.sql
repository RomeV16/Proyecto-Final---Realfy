-- migracion: 20261130002519_rescision_con_fecha_motivo_y_entrega
-- Los contratos rescindidos antes de que la rescisión guardara la fecha toman como fin real el día de su cierre en
-- Buenos Aires, solo con la auditoría del pedido y sin liquidaciones que lo contradigan, con su fila de auditoría;
-- los demás quedan como estaban y ninguno recibe motivo ni entrega. Devuelve filas SOLO si algo salió mal.

SELECT 'rescindido sin completar' AS problema, c."id" AS detalle
FROM "contracts" c
WHERE c."id" IN ('res-ok', 'res-noche', 'res-emitida-mes')
  AND (c."actualEndDate" IS DISTINCT FROM '2026-11-27'::timestamp OR c."terminationDate" IS DISTINCT FROM '2026-11-27'::timestamp)
UNION ALL
SELECT 'rescindido completado sin poder', c."id"
FROM "contracts" c
WHERE c."id" IN ('res-borrador-posterior', 'res-borrador-mes', 'res-emitida-posterior', 'res-importado')
  AND (c."actualEndDate" IS NOT NULL OR c."terminationDate" IS NOT NULL)
UNION ALL
SELECT 'rescindido con fin real tocado', 'res-con-fin'
WHERE NOT EXISTS (
  SELECT 1 FROM "contracts"
  WHERE "id" = 'res-con-fin' AND "actualEndDate" = '2026-10-15'::timestamp AND "terminationDate" IS NULL
)
UNION ALL
-- El motivo no se inventa y la entrega no se deduce.
SELECT 'motivo o entrega inventados', c."id"
FROM "contracts" c
WHERE c."terminationReason" IS NOT NULL OR c."deliveredAt" IS NOT NULL
UNION ALL
-- Ningún contrato que no estaba rescindido cambia.
SELECT 'contrato no rescindido tocado', c."id"
FROM "contracts" c
WHERE c."status" <> 'Rescindido' AND c."terminationDate" IS NOT NULL
UNION ALL
SELECT 'auditoría del relleno', count(*)::text
FROM "audit_logs"
WHERE "changes" ->> 'operation' = 'termination-backfill'
HAVING count(*) <> 3
    OR bool_or("entityId" NOT IN ('res-ok', 'res-noche', 'res-emitida-mes'))
    OR bool_or("changes" ->> 'terminationDate' <> '2026-11-27')
UNION ALL
-- Las liquidaciones no cambian.
SELECT 'liquidación tocada', l."id"
FROM "liquidaciones" l
WHERE l."id" LIKE 'liq-res-%' AND l."total" <> 90000.00;
