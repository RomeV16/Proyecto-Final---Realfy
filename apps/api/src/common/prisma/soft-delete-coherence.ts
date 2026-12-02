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
  /** Perfiles de proveedor vivos de una persona eliminada, que toman su baja. */
  profiles: number;
  /** Credenciales del portal activas de una persona eliminada, que se desactivan. */
  credentials: number;
  /** Enlaces del portal (invitación, contraseña nueva) abiertos de una persona eliminada, que se revocan. */
  invitations: number;
  /** Sesiones del portal sin revocar de una persona eliminada, que se revocan. */
  sessions: number;
  /** Emisores ARCA dados de baja solo con `isActive` (escritura doble). */
  issuers: number;
  /** Emisores ARCA reactivados con la versión anterior (`isActive` en verdadero y la marca de baja puesta). */
  issuersReactivated: number;
}

/**
 * Coherencia entre `isActive` y `deletedAt` en personas, propiedades, interesados y emisores
 * ARCA (ADR-0020), mientras dure la escritura doble.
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
 * - lo que cae con una persona eliminada (`softDeletePerson`) también se repara: su perfil de proveedor vivo toma
 *   la baja de la persona, su credencial del portal queda inactiva, sus invitaciones pendientes vencen y sus
 *   sesiones se revocan (migración `20261129195041_baja_en_cascada_de_perfil_y_credenciales_de_personas_eliminadas`).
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
    const profiles = await tx.$executeRaw(Prisma.sql`
      UPDATE "provider_profiles" pp
      SET "deletedAt" = p."deletedAt", "deletedById" = p."deletedById", "updatedAt" = now()
      FROM "persons" p
      WHERE pp."personId" = p."id" AND p."deletedAt" IS NOT NULL AND pp."deletedAt" IS NULL`);
    const credentials = await tx.$executeRaw(Prisma.sql`
      UPDATE "inquilino_credentials" c
      SET "isActive" = false, "loginEmail" = NULL, "updatedAt" = now()
      FROM "persons" p
      WHERE c."personId" = p."id" AND p."deletedAt" IS NOT NULL AND (c."isActive" = true OR c."loginEmail" IS NOT NULL)`);
    const invitations = await tx.$executeRaw(Prisma.sql`
      UPDATE "access_links" a
      SET "revokedAt" = now(), "updatedAt" = now()
      FROM "persons" p
      WHERE a."personId" = p."id" AND p."deletedAt" IS NOT NULL AND a."usedAt" IS NULL AND a."revokedAt" IS NULL
        AND a."purpose" IN ('PortalInvitation', 'PortalPasswordReset')`);
    const sessions = await tx.$executeRaw(Prisma.sql`
      UPDATE "portal_refresh_tokens" t
      SET "isRevoked" = true
      FROM "persons" p
      WHERE t."personId" = p."id" AND p."deletedAt" IS NOT NULL AND t."isRevoked" = false`);
    // Emisor ARCA: `isActive = false` solo lo escribe la baja (migración
    // `20261130225206_eliminacion_logica_emisor_punto_de_venta_y_certificado`).
    const issuers = await tx.$executeRaw(Prisma.sql`
      UPDATE "arca_issuers" SET "deletedAt" = "updatedAt"
      WHERE "isActive" = false AND "deletedAt" IS NULL`);
    // La versión anterior reactiva un emisor por CUIT poniendo `isActive = true` sin conocer `deletedAt`: vuelve vivo.
    const issuersReactivated = await tx.$executeRaw(Prisma.sql`
      UPDATE "arca_issuers" SET "deletedAt" = NULL, "deletedById" = NULL
      WHERE "isActive" = true AND "deletedAt" IS NOT NULL`);
    return { persons, properties, leads, dragged, profiles, credentials, invitations, sessions, issuers, issuersReactivated };
  });
}

@Injectable()
export class SoftDeleteCoherenceService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SoftDeleteCoherenceService.name);

  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      const fixed = await repairSoftDeleteCoherence(this.prisma.baseClient as unknown as CoherenceClient);
      const total = Object.values(fixed).reduce((sum, n) => sum + n, 0);
      if (total > 0) {
        this.logger.warn(
          `Soft delete coherence repaired: persons=${fixed.persons} properties=${fixed.properties} leads=${fixed.leads} draggedLeads=${fixed.dragged} profiles=${fixed.profiles} credentials=${fixed.credentials} invitations=${fixed.invitations} sessions=${fixed.sessions} issuers=${fixed.issuers} issuersReactivated=${fixed.issuersReactivated}`,
        );
      }
    } catch (err) {
      // No impide el arranque: la reparación se vuelve a intentar en el próximo.
      this.logger.error(`Soft delete coherence check failed: ${(err as Error).message}`);
    }
  }
}
