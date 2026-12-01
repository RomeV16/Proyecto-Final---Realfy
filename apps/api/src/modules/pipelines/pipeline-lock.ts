import { Prisma } from '@prisma/client';

/**
 * Bloqueos de la fila de un embudo (ADR-0020).
 *
 * Las etapas y el embudo se eliminan en forma lógica: la fila sigue y la clave foránea de un interesado
 * hacia ella ya no frena un alta o un cambio de etapa que llega a la vez que la eliminación. Por eso:
 * - quien elimina, reordena o renumera etapas toma el embudo con `FOR UPDATE` (`lockPipeline`);
 * - quien pone un interesado en un embudo o en una etapa (alta, cambio de etapa, restauración, consulta del
 *   micrositio) toma el embudo vivo con `FOR SHARE` (`lockLivePipeline`) y recién después lee sus etapas.
 * Los dos se turnan: el que llega segundo espera y ve lo que dejó el primero. Las etapas no se bloquean aparte:
 * toda eliminación de una etapa pasa por el bloqueo de su embudo.
 */

type RawClient = { $queryRaw: (query: Prisma.Sql) => Promise<unknown> };

/**
 * Bloquea el embudo de la inmobiliaria hasta el fin de la transacción: dos cambios de etapas del mismo embudo no se
 * pisan. Uno de otra inmobiliaria no se bloquea (quien llama lo vuelve a leer con el filtro y responde 404).
 */
export async function lockPipeline(tx: RawClient, pipelineId: string, tenantId: string): Promise<void> {
  await tx.$queryRaw(Prisma.sql`-- incluye eliminados: bloqueo por id; quien lo toma vuelve a leer el embudo con el filtro.
    SELECT id FROM pipelines WHERE id = ${pipelineId} AND "tenantId" = ${tenantId} FOR UPDATE`);
}

/**
 * Bloquea el embudo vivo de la inmobiliaria con `FOR SHARE` hasta el fin de la transacción. Devuelve `false` si no
 * existe, es de otra inmobiliaria o está eliminado (también si se eliminó mientras esperaba el bloqueo).
 */
export async function lockLivePipeline(tx: RawClient, pipelineId: string, tenantId: string): Promise<boolean> {
  const rows = (await tx.$queryRaw(Prisma.sql`SELECT id FROM pipelines
    WHERE id = ${pipelineId} AND "tenantId" = ${tenantId} AND "deletedAt" IS NULL FOR SHARE`)) as unknown[];
  return rows.length > 0;
}
