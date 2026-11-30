import { Prisma } from '@prisma/client';

/**
 * El conteo de meses anteriores al cambio que guarda el proceso diario (`tenants.legacyReviewPending`)
 * puede quedar viejo por algo que pasa en otro módulo durante el día: anular desde el centro de carga
 * la conversión de un mes o un cargo del mecanismo anterior, o aplicar un ajuste tarde. Quien lo hace
 * anota el contrato en `staleContracts` (y desde cuándo, en `staleSince`) con esta escritura directa
 * sobre la columna, sin depender del módulo de liquidaciones; la próxima lectura del conteo vuelve a
 * contar esos contratos antes de mostrar nada. Sin conteo guardado no hace nada (se cuenta al leerlo).
 */
export async function markLegacyPendingStale(
  db: { $executeRaw(query: Prisma.Sql): Promise<number> },
  tenantId: string,
  contractId: string,
): Promise<void> {
  await db.$executeRaw(Prisma.sql`
    UPDATE tenants
    SET "legacyReviewPending" = jsonb_set(
      jsonb_set(
        "legacyReviewPending",
        '{staleContracts}',
        CASE WHEN COALESCE("legacyReviewPending"->'staleContracts', '[]'::jsonb) @> to_jsonb(ARRAY[${contractId}::text])
             THEN "legacyReviewPending"->'staleContracts'
             ELSE COALESCE("legacyReviewPending"->'staleContracts', '[]'::jsonb) || to_jsonb(ARRAY[${contractId}::text])
        END
      ),
      '{staleSince}',
      COALESCE("legacyReviewPending"->'staleSince', to_jsonb(now()))
    )
    WHERE id = ${tenantId} AND "legacyReviewPending" IS NOT NULL`);
}
