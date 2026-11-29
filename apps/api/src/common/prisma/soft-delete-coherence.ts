import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from './prisma.service';

/** Lo mínimo del cliente que usa la reparación: SQL directo en una transacción. */
export interface CoherenceClient {
  $transaction<T>(fn: (tx: { $executeRaw(query: Prisma.Sql): Promise<number> }) => Promise<T>): Promise<T>;
}

export interface CoherenceRepair {
  persons: number;
  properties: number;
  leads: number;
  /** Interesados abiertos de una persona eliminada que quedaron vivos y caen con ella. */
  dragged: number;
}

/**
 * Coherencia entre `isActive` y `deletedAt` en personas, propiedades e interesados
 * (ADR-0020), mientras dure la escritura doble.
 *
 * Si se vuelve a la versión anterior de la API y alguien elimina con ella, la fila queda con
 * `isActive = false` y sin `deletedAt`: la versión nueva la mostraría como viva. Al arrancar,
 * la API repara esas filas con el mismo criterio que los rellenos de la migración
 * `20261129051805_eliminacion_logica_personas_propiedades_interesados`:
 * - `isActive = false AND deletedAt IS NULL` → eliminada, con `deletedAt = updatedAt` (el
 *   código anterior no deja autor);
 * - los interesados abiertos (ni convertidos ni perdidos) y vivos de una persona eliminada
 *   caen con ella, con su fecha y `deletedVia` = la persona.
 *
 * Es idempotente: sin filas incoherentes no cambia nada. Registra solo conteos.
 */
export async function repairSoftDeleteCoherence(client: CoherenceClient): Promise<CoherenceRepair> {
  return client.$transaction(async (tx) => {
    const persons = await tx.$executeRaw(Prisma.sql`
      UPDATE "persons" SET "deletedAt" = "updatedAt"
      WHERE "isActive" = false AND "deletedAt" IS NULL`);
    const properties = await tx.$executeRaw(Prisma.sql`
      UPDATE "properties" SET "deletedAt" = "updatedAt"
      WHERE "isActive" = false AND "deletedAt" IS NULL`);
    const leads = await tx.$executeRaw(Prisma.sql`
      UPDATE "leads" SET "deletedAt" = "updatedAt"
      WHERE "isActive" = false AND "deletedAt" IS NULL`);
    const dragged = await tx.$executeRaw(Prisma.sql`
      UPDATE "leads" l
      SET "isActive" = false, "deletedAt" = p."deletedAt", "deletedById" = p."deletedById", "deletedVia" = p."id"
      FROM "persons" p
      WHERE l."personId" = p."id"
        AND l."deletedAt" IS NULL
        AND l."status" NOT IN ('Convertido', 'Perdido')
        AND p."deletedAt" IS NOT NULL`);
    return { persons, properties, leads, dragged };
  });
}

@Injectable()
export class SoftDeleteCoherenceService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SoftDeleteCoherenceService.name);

  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      const fixed = await repairSoftDeleteCoherence(this.prisma.baseClient as unknown as CoherenceClient);
      const total = fixed.persons + fixed.properties + fixed.leads + fixed.dragged;
      if (total > 0) {
        this.logger.warn(
          `Soft delete coherence repaired: persons=${fixed.persons} properties=${fixed.properties} leads=${fixed.leads} draggedLeads=${fixed.dragged}`,
        );
      }
    } catch (err) {
      // No impide el arranque: la reparación se vuelve a intentar en el próximo.
      this.logger.error(`Soft delete coherence check failed: ${(err as Error).message}`);
    }
  }
}
