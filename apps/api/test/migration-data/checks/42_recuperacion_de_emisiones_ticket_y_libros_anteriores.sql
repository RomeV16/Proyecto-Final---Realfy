-- migracion: 20261129155200_recuperacion_de_emisiones_ticket_y_libros_anteriores
-- Los libros IVA que ya existían quedan marcados como anteriores al cambio, los comprobantes existentes son de la
-- plataforma, y las tablas nuevas nacen vacías. Devuelve filas SOLO si algo salió mal.

SELECT 'libro anterior sin marcar' AS problema, l."id" AS detalle
FROM "libro_iva_exports" l
WHERE l."legacy" = false

UNION ALL
SELECT 'comprobante existente que no es de la plataforma', c."id"
FROM "comprobantes" c
WHERE c."origin" <> 'plataforma'

UNION ALL
-- Los receptores de los comprobantes existentes no se tocan al volver anulables esas dos columnas.
SELECT 'receptor vaciado', c."id"
FROM "comprobantes" c
-- Sin los `nd-*`: seed-sin-cobro-notas-de-debito.sql los inserta después de esta migración, sin receptor.
WHERE c."id" NOT LIKE 'nd-%' AND (c."receptorName" IS NULL OR c."receptorFiscalCondition" IS NULL)

UNION ALL
-- Nada de lo que ya existe nace marcado como pendiente de una nota de crédito.
SELECT 'comprobante existente con nota de crédito pendiente', c."id"
FROM "comprobantes" c
WHERE c."requiresCreditNote"

UNION ALL
SELECT 'tabla nueva con filas', 'arca_access_tickets: ' || n.hay
FROM (SELECT count(*) AS hay FROM "arca_access_tickets") n
WHERE n.hay <> 0;
