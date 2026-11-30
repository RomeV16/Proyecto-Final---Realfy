import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type AccessActorType = 'Staff' | 'Portal' | 'System' | 'Operator';
export type AccessAction = 'View' | 'Download' | 'Upload' | 'Share' | 'Unshare' | 'Delete' | 'Rewrap' | 'Purge' | 'Export';
export type AccessOutcome = 'Granted' | 'Denied';
export type AccessReason =
  | 'ROLE'
  | 'POLICY'
  | 'NOT_OWNER'
  | 'NOT_SHARED'
  | 'DELETED'
  | 'NOT_FOUND'
  | 'VOLUME'
  | 'DECRYPT_FAILED'
  | 'KEY_UNAVAILABLE'
  | 'STORAGE';

export interface AccessActor {
  type: AccessActorType;
  id?: string | null;
  role?: string | null;
}

export interface AccessEntry {
  tenantId: string;
  resource: 'file';
  subjectId: string | null;
  actor: AccessActor;
  action: AccessAction;
  outcome: AccessOutcome;
  reason?: AccessReason | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

const MAX_USER_AGENT = 255;

/**
 * Registro de accesos a datos sensibles (`sensitive_access_logs`, ADR-0024). Solo inserta: no hay método para
 * cambiar ni borrar, y la base lo rechaza con un disparador. Nunca guarda nombres ni contenidos: identificadores,
 * resultado y motivo.
 */
@Injectable()
export class AccessLogService {
  private readonly logger = new Logger(AccessLogService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Escribe la fila o lanza: quien concede un acceso no entrega nada si no quedó registrado. */
  async record(entry: AccessEntry): Promise<void> {
    await this.prisma.baseClient.sensitiveAccessLog.create({
      data: {
        tenantId: entry.tenantId,
        resource: entry.resource,
        subjectId: entry.subjectId,
        actorType: entry.actor.type,
        actorId: entry.actor.id ?? null,
        actorRole: entry.actor.role ?? null,
        action: entry.action,
        outcome: entry.outcome,
        reason: entry.reason ?? null,
        ipAddress: entry.ipAddress ?? null,
        userAgent: entry.userAgent ? entry.userAgent.slice(0, MAX_USER_AGENT) : null,
      },
    });
  }

  /** Para los rechazos: si la fila no se puede escribir, el rechazo sigue y queda una línea en el registro de la API. */
  async recordQuietly(entry: AccessEntry): Promise<void> {
    try {
      await this.record(entry);
    } catch (err) {
      this.logger.error(
        `No se pudo registrar un acceso ${entry.outcome} (tenant=${entry.tenantId} archivo=${entry.subjectId ?? '-'} motivo=${entry.reason ?? '-'}): ${(err as Error).name}`,
      );
    }
  }

  /**
   * Archivos distintos de clase A que el usuario abrió desde `since`, sin contar `exceptFileId`. Lo usa el control de
   * volumen (plan de documentos, §4.4).
   */
  async distinctSensitiveOpens(tenantId: string, actorId: string, since: Date, exceptFileId: string | null): Promise<number> {
    const rows = await this.prisma.baseClient.$queryRaw<Array<{ n: number }>>(Prisma.sql`
      -- incluye eliminados: lo que el usuario abrió cuenta para el volumen aunque el archivo se haya eliminado después.
      SELECT count(DISTINCT l."subjectId")::int AS n
      FROM "sensitive_access_logs" l
      JOIN "stored_files" f ON f."id" = l."subjectId" AND f."tenantId" = l."tenantId"
      WHERE l."tenantId" = ${tenantId}
        AND l."actorId" = ${actorId}
        AND l."resource" = 'file'
        AND l."outcome" = 'Granted'
        AND l."action" IN ('View', 'Download')
        AND l."createdAt" >= ${since}
        AND f."dataClass" = 'Sensible'
        AND l."subjectId" <> ${exceptFileId ?? ''}`);
    return rows[0]?.n ?? 0;
  }
}
