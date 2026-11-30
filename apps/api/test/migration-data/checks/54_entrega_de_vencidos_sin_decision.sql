-- migracion: 20261130092943_entrega_de_vencidos_sin_decision
-- Un vencido «sin decisión» (activo, sin fecha de cierre, sin fin real ni entrega) cuya propiedad tiene un contrato
-- posterior que llegó a estar vigente (Activo, Vencido, Rescindido o Renovado; nunca un borrador ni un archivado) toma
-- como entrega y fin real el menor entre su fin pactado y el día anterior al inicio de ese contrato, con su fila de
-- auditoría. Los demás quedan como estaban; ningún estado, fecha de cierre ni
-- liquidación cambia. Devuelve filas SOLO si algo salió mal.

SELECT 'vencido sin la entrega deducida' AS problema, c."id" AS detalle
FROM "contracts" c
WHERE (c."id" = 'venc-fin-pactado' AND (c."deliveredAt" IS DISTINCT FROM '2024-06-30'::timestamp OR c."actualEndDate" IS DISTINCT FROM '2024-06-30'::timestamp))
   OR (c."id" = 'venc-dia-anterior' AND (c."deliveredAt" IS DISTINCT FROM '2025-12-31'::timestamp OR c."actualEndDate" IS DISTINCT FROM '2025-12-31'::timestamp))
UNION ALL
SELECT 'vencido completado sin poder', c."id"
FROM "contracts" c
WHERE c."id" IN ('venc-sin-posterior', 'venc-posterior-borrador', 'venc-posterior-archivado') AND (c."deliveredAt" IS NOT NULL OR c."actualEndDate" IS NOT NULL)
UNION ALL
SELECT 'vencido tocado sin ser «sin decisión»', c."id"
FROM "contracts" c
WHERE (c."id" = 'venc-con-fin-real' AND (c."deliveredAt" IS NOT NULL OR c."actualEndDate" IS DISTINCT FROM '2025-12-31'::timestamp))
   OR (c."id" = 'venc-cerrado' AND (c."deliveredAt" IS NOT NULL OR c."actualEndDate" IS NOT NULL))
UNION ALL
-- El estado y el cierre no cambian: siguen «sin decisión» a la vista, ahora con su fecha.
SELECT 'estado o cierre tocados', c."id"
FROM "contracts" c
WHERE c."id" IN ('venc-fin-pactado', 'venc-dia-anterior', 'venc-sin-posterior', 'venc-posterior-borrador', 'venc-posterior-archivado')
  AND (c."status" <> 'Vencido' OR NOT c."isActive" OR c."closedAt" IS NOT NULL)
UNION ALL
SELECT 'auditoría del relleno', count(*)::text
FROM "audit_logs"
WHERE "changes" ->> 'operation' = 'expired-delivery-backfill'
HAVING count(*) <> 2
    OR bool_or("entityId" NOT IN ('venc-fin-pactado', 'venc-dia-anterior'))
UNION ALL
SELECT 'auditoría sin el contrato posterior', a."entityId"
FROM "audit_logs" a
WHERE a."changes" ->> 'operation' = 'expired-delivery-backfill'
  AND NOT (
    (a."entityId" = 'venc-fin-pactado' AND a."changes" ->> 'nextContractId' = 'res-importado' AND a."changes" ->> 'deliveredAt' = '2024-06-30')
    OR (a."entityId" = 'venc-dia-anterior' AND a."changes" ->> 'nextContractStart' = '2026-01-01' AND a."changes" ->> 'deliveredAt' = '2025-12-31')
  );
