-- migracion: 20261129224300_nota_de_debito_con_el_cobro_de_su_comprobante
-- Las notas de débito sin cobro que apuntan sin ambigüedad a un comprobante con cobro quedan en ese cobro, con su fila de
-- auditoría; las demás quedan como estaban. Devuelve filas SOLO si algo salió mal.

SELECT 'nota de débito sin completar' AS problema, 'nd-completa' AS detalle
WHERE NOT EXISTS (SELECT 1 FROM "comprobantes" WHERE "id" = 'nd-completa' AND "paymentId" = 'pay-1')
UNION ALL
SELECT 'nota de débito completada sin poder', c."id"
FROM "comprobantes" c
WHERE c."id" IN ('nd-sin-cobro', 'nd-dos', 'nd-rara', 'nd-otro-ambiente') AND c."paymentId" IS NOT NULL
UNION ALL
SELECT 'nota de débito con cobro tocada', 'nd-con-cobro'
WHERE NOT EXISTS (SELECT 1 FROM "comprobantes" WHERE "id" = 'nd-con-cobro' AND "paymentId" = 'pay-2')
UNION ALL
SELECT 'auditoría del relleno', count(*)::text
FROM "audit_logs"
WHERE "changes" ->> 'operation' = 'comprobante.debit-note-payment-backfill'
HAVING count(*) <> 1 OR bool_or("entityId" <> 'nd-completa' OR "changes" ->> 'originalComprobanteId' <> 'nd-orig')
UNION ALL
-- Los originales no cambian.
SELECT 'original tocado', c."id"
FROM "comprobantes" c
WHERE (c."id" = 'nd-orig' AND c."paymentId" IS DISTINCT FROM 'pay-1') OR (c."id" = 'nd-orig-libre' AND c."paymentId" IS NOT NULL);
