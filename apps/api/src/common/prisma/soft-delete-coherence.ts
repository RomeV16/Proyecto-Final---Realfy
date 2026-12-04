import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from './prisma.service';

/** Lo mínimo del cliente que usa la reparación: SQL directo en una transacción. */
export interface CoherenceClient {
  $transaction<T>(fn: (tx: { $executeRaw(query: Prisma.Sql): Promise<number> }) => Promise<T>): Promise<T>;
}

export interface CoherenceRepair {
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
}

/**
 * Coherencia de lo que cae con una persona eliminada (ADR-0020), al arrancar la API.
 *
 * Si alguien elimina una persona con una versión que no conoce toda la cascada, quedan filas vivas colgando de ella.
 * Se reparan con el mismo criterio que los rellenos de las migraciones `20261129051805_eliminacion_logica_personas_propiedades_interesados`
 * y `20261129195041_baja_en_cascada_de_perfil_y_credenciales_de_personas_eliminadas`:
 * - los interesados abiertos (ni convertidos ni perdidos) y vivos de una persona eliminada caen con ella, con su fecha y
 *   `deletedVia` = la persona;
 * - su perfil de proveedor vivo toma la baja de la persona, su credencial del portal queda inactiva, sus enlaces del portal
 *   abiertos se revocan y sus sesiones se revocan.
 *
 * Ya no hay `isActive` en personas, propiedades, interesados ni emisores: la eliminación es solo `deletedAt`, y no queda nada
 * que reparar entre las dos marcas (la migración `retira_is_active_de_personas_propiedades_interesados_y_emisores` las
 * unificó).
 *
 * Es idempotente: sin filas incoherentes no cambia nada. Registra solo conteos.
 */
export async function repairSoftDeleteCoherence(client: CoherenceClient): Promise<CoherenceRepair> {
  return client.$transaction(async (tx) => {
    const dragged = await tx.$executeRaw(Prisma.sql`
      UPDATE "leads" l
      SET "deletedAt" = p."deletedAt", "deletedById" = p."deletedById", "deletedVia" = p."id"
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
    return { dragged, profiles, credentials, invitations, sessions };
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
          `Soft delete coherence repaired: draggedLeads=${fixed.dragged} profiles=${fixed.profiles} credentials=${fixed.credentials} invitations=${fixed.invitations} sessions=${fixed.sessions}`,
        );
      }
    } catch (err) {
      // No impide el arranque: la reparación se vuelve a intentar en el próximo.
      this.logger.error(`Soft delete coherence check failed: ${(err as Error).message}`);
    }
  }
}
