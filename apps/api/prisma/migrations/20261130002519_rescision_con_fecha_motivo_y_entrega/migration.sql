-- Rescisión con fecha efectiva y motivo, y la entrega de la propiedad con su propia fecha.
ALTER TABLE "contracts" ADD COLUMN "terminationDate" TIMESTAMP(3),
ADD COLUMN "terminationReason" TEXT,
ADD COLUMN "deliveredAt" TIMESTAMP(3);

-- Contratos rescindidos antes de este cambio: quedaron sin fecha de rescisión y, si se habían prorrogado de palabra, con
-- un fin real futuro que la rescisión anterior no tocaba. La fecha solo se deduce cuando está la fila de auditoría del
-- pedido que los rescindió (la escribe ese mismo pedido, segundos después de `closedAt`): es el día de `closedAt` en
-- Buenos Aires, porque la rescisión anterior no pedía fecha y regía desde ese momento. Ese día pasa a ser la fecha de la
-- rescisión y el fin real (un fin real posterior baja a ese día y el anterior queda en la auditoría). Un contrato
-- importado ya rescindido no tiene esa fila (su `closedAt` es el fin del archivo) y no se toca. Tampoco se tocan los que
-- tienen una liquidación en borrador o en revisión desde el mes de esa fecha (saldrían por el mes entero o aprobables
-- después del fin), los que tienen una emitida de un período posterior a ella ni los que ya tenían un fin real anterior.
-- La entrega de las llaves se completa con ese mismo día solo si de hecho se entregó: la propiedad ya no figura ocupada
-- (la rescisión anterior la liberaba) o tiene otro contrato posterior; si no, queda «pendiente de entrega». La migración
-- no cambia el estado de ocupación de ninguna propiedad. El motivo no se inventa: queda vacío. Los que no se tocan se
-- listan con la consulta de `docs/despliegue.md`, y la aplicación ya topea su facturación en el día del cierre.
-- Idempotente: solo toca contratos rescindidos sin fecha de rescisión, y cada uno deja su fila en la auditoría. Una sola
-- sentencia: la actualización y la auditoría van juntas.

WITH candidatos AS (
  SELECT c."id", c."actualEndDate" AS "finAnterior",
         ((c."closedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Argentina/Buenos_Aires')::date AS dia
  FROM "contracts" c
  WHERE c."status" = 'Rescindido'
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
  SET "actualEndDate" = cand.dia::timestamp,
      "terminationDate" = cand.dia::timestamp,
      "deliveredAt" = CASE
        WHEN NOT EXISTS (
          SELECT 1 FROM "property_operations" po
          WHERE po."propertyId" = c."propertyId"
            AND ((c."contractType" = 'Alquiler' AND po."operationType" = 'Alquiler' AND po."state" = 'Alquilado')
              OR (c."contractType" = 'AlquilerTemporario' AND po."operationType" = 'Temporario' AND po."state" = 'Ocupado'))
        ) OR EXISTS (
          SELECT 1 FROM "contracts" o
          WHERE o."propertyId" = c."propertyId" AND o."id" <> c."id" AND o."contractType" = c."contractType"
            AND o."status" <> 'Borrador' AND o."startDate" > c."startDate"
        )
        THEN cand.dia::timestamp
        ELSE NULL
      END
  FROM candidatos cand
  WHERE c."id" = cand."id"
    AND c."terminationDate" IS NULL
    AND cand.dia >= c."startDate"::date
    AND (c."actualEndDate" IS NULL OR c."actualEndDate"::date > cand.dia)
    AND NOT EXISTS (
      SELECT 1 FROM "liquidaciones" l
      WHERE l."contractId" = c."id"
        AND (
          (l."status" IN ('Borrador', 'Revision') AND l."period" >= date_trunc('month', cand.dia::timestamp))
          OR (l."status" NOT IN ('Borrador', 'Revision', 'Anulada') AND l."period" > cand.dia::timestamp)
        )
    )
  RETURNING c."id", c."tenantId", cand.dia, cand."finAnterior", c."deliveredAt"
)
INSERT INTO "audit_logs" ("id", "tenantId", "action", "entity", "entityId", "changes", "createdAt")
SELECT gen_random_uuid()::text, f."tenantId", 'UPDATE', 'Contract', f."id",
  jsonb_build_object(
    'operation', 'termination-backfill',
    'terminationDate', to_char(f.dia, 'YYYY-MM-DD'),
    'previousActualEndDate', CASE WHEN f."finAnterior" IS NULL THEN NULL ELSE to_char(f."finAnterior", 'YYYY-MM-DD') END,
    'deliveredAt', CASE WHEN f."deliveredAt" IS NULL THEN NULL ELSE to_char(f."deliveredAt", 'YYYY-MM-DD') END,
    'source', 'closedAt',
    'reason', 'la rescisión anterior no guardaba la fecha: rige desde el día en que se registró'
  ),
  now()
FROM fechados f;
