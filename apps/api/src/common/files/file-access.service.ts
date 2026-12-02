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
import { UserRole, userRolesLabel, type ReadPolicy } from '@realfy/shared';
import { FileIntegrityError, FileKeyUnavailableError } from '../file-crypto/errors';
import { FileCryptoService, type FileRef } from '../file-crypto/file-crypto.service';
import { KeyringService } from '../file-crypto/keyring.service';
import { PrismaService } from '../prisma/prisma.service';
import { includeDeleted } from '../prisma/soft-delete';
import { ReadPolicyService } from '../read-policy/read-policy.service';
import { OBJECT_STORAGE, ObjectMissingError, type ObjectStorage, StorageUnavailableError } from '../storage/object-storage';
import { TenantContextService } from '../tenant/tenant-context.service';
import { type AccessAction, type AccessActor, type AccessEntry, type AccessReason, AccessLogService } from './access-log.service';
import { allowedWebOrigins, cacheControlFor, downloadName, requestOriginAllowed, volumeLimits } from './download-headers';
import { checkPortal, checkStaff, type PortalAudience, type PortalDenial, type PortalFacts } from './file-access.policy';
import { FileOwners } from './file-owners';
import { type FileDataClass, PURPOSE_RULES } from './file-purposes';
import { FilesBusyError, type Lease, WeightedSemaphore } from './semaphore';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MB = 1024 * 1024;

/**
 * Memoria de los archivos en vuelo (M1 de la revisión del PR #284): cada apertura toma el tamaño cifrado más el
 * descifrado y lo devuelve cuando la respuesta terminó o el cliente cortó. Las miniaturas tienen su propio carril y
 * no esperan detrás de documentos grandes. Con la cola llena o la espera vencida, 503 `FILES_BUSY` con `Retry-After`.
 */
const DOCUMENT_LANE = { capacity: 64 * MB, maxQueue: 32, waitTimeoutMs: 10_000 };
const THUMBNAIL_LANE = { capacity: 16 * MB, maxQueue: 64, waitTimeoutMs: 10_000 };

export interface OpenRequest {
  fileId: string;
  variant: 'original' | 'thumb';
  disposition: 'attachment' | 'inline';
  userAgent?: string | null;
  /** `Sec-Fetch-Site` del pedido. */
  fetchSite?: string | null;
  /** `Referer` del pedido. */
  referer?: string | null;
}

export interface OpenedFile {
  content: Buffer;
  mimeType: string;
  fileName: string;
  cacheControl: string;
  disposition: 'attachment' | 'inline';
  /** Devuelve la memoria tomada; se llama cuando la respuesta terminó o se cortó (se puede llamar más de una vez). */
  release: () => void;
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

/** Quién abre y cómo se decide: el personal por rol y política, el portal por pertenencia. */
interface AccessMode {
  actor: AccessActor;
  authorize: (file: StoredFile) => Promise<{ reason: AccessReason; error: Error } | null>;
  /** Usuario del personal que abre (para el tope de volumen de clase A); `null` si no es personal. */
  staffUserId: string | null;
  /** Decide la política antes de mirar la clave maestra y el origen: lo que no es del actor es un 404, sin otra respuesta. */
  authorizeFirst?: boolean;
  /** Reemplaza la caché que corresponde a la clase del archivo. */
  cacheControl?: string;
}

/**
 * Propósitos que el portal abre hoy: las fotos de reclamos y los documentos de la propia persona que el personal
 * compartió con su audiencia. Los documentos de contrato se suman cuando haya cómo subirlos; hasta entonces el portal
 * los trata como inexistentes.
 */
const PORTAL_OPEN_PURPOSES: ReadonlySet<StoredFile['purpose']> = new Set<StoredFile['purpose']>(['TicketPhoto', 'PersonDocument']);

const notFound = () => new NotFoundException({ error: 'FILE_NOT_FOUND', message: 'El archivo no existe.' });
const originForbidden = () =>
  new ForbiddenException({ error: 'FILE_ORIGIN_FORBIDDEN', message: 'El archivo solo se abre desde la aplicación.' });

/**
 * Apertura de un archivo privado por el personal (plan de documentos, §4.1 a §4.4; ADR-0024). En orden:
 *
 * 1. La fila original, con el filtro de inmobiliaria: de otra inmobiliaria, inexistente, eliminada o pendiente es el
 *    mismo 404, con la misma consulta (ni el mensaje ni el tiempo distinguen «es de otra» de «no existe»).
 * 2. La clave maestra lista (si no, 503 `FILES_KEY_UNAVAILABLE`, sin tocar nada).
 * 3. De dónde viene el pedido: de otro sitio o desde una página que no es la aplicación, 403 `FILE_ORIGIN_FORBIDDEN`.
 * 4. `FileAccessPolicy` sobre el original: el rol del propósito (403 `FORBIDDEN`) y la política (403 `READ_FORBIDDEN`).
 * 5. La entidad dueña viva en la inmobiliaria (404). Recién después, si se pidió, la miniatura (404 si no hay).
 * 6. Un lugar en el carril de memoria (503 `FILES_BUSY`).
 * 7. La fila `Granted` del registro, antes de leer nada: en una transacción con un bloqueo por usuario que primero
 *    cuenta los documentos distintos de las últimas 24 horas (429 `FILE_VOLUME_LIMIT` al tope). Si no se puede
 *    escribir, 503 `ACCESS_LOG_UNAVAILABLE` y no se entrega nada.
 * 8. El objeto: su hash, su descifrado y la etiqueta (500 `FILE_INTEGRITY_ERROR`, con la fila `DECRYPT_FAILED`).
 *
 * La clase de un archivo sale de su propósito (`PURPOSE_RULES`), no de la columna. Los rechazos dejan su fila
 * `Denied` (los 404 de ids que no existen, con tope por usuario); en clase B no se registran las miniaturas concedidas.
 */
@Injectable()
export class FileAccessService {
  private readonly logger = new Logger(FileAccessService.name);
  private readonly documents = new WeightedSemaphore(DOCUMENT_LANE.capacity, DOCUMENT_LANE);
  private readonly thumbnails = new WeightedSemaphore(THUMBNAIL_LANE.capacity, THUMBNAIL_LANE);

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

  /** Bytes tomados en los dos carriles: vuelve a cero cuando no hay descargas en curso. */
  get inFlightBytes(): number {
    return this.documents.inFlight + this.thumbnails.inFlight;
  }

  async open(request: OpenRequest): Promise<OpenedFile> {
    return this.openFile(request, {
      actor: this.staffActor(),
      authorize: (file) => this.staffDenial(file),
      staffUserId: this.tenantContext.getUserId() ?? null,
    });
  }

  /**
   * Apertura por el portal (plan de documentos, §4.1): los mismos pasos que la del personal, con la regla del portal
   * (`checkPortal`). Quien resuelve los hechos del negocio (si el reclamo le es visible a la persona y si el
   * comentario es una nota interna, las partes de un contrato) es quien llama, que conoce esas reglas. Hacia afuera
   * todo rechazo es el mismo 404 de un archivo que no existe; en el registro queda el motivo. Los archivos de clase A
   * del portal no cuentan para el tope de volumen del personal.
   */
  async openForPortal(
    request: OpenRequest,
    principal: { personId: string; audiences: readonly PortalAudience[] },
    resolveFacts: (file: StoredFile) => Promise<PortalFacts>,
  ): Promise<OpenedFile> {
    return this.openFile(request, {
      actor: { type: 'Portal', id: principal.personId, role: null },
      authorize: async (file) => {
        if (!PORTAL_OPEN_PURPOSES.has(file.purpose)) return { reason: 'NOT_OWNER', error: notFound() };
        const facts = await resolveFacts(file);
        // Quien accede a dos portales abre lo que esté compartido con cualquiera de sus audiencias; sin ninguna, nada.
        let reason: PortalDenial = 'NOT_OWNER';
        for (const audience of principal.audiences) {
          const decision = checkPortal({ personId: principal.personId, audience }, file, facts);
          if (decision.allowed) return null;
          reason = decision.reason;
        }
        return { reason, error: notFound() };
      },
      staffUserId: null,
      authorizeFirst: true,
      // El inquilino pierde el acceso en cuanto el reclamo deja de serle visible: ninguna copia en la caché del navegador.
      cacheControl: 'no-store',
    });
  }

  private async openFile(request: OpenRequest, access: AccessMode): Promise<OpenedFile> {
    const tenantId = this.requireTenant();
    const wantsInline = request.disposition === 'inline';
    const log = this.logger_(tenantId, wantsInline ? 'View' : 'Download', request.userAgent ?? null, access.actor);

    const file = await this.findOriginal(request.fileId);
    if (!file) return log.deny(UUID.test(request.fileId) ? request.fileId : null, 'NOT_FOUND', notFound());
    if (file.deletedAt) return log.deny(file.id, 'DELETED', notFound());

    // El portal decide antes la pertenencia: quien no es dueño recibe el mismo 404 que un id inexistente, no un 403 ni un 503.
    const early = access.authorizeFirst ? await access.authorize(file) : null;
    if (early) return log.deny(file.id, early.reason, early.error);

    const state = await this.keyring.verify();
    if (state !== 'ready') return log.deny(file.id, 'KEY_UNAVAILABLE', new FileKeyUnavailableError(state));
    if (!requestOriginAllowed(request.fetchSite, request.referer, allowedWebOrigins())) {
      return log.deny(file.id, 'ORIGIN', originForbidden());
    }

    const denial = access.authorizeFirst ? null : await access.authorize(file);
    if (denial) return log.deny(file.id, denial.reason, denial.error);
    if (!(await this.owners.exists(file.ownerType, file.ownerId, tenantId)) || !(await this.owners.linked(file))) {
      return log.deny(file.id, 'NOT_OWNER', notFound());
    }
    const target = request.variant === 'thumb' ? await this.findThumbnail(file.id) : file;
    if (!target) return log.deny(file.id, 'NOT_FOUND', notFound());
    // Un PDF pedido en línea se entrega como adjunto: queda registrado como descarga, no como vista.
    const inline = wantsInline && target.mimeType.startsWith('image/');
    log.setAction(inline ? 'View' : 'Download');

    const dataClass = PURPOSE_RULES[file.purpose].dataClass;
    const isOriginal = target === file;
    let lease: Lease;
    try {
      lease = await (isOriginal ? this.documents : this.thumbnails).acquire(target.storedBytes + target.sizeBytes);
    } catch (err) {
      if (err instanceof FilesBusyError) return log.deny(file.id, 'BUSY', err);
      throw err;
    }

    try {
      const actorId = access.staffUserId;
      const limits = volumeLimits();
      const counted = dataClass === 'Sensible' && isOriginal && actorId !== null;
      if (dataClass === 'Sensible' || isOriginal) {
        let outcome: 'granted' | 'volume';
        try {
          outcome = await this.accessLog.grant(
            log.entry(file.id, 'Granted'),
            counted ? { limit: limits.dailyLimit, since: new Date(Date.now() - DAY_MS) } : undefined,
          );
        } catch (err) {
          this.logger.error(`No se pudo registrar un acceso concedido (tenant=${tenantId} archivo=${file.id}): ${(err as Error).name}`);
          throw new ServiceUnavailableException({ error: 'ACCESS_LOG_UNAVAILABLE', message: 'No se pudo registrar el acceso: el archivo no se entrega.' });
        }
        if (outcome === 'volume') {
          return await log.deny(
            file.id,
            'VOLUME',
            new HttpException({ error: 'FILE_VOLUME_LIMIT', message: 'Abriste demasiados documentos hoy. Probá de nuevo mañana.' }, HttpStatus.TOO_MANY_REQUESTS),
          );
        }
      }

      let content: Buffer;
      let name: string | null;
      try {
        ({ content, name } = await this.read(file, target));
      } catch (err) {
        if (err instanceof FileIntegrityError) {
          this.logger.error(`ALERTA archivo que no verifica: tenant=${tenantId} archivo=${target.id} motivo=${err.reason}`);
          return await log.deny(file.id, 'DECRYPT_FAILED', err);
        }
        if (err instanceof FileKeyUnavailableError) return await log.deny(file.id, 'KEY_UNAVAILABLE', err);
        if (err instanceof ObjectMissingError || err instanceof StorageUnavailableError) return await log.deny(file.id, 'STORAGE', err);
        throw err;
      }
      if (counted && actorId) await this.alertOnVolume(tenantId, actorId, limits.hourlyAlert);

      // Un PDF se descarga siempre: el visor de PDF del navegador no corre bajo la CSP con `sandbox` (ADR-0024).
      const disposition = inline ? 'inline' : 'attachment';
      return {
        content,
        mimeType: target.mimeType,
        fileName: downloadName(name, target.mimeType),
        cacheControl: access.cacheControl ?? cacheControlFor(dataClass, target.mimeType),
        disposition,
        release: lease.release,
      };
    } catch (err) {
      lease.release();
      throw err;
    }
  }

  /**
   * Metadatos de un archivo para el personal. Misma pertenencia y mismo 404 que la apertura; el rol del propósito
   * se exige (403), pero la política de lectura no: quien no puede abrirlo ve tipo, fecha y tamaño, sin el nombre
   * original ni la posibilidad de abrirlo. Registra los rechazos y la entrega del nombre de un documento (acción
   * `Meta`); lo que no lleva nombre de un documento no deja fila. No cuenta para el volumen.
   */
  async describe(fileId: string, userAgent: string | null = null): Promise<FileSummary> {
    const tenantId = this.requireTenant();
    const log = this.logger_(tenantId, 'Meta', userAgent);
    const file = await this.findOriginal(fileId);
    if (!file) return log.deny(UUID.test(fileId) ? fileId : null, 'NOT_FOUND', notFound());
    if (file.deletedAt) return log.deny(file.id, 'DELETED', notFound());
    const denial = await this.staffDenial(file);
    if (denial?.reason === 'ROLE') return log.deny(file.id, 'ROLE', denial.error);
    if (!(await this.owners.exists(file.ownerType, file.ownerId, tenantId)) || !(await this.owners.linked(file))) {
      return log.deny(file.id, 'NOT_OWNER', notFound());
    }
    const dataClass = PURPOSE_RULES[file.purpose].dataClass;
    const canOpen = !denial;
    let originalName: string | null = null;
    if (canOpen && file.nameEnc) {
      originalName = await this.crypto.openName(file.nameEnc, file.dekWrapped, this.ref(file));
      if (dataClass === 'Sensible') {
        try {
          await this.accessLog.record(log.entry(file.id, 'Granted'));
        } catch {
          throw new ServiceUnavailableException({ error: 'ACCESS_LOG_UNAVAILABLE', message: 'No se pudo registrar el acceso: el archivo no se entrega.' });
        }
      }
    }
    const thumbnails = await this.prisma.client.storedFile.count({ where: { parentId: file.id, variant: 'Miniatura' } });
    return {
      id: file.id,
      purpose: file.purpose,
      dataClass,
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

  /** Arma las filas del registro de un pedido y registra los rechazos (los 404 de ids inexistentes, con tope). */
  private logger_(tenantId: string, action: AccessAction, userAgent: string | null, actor: AccessActor = this.staffActor()) {
    let current = action;
    const entry = (subjectId: string | null, outcome: 'Granted' | 'Denied', reason?: AccessReason): AccessEntry => ({
      tenantId,
      resource: 'file',
      subjectId,
      actor,
      action: current,
      outcome,
      reason: reason ?? null,
      ipAddress: this.tenantContext.getIpAddress() ?? null,
      userAgent,
    });
    const deny = async (subjectId: string | null, reason: AccessReason, error: Error): Promise<never> => {
      const denied = entry(subjectId, 'Denied', reason);
      if (reason === 'NOT_FOUND') await this.accessLog.recordNotFound(denied);
      else if (reason === 'BUSY') await this.accessLog.recordBusy(denied);
      else await this.accessLog.recordQuietly(denied);
      throw error;
    };
    const setAction = (next: AccessAction) => {
      current = next;
    };
    return { entry, deny, setAction };
  }

  private staffActor(): AccessActor {
    return { type: 'Staff', id: this.tenantContext.getUserId() ?? null, role: userRolesLabel(this.tenantContext.getUserRoles()) };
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
    const roles = this.tenantContext.getUserRoles();
    const rule = PURPOSE_RULES[file.purpose];
    let policy: ReadPolicy | null = null;
    if (rule.readResource && roles.length && !roles.includes(UserRole.Admin)) {
      try {
        policy = await this.policies.getPolicy(file.tenantId);
      } catch (err) {
        this.logger.error(`No se pudo cargar la política de lectura (tenant=${file.tenantId}): ${(err as Error).message}`);
      }
    }
    const decision = checkStaff({ roles, policy }, file);
    if (decision.allowed) return null;
    if (decision.reason === 'ROLE') {
      return { reason: 'ROLE', error: new ForbiddenException({ error: 'FORBIDDEN', message: 'No tenés permiso para hacer esto.' }) };
    }
    return {
      reason: 'POLICY',
      error: new ForbiddenException({
        error: 'READ_FORBIDDEN', params: { resource: rule.readResource },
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
      const admins = await db.user.findMany({ where: { tenantId, isActive: true, roles: { has: UserRole.Admin } }, select: { id: true } });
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
