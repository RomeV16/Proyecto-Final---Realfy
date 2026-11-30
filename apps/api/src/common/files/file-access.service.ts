import { createHash } from 'node:crypto';
import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { StoredFile } from '@prisma/client';
import { UserRole, type ReadPolicy } from '@realfy/shared';
import { FileIntegrityError, FileKeyUnavailableError } from '../file-crypto/errors';
import { FileCryptoService, type FileRef } from '../file-crypto/file-crypto.service';
import { KeyringService } from '../file-crypto/keyring.service';
import { PrismaService } from '../prisma/prisma.service';
import { includeDeleted } from '../prisma/soft-delete';
import { ReadPolicyService } from '../read-policy/read-policy.service';
import { OBJECT_STORAGE, ObjectMissingError, type ObjectStorage, StorageUnavailableError } from '../storage/object-storage';
import { TenantContextService } from '../tenant/tenant-context.service';
import { type AccessAction, type AccessEntry, type AccessReason, AccessLogService } from './access-log.service';
import { cacheControlFor, downloadName, volumeLimits } from './download-headers';
import { checkStaff, type PortalAudience } from './file-access.policy';
import { FileOwners } from './file-owners';
import { type FileDataClass, PURPOSE_RULES } from './file-purposes';
import { Semaphore } from './semaphore';

/** Descifrados simultáneos: cada uno tiene el archivo entero en memoria (plan de documentos, §3.4). */
const DECRYPT_CONCURRENCY = 4;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface OpenRequest {
  fileId: string;
  variant: 'original' | 'thumb';
  disposition: 'attachment' | 'inline';
  userAgent?: string | null;
}

export interface OpenedFile {
  content: Buffer;
  mimeType: string;
  fileName: string;
  cacheControl: string;
  disposition: 'attachment' | 'inline';
}

/** Lo que se puede saber de un archivo sin abrirlo. El nombre original, solo si el rol puede abrirlo. */
export interface FileSummary {
  id: string;
  purpose: StoredFile['purpose'];
  dataClass: FileDataClass;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  createdAt: Date;
  hasThumbnail: boolean;
  sharedWith: PortalAudience[];
  canOpen: boolean;
  originalName: string | null;
}

const notFound = () => new NotFoundException({ error: 'FILE_NOT_FOUND', message: 'El archivo no existe.' });

/**
 * Apertura de un archivo privado por el personal (plan de documentos, §4.1 a §4.4; ADR-0024). En orden:
 *
 * 1. La fila, con el filtro de inmobiliaria: de otra inmobiliaria, inexistente, eliminada o pendiente es el mismo
 *    404, con la misma consulta (ni el mensaje ni el tiempo distinguen «es de otra» de «no existe»).
 * 2. La clave maestra lista (si no, 503 `FILES_KEY_UNAVAILABLE`, sin tocar nada).
 * 3. `FileAccessPolicy`: el rol del propósito (403 `FORBIDDEN`) y la política de lectura (403 `READ_FORBIDDEN`).
 * 4. La entidad dueña viva en la inmobiliaria (404).
 * 5. El volumen de clase A del usuario en 24 horas (429 `FILE_VOLUME_LIMIT`).
 * 6. El objeto: su hash, su descifrado y la etiqueta (500 `FILE_INTEGRITY_ERROR`), bajo un semáforo de 4.
 * 7. La fila `Granted` del registro, antes del primer byte: si no se puede escribir, no se entrega nada.
 *
 * Cada rechazo deja su fila `Denied` con el motivo. En clase B no se registran las miniaturas concedidas.
 */
@Injectable()
export class FileAccessService {
  private readonly logger = new Logger(FileAccessService.name);
  private readonly decrypts = new Semaphore(DECRYPT_CONCURRENCY);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly keyring: KeyringService,
    private readonly crypto: FileCryptoService,
    private readonly policies: ReadPolicyService,
    private readonly owners: FileOwners,
    private readonly accessLog: AccessLogService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  async open(request: OpenRequest): Promise<OpenedFile> {
    const tenantId = this.requireTenant();
    const action: AccessAction = request.disposition === 'inline' ? 'View' : 'Download';
    const entry = (subjectId: string | null, outcome: 'Granted' | 'Denied', reason?: AccessReason): AccessEntry => ({
      tenantId,
      resource: 'file',
      subjectId,
      actor: { type: 'Staff', id: this.tenantContext.getUserId() ?? null, role: this.tenantContext.getUserRole() ?? null },
      action,
      outcome,
      reason: reason ?? null,
      ipAddress: this.tenantContext.getIpAddress() ?? null,
      userAgent: request.userAgent ?? null,
    });
    const deny = async (subjectId: string | null, reason: AccessReason, error: Error): Promise<never> => {
      await this.accessLog.recordQuietly(entry(subjectId, 'Denied', reason));
      throw error;
    };

    const file = await this.findOriginal(request.fileId);
    if (!file) return deny(UUID.test(request.fileId) ? request.fileId : null, 'NOT_FOUND', notFound());
    if (file.deletedAt) return deny(file.id, 'DELETED', notFound());
    const target = request.variant === 'thumb' ? await this.findThumbnail(file.id) : file;
    if (!target) return deny(file.id, 'NOT_FOUND', notFound());

    const state = await this.keyring.verify();
    if (state !== 'ready') return deny(file.id, 'KEY_UNAVAILABLE', new FileKeyUnavailableError(state));

    const denial = await this.staffDenial(file);
    if (denial) return deny(file.id, denial.reason, denial.error);
    if (!(await this.owners.exists(file.ownerType, file.ownerId, tenantId))) return deny(file.id, 'NOT_OWNER', notFound());

    const actorId = this.tenantContext.getUserId() ?? null;
    const sensitive = file.dataClass === 'Sensible' && target === file;
    const limits = volumeLimits();
    if (sensitive && actorId) {
      const opened = await this.accessLog.distinctSensitiveOpens(tenantId, actorId, new Date(Date.now() - DAY_MS), file.id);
      if (opened >= limits.dailyLimit) {
        return deny(file.id, 'VOLUME', new HttpException({ error: 'FILE_VOLUME_LIMIT', message: 'Abriste demasiados documentos hoy. Probá de nuevo mañana.' }, HttpStatus.TOO_MANY_REQUESTS));
      }
    }

    let content: Buffer;
    let name: string | null;
    try {
      ({ content, name } = await this.decrypts.run(() => this.read(file, target)));
    } catch (err) {
      if (err instanceof FileIntegrityError) {
        this.logger.error(`ALERTA archivo que no verifica: tenant=${tenantId} archivo=${target.id} motivo=${err.reason}`);
        return deny(file.id, 'DECRYPT_FAILED', err);
      }
      if (err instanceof FileKeyUnavailableError) return deny(file.id, 'KEY_UNAVAILABLE', err);
      if (err instanceof ObjectMissingError || err instanceof StorageUnavailableError) return deny(file.id, 'STORAGE', err);
      throw err;
    }

    if (file.dataClass === 'Sensible' || target === file) {
      try {
        await this.accessLog.record(entry(file.id, 'Granted'));
      } catch (err) {
        content.fill(0);
        this.logger.error(`No se pudo registrar un acceso concedido (tenant=${tenantId} archivo=${file.id}): ${(err as Error).name}`);
        throw new ServiceUnavailableException({ error: 'ACCESS_LOG_UNAVAILABLE', message: 'No se pudo registrar el acceso: el archivo no se entrega.' });
      }
    }
    if (sensitive && actorId) await this.alertOnVolume(tenantId, actorId, limits.hourlyAlert);

    return {
      content,
      mimeType: target.mimeType,
      fileName: downloadName(name, target.mimeType),
      cacheControl: cacheControlFor(file.dataClass, target.mimeType),
      disposition: request.disposition,
    };
  }

  /**
   * Metadatos de un archivo para el personal. Misma pertenencia y mismo 404 que la apertura; el rol del propósito
   * se exige (403), pero la política de lectura no: quien no puede abrirlo ve tipo, fecha y tamaño, sin el nombre
   * original ni la posibilidad de abrirlo. No deja fila en el registro: no entrega el contenido.
   */
  async describe(fileId: string): Promise<FileSummary> {
    const tenantId = this.requireTenant();
    const file = await this.findOriginal(fileId);
    if (!file || file.deletedAt) throw notFound();
    const denial = await this.staffDenial(file);
    if (denial?.reason === 'ROLE') throw denial.error;
    if (!(await this.owners.exists(file.ownerType, file.ownerId, tenantId))) throw notFound();
    const canOpen = !denial;
    const originalName = canOpen && file.nameEnc ? await this.crypto.openName(file.nameEnc, file.dekWrapped, this.ref(file)) : null;
    const thumbnails = await this.prisma.client.storedFile.count({ where: { parentId: file.id, variant: 'Miniatura' } });
    return {
      id: file.id,
      purpose: file.purpose,
      dataClass: file.dataClass,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      width: file.width,
      height: file.height,
      createdAt: file.createdAt,
      hasThumbnail: thumbnails > 0,
      sharedWith: file.sharedWith,
      canOpen,
      originalName,
    };
  }

  private requireTenant(): string {
    const tenantId = this.tenantContext.getTenantId();
    if (!tenantId) throw new ForbiddenException({ error: 'TENANT_CONTEXT_REQUIRED', message: 'Tenant context is required' });
    return tenantId;
  }

  /** La fila original con el filtro de inmobiliaria, también si está eliminada (para registrar el motivo). */
  private async findOriginal(fileId: string): Promise<StoredFile | null> {
    if (!UUID.test(fileId)) return null;
    const file = await this.prisma.client.storedFile.findFirst({ where: { id: fileId, variant: 'Original', ...includeDeleted() } });
    return file && file.status === 'Listo' ? file : null;
  }

  private findThumbnail(parentId: string): Promise<StoredFile | null> {
    return this.prisma.client.storedFile.findFirst({ where: { parentId, variant: 'Miniatura', status: 'Listo' } });
  }

  private ref(file: StoredFile): FileRef {
    return { fileId: file.id, purpose: file.purpose, variant: file.variant, ownerType: file.ownerType, ownerId: file.ownerId };
  }

  private async staffDenial(file: StoredFile): Promise<{ reason: 'ROLE' | 'POLICY'; error: Error } | null> {
    const role = this.tenantContext.getUserRole() ?? null;
    const rule = PURPOSE_RULES[file.purpose];
    let policy: ReadPolicy | null = null;
    if (rule.readResource && role && role !== UserRole.Admin) {
      try {
        policy = await this.policies.getPolicy(file.tenantId);
      } catch (err) {
        this.logger.error(`No se pudo cargar la política de lectura (tenant=${file.tenantId}): ${(err as Error).message}`);
      }
    }
    const decision = checkStaff({ role, policy }, file);
    if (decision.allowed) return null;
    if (decision.reason === 'ROLE') {
      return { reason: 'ROLE', error: new ForbiddenException({ error: 'FORBIDDEN', message: 'No tenés permiso para hacer esto.' }) };
    }
    return {
      reason: 'POLICY',
      error: new ForbiddenException({
        error: 'READ_FORBIDDEN',
        message: `Tu rol no tiene acceso de lectura a ${rule.readResource}`,
        resource: rule.readResource,
      }),
    };
  }

  /** Baja el objeto, comprueba su hash y lo descifra; el nombre es siempre el del original. */
  private async read(file: StoredFile, target: StoredFile): Promise<{ content: Buffer; name: string | null }> {
    const object = await this.storage.get('private', target.objectKey);
    if (createHash('sha256').update(object).digest('hex') !== target.storedSha256) throw new FileIntegrityError('authentication');
    const content = await this.crypto.open(object, target.dekWrapped, this.ref(target));
    try {
      const name = file.nameEnc ? await this.crypto.openName(file.nameEnc, file.dekWrapped, this.ref(file)) : null;
      return { content, name };
    } catch (err) {
      content.fill(0);
      throw err;
    }
  }

  /**
   * Más archivos distintos de clase A que el umbral en una hora: una línea `ALERTA` en el registro de la API (solo
   * ids) y un aviso a los Admin de la inmobiliaria, uno por usuario cada 24 horas. Si el aviso falla, la apertura
   * ya concedida sigue.
   */
  private async alertOnVolume(tenantId: string, actorId: string, hourlyAlert: number): Promise<void> {
    try {
      const lastHour = await this.accessLog.distinctSensitiveOpens(tenantId, actorId, new Date(Date.now() - HOUR_MS), null);
      if (lastHour <= hourlyAlert) return;
      this.logger.warn(`ALERTA volumen de documentos: tenant=${tenantId} usuario=${actorId} archivos=${lastHour} en una hora`);
      const db = this.prisma.baseClient;
      const since = new Date(Date.now() - DAY_MS);
      const already = await db.notification.findFirst({
        where: { tenantId, type: 'SystemAlert', entityType: 'User', entityId: actorId, createdAt: { gte: since } },
        select: { id: true },
      });
      if (already) return;
      const admins = await db.user.findMany({ where: { tenantId, isActive: true, role: UserRole.Admin }, select: { id: true } });
      if (admins.length === 0) return;
      await db.notification.createMany({
        data: admins.map((admin) => ({
          tenantId,
          userId: admin.id,
          type: 'SystemAlert' as const,
          title: 'Muchos documentos abiertos',
          message: `Un usuario abrió ${lastHour} documentos de personas en la última hora. Revisá el registro de accesos.`,
          entityType: 'User',
          entityId: actorId,
        })),
      });
    } catch (err) {
      this.logger.error(`No se pudo avisar el volumen de documentos (tenant=${tenantId} usuario=${actorId}): ${(err as Error).name}`);
    }
  }
}
