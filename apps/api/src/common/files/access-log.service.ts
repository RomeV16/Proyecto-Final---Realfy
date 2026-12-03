import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { type BaseTransactionClient, PrismaService } from '../prisma/prisma.service';

export type AccessActorType = 'Staff' | 'Portal' | 'System' | 'Operator';
export type AccessAction =
  | 'View'
  | 'Download'
  | 'Meta'
  | 'Upload'
  | 'Share'
  | 'Unshare'
  | 'Delete'
  | 'Rewrap'
  | 'Purge'
  | 'Export';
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
  | 'STORAGE'
  | 'ORIGIN'
  | 'BUSY';

export interface AccessActor {
  type: AccessActorType;
  id?: string | null;
  role?: string | null;
}

export interface AccessEntry {
  tenantId: string;
  /** `file` (archivos), `persons.export` (exportación de personas) o `persons.bankAccounts` (lectura de cuentas) o `audit.sealed` (un valor sellado de la auditoría que no abre o un texto en claro en una fila sellada). */
  resource: 'file' | 'persons.export' | 'persons.bankAccounts' | 'audit.sealed';
  subjectId: string | null;
  actor: AccessActor;
  action: AccessAction;
  outcome: AccessOutcome;
  reason?: AccessReason | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

/** Control de volumen de una apertura: tope de documentos distintos desde `since`. */
export interface VolumeCheck {
  limit: number;
  since: Date;
}

const MAX_USER_AGENT = 255;
/** Filas `NOT_FOUND` por usuario y hora (B10 de la revisión del PR #284): los siguientes 404 no se registran. */
export const MAX_NOT_FOUND_ROWS_PER_HOUR = 20;
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
/** Usuarios con un 503 reciente que se recuerdan; pasado el número, se descartan los vencidos. */
const MAX_BUSY_KEYS = 10_000;

type Db = Pick<BaseTransactionClient, '$queryRaw' | 'sensitiveAccessLog'>;

/**
 * Registro de accesos a datos sensibles (`sensitive_access_logs`, ADR-0024). Solo inserta: no hay método para
 * cambiar ni borrar, y la base lo rechaza con un disparador. Nunca guarda nombres ni contenidos: identificadores,
 * resultado y motivo.
 */
@Injectable()
export class AccessLogService {
  private readonly logger = new Logger(AccessLogService.name);
  /** Último 503 registrado por usuario e inmobiliaria, y cuántos se omitieron desde entonces. */
  private readonly busy = new Map<string, { at: number; skipped: number }>();

  constructor(private readonly prisma: PrismaService) {}

  /** Escribe la fila o lanza: quien concede un acceso no entrega nada si no quedó registrado. */
  async record(entry: AccessEntry): Promise<void> {
    await this.insert(this.prisma.baseClient, entry);
  }

  /**
   * Concede una apertura: escribe la fila `Granted` o lanza. Con `volume`, en la misma transacción y con un bloqueo
   * por usuario (`pg_advisory_xact_lock`), primero cuenta los documentos distintos que el usuario abrió desde
   * `volume.since` (sin contar este): al tope no escribe y devuelve `volume`. Así pedidos simultáneos no pasan el tope.
   */
  async grant(entry: AccessEntry, volume?: VolumeCheck): Promise<'granted' | 'volume'> {
    const actorId = entry.actor.id;
    if (!volume || !actorId) {
      await this.record(entry);
      return 'granted';
    }
    return this.prisma.baseClient.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${`files-volume:${entry.tenantId}:${actorId}`}))) AS bloqueo`;
      const opened = await this.countDistinct(tx, entry.tenantId, actorId, volume.since, entry.subjectId);
      if (opened >= volume.limit) return 'volume' as const;
      await this.insert(tx, entry);
      return 'granted' as const;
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
   * Un 404 por un id que no existe (o de otra inmobiliaria): se registra hasta `MAX_NOT_FOUND_ROWS_PER_HOUR` por
   * usuario y hora; los siguientes quedan solo en el registro de la API. La decisión depende solo del conteo del
   * usuario, no de si el archivo existe en otra inmobiliaria: no agrega un canal de tiempo.
   */
  async recordNotFound(entry: AccessEntry): Promise<void> {
    const actorId = entry.actor.id;
    if (actorId) {
      try {
        const recent = await this.prisma.baseClient.sensitiveAccessLog.count({
          where: { tenantId: entry.tenantId, actorId, reason: 'NOT_FOUND', createdAt: { gte: new Date(Date.now() - HOUR_MS) } },
        });
        if (recent >= MAX_NOT_FOUND_ROWS_PER_HOUR) {
          this.logger.warn(`404 de archivos sin registrar: tenant=${entry.tenantId} usuario=${actorId} pasó ${MAX_NOT_FOUND_ROWS_PER_HOUR} por hora`);
          return;
        }
      } catch (err) {
        this.logger.error(`No se pudo contar los 404 de archivos (tenant=${entry.tenantId}): ${(err as Error).name}`);
      }
    }
    await this.recordQuietly(entry);
  }

  /**
   * Un 503 `FILES_BUSY` (B-16 de la revisión del PR #284): con el servicio saturado, escribir una fila por rechazo
   * suma carga a la base justo cuando sobra. Queda una fila por usuario e inmobiliaria por minuto; los demás se
   * cuentan en memoria y salen en una línea del registro de la API al escribir la siguiente fila.
   */
  async recordBusy(entry: AccessEntry, now: number = Date.now()): Promise<void> {
    const key = `${entry.tenantId}:${entry.actor.id ?? '-'}`;
    const seen = this.busy.get(key);
    if (seen && now - seen.at < MINUTE_MS) {
      seen.skipped++;
      return;
    }
    if (seen?.skipped) this.logger.warn(`503 de archivos sin fila: tenant=${entry.tenantId} usuario=${entry.actor.id ?? '-'} ${seen.skipped} en el último minuto`);
    if (this.busy.size >= MAX_BUSY_KEYS) {
      for (const [k, v] of this.busy) if (now - v.at >= MINUTE_MS) this.busy.delete(k);
    }
    this.busy.set(key, { at: now, skipped: 0 });
    await this.recordQuietly(entry);
  }

  /**
   * Archivos distintos de clase A que el usuario abrió desde `since`, sin contar `exceptFileId`. Lo usan el control de
   * volumen y el aviso por hora (plan de documentos, §4.4).
   */
  distinctSensitiveOpens(tenantId: string, actorId: string, since: Date, exceptFileId: string | null): Promise<number> {
    return this.countDistinct(this.prisma.baseClient, tenantId, actorId, since, exceptFileId);
  }

  private async countDistinct(db: Db, tenantId: string, actorId: string, since: Date, exceptFileId: string | null): Promise<number> {
    const rows = await db.$queryRaw<Array<{ n: number }>>(Prisma.sql`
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
        AND f."purpose" IN ('PersonDocument', 'ContractDocument')
        AND l."subjectId" <> ${exceptFileId ?? ''}`);
    return rows[0]?.n ?? 0;
  }

  private async insert(db: Db, entry: AccessEntry): Promise<void> {
    await db.sensitiveAccessLog.create({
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
}
