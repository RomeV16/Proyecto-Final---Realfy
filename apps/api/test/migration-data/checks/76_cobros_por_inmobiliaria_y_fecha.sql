-- migracion: 20261201165635_cobros_por_inmobiliaria_y_fecha
-- Índice de los cobros por inmobiliaria y fecha de cobro: solo agrega un índice, no toca ninguna fila.
-- Devuelve filas SOLO si algo salió mal.

SELECT 'falta el índice de cobros por inmobiliaria y fecha' AS problema, 'payments_tenantId_paidAt_idx' AS detalle
WHERE NOT EXISTS (
  SELECT 1
  FROM pg_index ix
  JOIN pg_class i ON i.oid = ix.indexrelid
  JOIN pg_class t ON t.oid = ix.indrelid
  WHERE i.relname = 'payments_tenantId_paidAt_idx'
    AND t.relname = 'payments'
    AND ix.indisvalid
    AND NOT ix.indisunique
    AND ix.indpred IS NULL
    AND (SELECT array_agg(a.attname::text ORDER BY k.ord)
         FROM unnest(ix.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord)
         JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum) = ARRAY['tenantId', 'paidAt']
);
