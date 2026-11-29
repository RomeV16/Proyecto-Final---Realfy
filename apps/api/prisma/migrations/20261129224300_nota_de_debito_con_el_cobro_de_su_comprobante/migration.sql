-- Notas de débito anteriores a que la nota de débito heredara el cobro de su comprobante: se completa su `paymentId` con el
-- del comprobante al que apuntan (`cbtesAsoc`), solo cuando lo señalan sin ambigüedad: un único comprobante asociado, con
-- tipo, punto de venta y número numéricos, de la misma inmobiliaria, emisor y ambiente, que tiene cobro. Las demás quedan
-- como están (`docs/despliegue.md` tiene la consulta que las lista). Idempotente: solo toca notas de débito sin cobro, y
-- cada una que completa deja su fila en la auditoría. Una sola sentencia: la actualización y la auditoría van juntas.

WITH asociadas AS (
  SELECT nd."id", nd."tenantId", nd."issuerId", nd."environment",
         nd."cbtesAsoc" -> 0 ->> 'tipo' AS tipo,
         nd."cbtesAsoc" -> 0 ->> 'ptoVta' AS pto,
         nd."cbtesAsoc" -> 0 ->> 'nro' AS nro
  FROM "comprobantes" nd
  WHERE nd."cbteTipo" IN (2, 7, 12)
    AND nd."paymentId" IS NULL
    AND jsonb_typeof(nd."cbtesAsoc") = 'array'
    AND jsonb_array_length(nd."cbtesAsoc") = 1
),
numericas AS (
  SELECT * FROM asociadas
  WHERE tipo ~ '^[0-9]{1,9}$' AND pto ~ '^[0-9]{1,9}$' AND nro ~ '^[0-9]{1,9}$'
),
candidatos AS (
  SELECT n."id", n."tenantId", o."id" AS "originalId", o."paymentId"
  FROM numericas n
  JOIN "comprobantes" o
    ON o."tenantId" = n."tenantId"
   AND o."issuerId" = n."issuerId"
   AND o."environment" = n."environment"
   AND o."cbteTipo" = n.tipo::int
   AND o."puntoDeVenta" = n.pto::int
   AND o."numero" = n.nro::int
   AND o."id" <> n."id"
  JOIN "payments" p ON p."id" = o."paymentId" AND p."tenantId" = n."tenantId"
),
unicos AS (
  SELECT c."id", c."tenantId", min(c."originalId") AS "originalId", min(c."paymentId") AS "paymentId"
  FROM candidatos c
  GROUP BY c."id", c."tenantId"
  HAVING count(*) = 1
),
completadas AS (
  UPDATE "comprobantes" nd
  SET "paymentId" = u."paymentId"
  FROM unicos u
  WHERE nd."id" = u."id" AND nd."paymentId" IS NULL
  RETURNING nd."id", nd."tenantId", u."paymentId", u."originalId"
)
INSERT INTO "audit_logs" ("id", "tenantId", "action", "entity", "entityId", "changes", "createdAt")
SELECT gen_random_uuid()::text, c."tenantId", 'UPDATE', 'Comprobante', c."id",
  jsonb_build_object(
    'operation', 'comprobante.debit-note-payment-backfill',
    'paymentId', c."paymentId",
    'originalComprobanteId', c."originalId",
    'reason', 'la nota de débito queda en el cobro de su comprobante: mientras no se acredite, impide anular el cobro'
  ),
  now()
FROM completadas c;
