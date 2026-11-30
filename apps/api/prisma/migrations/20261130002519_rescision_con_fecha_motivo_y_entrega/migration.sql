-- Rescisión con fecha efectiva y motivo, y la entrega de la propiedad con su propia fecha.
ALTER TABLE "contracts" ADD COLUMN "terminationDate" TIMESTAMP(3),
ADD COLUMN "terminationReason" TEXT,
ADD COLUMN "deliveredAt" TIMESTAMP(3);

-- Contratos rescindidos antes de este cambio: quedaron sin fin real ni fecha de rescisión. La fecha solo se deduce
-- cuando está la fila de auditoría del pedido que los rescindió (la escribe ese mismo pedido, segundos después de
-- `closedAt`): es el día de `closedAt` en Buenos Aires, porque la rescisión anterior no pedía fecha y regía desde ese
-- momento. Un contrato importado ya rescindido no tiene esa fila (su `closedAt` es el fin del archivo) y no se toca.
-- Tampoco se tocan los que tienen una liquidación en borrador o en revisión desde el mes de esa fecha (saldrían por el
-- mes entero o aprobables después del fin) ni los que tienen una emitida de un período posterior a ella: se listan
-- con la consulta de `docs/despliegue.md` y se resuelven a mano. El motivo no se inventa: queda vacío.
-- Idempotente: solo toca contratos rescindidos sin fin real ni fecha de rescisión, y cada uno deja su fila en la
-- auditoría. Una sola sentencia: la actualización y la auditoría van juntas.

WITH candidatos AS (
  SELECT c."id", ((c."closedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Argentina/Buenos_Aires')::date AS dia
  FROM "contracts" c
  WHERE c."status" = 'Rescindido'
    AND c."actualEndDate" IS NULL
    AND c."terminationDate" IS NULL
    AND c."closedAt" IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM "audit_logs" a
      WHERE a."entity" = 'Contract'
        AND a."entityId" = c."id"
        AND a."createdAt" >= c."closedAt"
        AND a."createdAt" < c."closedAt" + interval '10 minutes'
    )
),
fechados AS (
  UPDATE "contracts" c
  SET "actualEndDate" = cand.dia::timestamp, "terminationDate" = cand.dia::timestamp
  FROM candidatos cand
  WHERE c."id" = cand."id"
    AND c."actualEndDate" IS NULL
    AND cand.dia >= c."startDate"::date
    AND NOT EXISTS (
      SELECT 1 FROM "liquidaciones" l
      WHERE l."contractId" = c."id"
        AND (
          (l."status" IN ('Borrador', 'Revision') AND l."period" >= date_trunc('month', cand.dia::timestamp))
          OR (l."status" NOT IN ('Borrador', 'Revision', 'Anulada') AND l."period" > cand.dia::timestamp)
        )
    )
  RETURNING c."id", c."tenantId", cand.dia
)
INSERT INTO "audit_logs" ("id", "tenantId", "action", "entity", "entityId", "changes", "createdAt")
SELECT gen_random_uuid()::text, f."tenantId", 'UPDATE', 'Contract', f."id",
  jsonb_build_object(
    'operation', 'termination-backfill',
    'terminationDate', to_char(f.dia, 'YYYY-MM-DD'),
    'source', 'closedAt',
    'reason', 'la rescisión anterior no guardaba la fecha: rige desde el día en que se registró'
  ),
  now()
FROM fechados f;
