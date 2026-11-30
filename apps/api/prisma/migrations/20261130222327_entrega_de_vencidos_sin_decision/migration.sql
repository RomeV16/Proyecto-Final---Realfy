-- Vencidos «sin decisión»: siguen activos, sin fecha de cierre, sin fin real ni entrega (así entran todos los vencidos
-- de una cartera importada). Desde este cambio un vencido así ocupa la propiedad sin fin, como un rescindido pendiente de
-- entrega (ADR-0023). Cuando la propiedad ya tiene un contrato posterior que estuvo vigente (Activo, Vencido, Rescindido o
-- Renovado; nunca un borrador ni un archivado, que es un borrador descartado), el inquilino de hecho se fue:
-- se completa la entrega y el fin real con el menor entre su fin pactado y el día anterior al inicio de ese contrato
-- (el primero que empieza después de él), sin inventar nada más. No cambia el estado, la fecha de cierre, la ocupación de
-- la propiedad ni ninguna liquidación. Cada uno deja una fila `expired-delivery-backfill` en la auditoría con el
-- contrato posterior. Es idempotente: uno ya fechado no vuelve a entrar. Los que no tienen un contrato posterior quedan
-- sin decisión y se cierran al registrar su entrega (o en el mismo paso en que se carga el contrato siguiente).
WITH candidatos AS (
  SELECT c."id", c."tenantId", c."endDate", siguiente."id" AS "siguienteId", siguiente."startDate" AS "siguienteInicio"
  FROM "contracts" c
  JOIN LATERAL (
    SELECT o."id", o."startDate"
    FROM "contracts" o
    WHERE o."propertyId" = c."propertyId" AND o."contractType" = c."contractType" AND o."id" <> c."id"
      AND o."status" IN ('Activo', 'Vencido', 'Rescindido', 'Renovado') AND o."startDate" > c."startDate"
    ORDER BY o."startDate", o."id"
    LIMIT 1
  ) siguiente ON true
  WHERE c."status" = 'Vencido' AND c."isActive" AND c."closedAt" IS NULL
    AND c."actualEndDate" IS NULL AND c."deliveredAt" IS NULL
),
fechados AS (
  UPDATE "contracts" c
  SET "deliveredAt" = LEAST(cand."endDate", cand."siguienteInicio" - interval '1 day'),
      "actualEndDate" = LEAST(cand."endDate", cand."siguienteInicio" - interval '1 day')
  FROM candidatos cand
  WHERE c."id" = cand."id"
  RETURNING c."id", c."tenantId", c."deliveredAt", cand."siguienteId", cand."siguienteInicio"
)
INSERT INTO "audit_logs" ("id", "tenantId", "action", "entity", "entityId", "changes", "createdAt")
SELECT gen_random_uuid()::text, f."tenantId", 'UPDATE', 'Contract', f."id",
  jsonb_build_object(
    'operation', 'expired-delivery-backfill',
    'deliveredAt', to_char(f."deliveredAt", 'YYYY-MM-DD'),
    'nextContractId', f."siguienteId",
    'nextContractStart', to_char(f."siguienteInicio", 'YYYY-MM-DD'),
    'reason', 'vencido sin decisión con un contrato posterior en la propiedad: la entrega es el menor entre su fin pactado y el día anterior a ese contrato'
  ),
  now()
FROM fechados f;
