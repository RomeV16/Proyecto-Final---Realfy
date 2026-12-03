import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import sharp from 'sharp';
import { userRolesLabel } from '@realfy/shared';
import type { FileOwnerType, FilePurpose, FileVariant, SealedFile } from '../file-crypto/envelope';
import { FileTooLargeError } from '../file-crypto/errors';
import { FileCryptoService, type FileRef } from '../file-crypto/file-crypto.service';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { includeDeleted, softDeleteData } from '../prisma/soft-delete';
import { OBJECT_STORAGE, type ObjectStorage, privateObjectKey } from '../storage/object-storage';
import { TenantContextService } from '../tenant/tenant-context.service';
import type { PortalAudience } from './file-access.policy';
import { FileOwners } from './file-owners';
import { MAX_UPLOAD_BYTES, PURPOSE_RULES, type PurposeRule, maxBytesFor } from './file-purposes';
import { downloadName } from './download-headers';
import { PdfInspector } from './pdf-inspector';
import { assertDecodedWithinBudget, DecodedBudgetExceededError } from './pdf-decode-budget';
import { type Sniffed, pdfRejection, pdfTooLargeUncompressedError, sniffFile } from './sniff';
import { MAIL_ACTOR, PdfUploadLimiter } from './upload-limiter';

export interface StoreFileInput {
  purpose: FilePurpose;
  /** Entidad dueña; su tipo lo fija el propósito. */
  ownerId: string;
  content: Buffer;
  /** Nombre que mandó el navegador: solo para mostrar, se sanea y se guarda cifrado. */
  originalName?: string | null;
  uploadedByPersonId?: string | null;
  sharedWith?: PortalAudience[];
  /**
   * `mail`: el PDF llegó por el buzón de boletas (remitente externo): cupo propio, aparte del personal.
   * `migration`: lo guarda el comando de migración de archivos anteriores, que no tiene usuario ni cupo por minuto.
   */
  channel?: 'mail' | 'migration';
}

export interface StoredFileIds {
  id: string;
  /** Fila de la miniatura, si el propósito la lleva y el contenido es una imagen. */
  thumbnailId: string | null;
}

/** Un objeto listo para guardar: su contenido en claro y lo que va a la fila. */
interface PreparedObject {
  id: string;
  variant: FileVariant;
  body: Buffer;
  mimeType: string;
  width: number | null;
  height: number | null;
  name?: string;
}

/** Un archivo validado, recodificado y cifrado, todavía sin guardar (ver `FileService.prepare`). */
export interface PreparedUpload {
  readonly input: StoreFileInput;
  readonly tenantId: string;
  readonly rule: (typeof PURPOSE_RULES)[FilePurpose];
  readonly objects: PreparedObject[];
  readonly sealed: SealedFile[];
  /** Los ids que van a tener el archivo y su miniatura: se conocen antes de guardar. */
  readonly ids: StoredFileIds;
  /** Borra del proceso los bytes en claro si el archivo no se va a guardar. */
  discard: () => void;
}

const IMAGE_INPUTS = ['jpeg', 'png', 'webp'] as const;

/**
 * Almacén de archivos privados (ADR-0024): guarda cada archivo cifrado con su propia clave de datos en el bucket
 * privado, con una clave opaca, y deja en `stored_files` lo necesario para abrirlo y decidir quién puede.
 *
 * - El tipo sale del contenido (lista blanca de `sniff.ts`); las imágenes se recodifican siempre (sin EXIF ni GPS,
 *   y sin lo que un archivo políglota traiga escondido). Un PDF pasa una barrera barata en los bytes y después la
 *   revisión que decide, en un hilo aparte (`pdf-inspector.ts`): la estructura completa y pdf.js, según la regla de
 *   PDF del propósito. Tiene su tope por propósito y un límite de PDF por minuto por usuario y por inmobiliaria.
 * - La clase, el tipo de dueño, los tipos admitidos y la miniatura los fija el propósito en el código.
 * - El nombre original se sanea, toma la extensión del tipo detectado y se guarda cifrado con la clave de datos.
 * - La inmobiliaria es la del pedido (o del proceso) en curso: nunca un dato de quien llama.
 *
 * Primero se escriben los objetos y después las filas, en una transacción con la fila del registro de accesos. Si
 * la base falla, los objetos recién escritos se borran (un objeto suelto no se puede abrir sin su fila).
 */
@Injectable()
export class FileService {
  private readonly logger = new Logger(FileService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly crypto: FileCryptoService,
    private readonly media: MediaService,
    private readonly owners: FileOwners,
    private readonly pdfInspector: PdfInspector,
    private readonly uploadLimiter: PdfUploadLimiter,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  async store(input: StoreFileInput): Promise<StoredFileIds> {
    return this.commit(await this.prepare(input, { checkOwner: true }));
  }

  private async assertOwner(ownerType: FileOwnerType, ownerId: string, tenantId: string): Promise<void> {
    if (!(await this.owners.exists(ownerType, ownerId, tenantId))) {
      throw new NotFoundException({ error: 'FILE_OWNER_NOT_FOUND', message: 'No se encontró a quién pertenece el archivo.' });
    }
  }

  /**
   * El rechazo temprano y barato: el propósito, el tope y el tipo por contenido, sin recodificar ni cifrar. Lo llaman
   * los controladores antes de buscar nada en la base; `prepare` lo repite.
   */
  validate(purpose: FilePurpose, content: Buffer | undefined | null): { rule: PurposeRule; sniffed: Sniffed } {
    const rule = PURPOSE_RULES[purpose];
    if (!rule || rule.kinds.length === 0) {
      throw new BadRequestException({ error: 'FILE_PURPOSE_NOT_ENABLED', message: 'Este tipo de archivo todavía no se puede guardar.' });
    }
    // El tope mayor antes de mirar el contenido: no se recorre un archivo que de todos modos se rechaza.
    if (content && content.length > MAX_UPLOAD_BYTES) throw new FileTooLargeError(MAX_UPLOAD_BYTES);
    const sniffed = sniffFile(content, rule.kinds, rule.pdf);
    const limit = maxBytesFor(rule, sniffed.kind);
    if (content && content.length > limit) throw new FileTooLargeError(limit);
    return { rule, sniffed };
  }

  /**
   * Primera mitad de `store`: valida el contenido (tipo por contenido, tope, PDF), recodifica las imágenes y cifra,
   * sin escribir nada ni mirar al dueño. Sirve a los flujos que crean al dueño en el mismo pedido (un reclamo con su
   * foto): un archivo ilegible se rechaza antes de crear nada. El dueño puede no existir todavía (su id se fija de
   * antemano), pero tiene que existir cuando se llama a `commit`. Si no se va a guardar, `discard()` borra los bytes.
   */
  async prepare(input: StoreFileInput, options: { checkOwner?: boolean } = {}): Promise<PreparedUpload> {
    const tenantId = this.requireTenant();
    const { rule, sniffed } = this.validate(input.purpose, input.content);
    if (sniffed.kind === 'pdf') {
      // Cada PDF ocupa un hilo de revisión: primero el límite por minuto (429), después el hilo (503 si está lleno).
      if (input.channel !== 'migration') this.uploadLimiter.take(tenantId, this.actorKey(input));
      if (rule.pdf.maxDecodedBytes) {
        try {
          await assertDecodedWithinBudget(input.content, rule.pdf.maxDecodedBytes);
        } catch (error) {
          if (!(error instanceof DecodedBudgetExceededError)) throw error;
          this.logger.warn(`PDF rejected: decoded size over the limit (purpose=${input.purpose} tenantId=${tenantId} sizeBytes=${input.content.length})`);
          throw pdfTooLargeUncompressedError();
        }
      }
      // La revisión que decide: la estructura completa y pdf.js, en un hilo aparte con tiempo máximo.
      const inspection = await this.pdfInspector.inspect(input.content, rule.pdf, { tenant: tenantId });
      if (!inspection.ok && inspection.transient) {
        // El apagado, el hilo que no arranca o que terminó no dependen del archivo: no es un rechazo, se reintenta.
        throw new ServiceUnavailableException({ error: 'PDF_REVIEW_UNAVAILABLE', message: 'La revisión de PDF no está disponible un momento: probá de nuevo en unos segundos.' });
      }
      if (!inspection.ok) throw pdfRejection(inspection.cause);
    }
    // Con el dueño ya existente (`store`), se comprueba antes de recodificar y cifrar.
    if (options.checkOwner) await this.assertOwner(rule.ownerType, input.ownerId, tenantId);

    const objects = await this.prepareObjects(input, sniffed.isImage, sniffed.mimeType, rule.thumbnail);
    const ref = (o: PreparedObject): FileRef => ({
      fileId: o.id,
      purpose: input.purpose,
      variant: o.variant,
      ownerType: rule.ownerType,
      ownerId: input.ownerId,
    });
    const sealed: SealedFile[] = [];
    try {
      for (const o of objects) sealed.push(await this.crypto.seal(o.body, ref(o), o.name ? { name: o.name } : {}));
    } catch (err) {
      for (const o of objects) o.body.fill(0);
      throw err;
    }
    return {
      input,
      tenantId,
      rule,
      objects,
      sealed,
      ids: { id: objects[0].id, thumbnailId: objects[1]?.id ?? null },
      discard: () => {
        for (const o of objects) o.body.fill(0);
      },
    };
  }

  /**
   * Segunda mitad de `store`: comprueba al dueño, escribe los objetos y después las filas, en una transacción con la
   * del registro de accesos. `inTransaction` corre en esa misma transacción (la fila de negocio que apunta al
   * archivo): si falla, no queda ni el archivo ni la fila, y los objetos escritos se borran.
   */
  async commit(
    prepared: PreparedUpload,
    inTransaction?: (tx: any, ids: StoredFileIds) => Promise<void>,
    options: { ownerCreatedInTransaction?: boolean } = {},
  ): Promise<StoredFileIds> {
    const { input, tenantId, rule, objects, sealed, ids } = prepared;
    const written: string[] = [];
    try {
      // Si `inTransaction` crea al dueño, no existe todavía: la fila de negocio y el archivo entran juntos o no entran.
      if (!options.ownerCreatedInTransaction) await this.assertOwner(rule.ownerType, input.ownerId, tenantId);
      for (const [i, o] of objects.entries()) {
        const key = privateObjectKey(tenantId, o.id);
        await this.storage.put('private', key, sealed[i].object, { contentType: 'application/octet-stream' });
        written.push(key);
      }
      const [original] = objects;
      const uploadedById = this.tenantContext.getUserId() ?? null;
      await this.prisma.client.$transaction(async (tx) => {
        for (const [i, o] of objects.entries()) {
          await tx.storedFile.create({
            data: {
              id: o.id,
              tenantId,
              ownerType: rule.ownerType,
              ownerId: input.ownerId,
              purpose: input.purpose,
              dataClass: rule.dataClass,
              variant: o.variant,
              parentId: o.variant === 'Miniatura' ? original.id : null,
              objectKey: written[i],
              mimeType: o.mimeType,
              sizeBytes: o.body.length,
              storedBytes: sealed[i].object.length,
              storedSha256: createHash('sha256').update(sealed[i].object).digest('hex'),
              dekWrapped: new Uint8Array(sealed[i].envelope),
              nameEnc: sealed[i].name ? new Uint8Array(sealed[i].name) : null,
              width: o.width,
              height: o.height,
              sharedWith: input.sharedWith ?? [],
              uploadedById,
              uploadedByPersonId: input.uploadedByPersonId ?? null,
            },
          });
        }
        await tx.sensitiveAccessLog.create({
          data: {
            tenantId,
            resource: 'file',
            subjectId: original.id,
            actorType: input.uploadedByPersonId ? 'Portal' : uploadedById ? 'Staff' : 'System',
            actorId: input.uploadedByPersonId ?? uploadedById,
            actorRole: userRolesLabel(this.tenantContext.getUserRoles()),
            action: 'Upload',
            outcome: 'Granted',
            ipAddress: this.tenantContext.getIpAddress() ?? null,
          },
        });
        if (input.sharedWith?.length) {
          // Subir ya compartido también es compartir: queda la fila `Share`, como en el PATCH.
          await tx.sensitiveAccessLog.create({
            data: {
              tenantId,
              resource: 'file',
              subjectId: original.id,
              actorType: input.uploadedByPersonId ? 'Portal' : uploadedById ? 'Staff' : 'System',
              actorId: input.uploadedByPersonId ?? uploadedById,
              actorRole: userRolesLabel(this.tenantContext.getUserRoles()),
              action: 'Share',
              outcome: 'Granted',
              ipAddress: this.tenantContext.getIpAddress() ?? null,
            },
          });
        }
        if (inTransaction) await inTransaction(tx, ids);
      });
      return ids;
    } catch (err) {
      for (const key of written) {
        await this.storage.delete('private', key).catch(() => this.logger.warn(`OBJETO_HUERFANO bucket=private clave=${key}`));
      }
      throw err;
    } finally {
      prepared.discard();
    }
  }

  /**
   * Eliminación lógica del archivo y de su miniatura (ADR-0020): las filas quedan, el objeto también (la purga es
   * un procedimiento aparte). Desde ese momento la apertura responde 404.
   */
  async remove(fileId: string, outer?: Pick<PrismaService['client'], 'storedFile' | 'sensitiveAccessLog'>): Promise<void> {
    const tenantId = this.requireTenant();
    const userId = this.tenantContext.getUserId() ?? null;
    const found = await (outer ?? this.prisma.client).storedFile.findFirst({ where: { id: fileId, variant: 'Original' }, select: { id: true } });
    if (!found) throw new NotFoundException({ error: 'FILE_NOT_FOUND', message: 'El archivo no existe.' });
    const run = async (tx: Pick<PrismaService['client'], 'storedFile' | 'sensitiveAccessLog'>) => {
      await tx.storedFile.updateMany({ where: { parentId: fileId }, data: softDeleteData(userId) });
      await tx.storedFile.updateMany({ where: { id: fileId }, data: softDeleteData(userId) });
      await tx.sensitiveAccessLog.create({
        data: {
          tenantId,
          resource: 'file',
          subjectId: fileId,
          actorType: userId ? 'Staff' : 'System',
          actorId: userId,
          actorRole: userRolesLabel(this.tenantContext.getUserRoles()),
          action: 'Delete',
          outcome: 'Granted',
          ipAddress: this.tenantContext.getIpAddress() ?? null,
        },
      });
    };
    // Con una transacción de quien llama, la marca y la fila `Delete` van junto con lo que esa transacción haga.
    if (outer) await run(outer);
    else await this.prisma.client.$transaction(run);
  }

  /**
   * Cambia con quién del portal se comparte un archivo. Deja una fila `Share` (se agrega una audiencia) o `Unshare`
   * (se quita una) por cada cambio. 404 si el archivo no existe o está eliminado.
   */
  async setSharedWith(fileId: string, sharedWith: PortalAudience[]): Promise<void> {
    const tenantId = this.requireTenant();
    const userId = this.tenantContext.getUserId() ?? null;
    const found = await this.prisma.client.storedFile.findFirst({ where: { id: fileId, variant: 'Original' }, select: { sharedWith: true } });
    if (!found) throw new NotFoundException({ error: 'FILE_NOT_FOUND', message: 'El archivo no existe.' });
    const next = [...new Set(sharedWith)];
    const added = next.filter((a) => !found.sharedWith.includes(a));
    const removed = found.sharedWith.filter((a) => !next.includes(a));
    if (added.length === 0 && removed.length === 0) return;
    await this.prisma.client.$transaction(async (tx) => {
      await tx.storedFile.updateMany({ where: { id: fileId }, data: { sharedWith: next } });
      for (const action of [added.length ? 'Share' : null, removed.length ? 'Unshare' : null]) {
        if (!action) continue;
        await tx.sensitiveAccessLog.create({
          data: {
            tenantId,
            resource: 'file',
            subjectId: fileId,
            actorType: userId ? 'Staff' : 'System',
            actorId: userId,
            actorRole: userRolesLabel(this.tenantContext.getUserRoles()),
            action,
            outcome: 'Granted',
            ipAddress: this.tenantContext.getIpAddress() ?? null,
          },
        });
      }
    });
  }

  /**
   * Cambio legítimo de dueño (la fusión de personas): vuelve a envolver la clave de datos del archivo, y de su
   * miniatura si la tiene, para el dueño nuevo, sin recifrar el contenido, y repunta la fila en la misma
   * transacción `tx` que quien llama (el sobre y el dueño de la fila nunca quedan distintos). Incluye lo eliminado:
   * si el archivo vuelve (la persona se restaura), su sobre ya es el del dueño vigente. Falla cerrado: sin clave
   * maestra, con un sobre que no abre o si otro proceso cambió el sobre entre la lectura y la escritura, lanza el
   * error y la transacción de quien llama se deshace.
   */
  async reassignOwner(tx: Pick<PrismaService['client'], 'storedFile' | 'sensitiveAccessLog'>, fileId: string, newOwnerId: string): Promise<void> {
    const tenantId = this.requireTenant();
    const rows = await tx.storedFile.findMany({ where: { OR: [{ id: fileId }, { parentId: fileId }], ...includeDeleted() } });
    if (rows.length === 0) throw new NotFoundException({ error: 'FILE_NOT_FOUND', message: 'El archivo no existe.' });
    for (const row of rows) {
      const ref: FileRef = { fileId: row.id, purpose: row.purpose, variant: row.variant, ownerType: row.ownerType, ownerId: row.ownerId };
      const next = await this.crypto.rewrap(row.dekWrapped, ref, { owner: { ownerType: row.ownerType, ownerId: newOwnerId } });
      const changed = await tx.storedFile.updateMany({
        where: { id: row.id, dekWrapped: new Uint8Array(next.previous), ...includeDeleted() },
        data: { ownerId: newOwnerId, dekWrapped: new Uint8Array(next.envelope) },
      });
      if (changed.count !== 1) {
        throw new ConflictException({ error: 'FILE_CHANGED_CONCURRENTLY', message: 'El archivo cambió mientras se unía: volvé a intentarlo.' });
      }
    }
    const userId = this.tenantContext.getUserId() ?? null;
    await tx.sensitiveAccessLog.create({
      data: {
        tenantId,
        resource: 'file',
        subjectId: fileId,
        actorType: userId ? 'Staff' : 'System',
        actorId: userId,
        actorRole: userRolesLabel(this.tenantContext.getUserRoles()),
        action: 'Rewrap',
        outcome: 'Granted',
        ipAddress: this.tenantContext.getIpAddress() ?? null,
      },
    });
  }

  /** Quién sube, para el límite por minuto: la persona del portal, el usuario del personal o el sistema. */
  private actorKey(input: StoreFileInput): string {
    if (input.uploadedByPersonId) return `portal:${input.uploadedByPersonId}`;
    if (input.channel === 'mail') return MAIL_ACTOR;
    const userId = this.tenantContext.getUserId();
    return userId ? `staff:${userId}` : 'system';
  }

  private requireTenant(): string {
    const tenantId = this.tenantContext.getTenantId();
    if (!tenantId) throw new ForbiddenException({ error: 'TENANT_CONTEXT_REQUIRED', message: 'Tenant context is required' });
    return tenantId;
  }

  /** Original (recodificado si es imagen) y, si corresponde, su miniatura. */
  private async prepareObjects(input: StoreFileInput, isImage: boolean, mimeType: string, withThumbnail: boolean): Promise<PreparedObject[]> {
    const id = randomUUID();
    const name = input.originalName ? downloadName(input.originalName, isImage ? 'image/jpeg' : mimeType) : undefined;
    if (!isImage) {
      return [{ id, variant: 'Original', body: Buffer.from(input.content), mimeType, width: null, height: null, name }];
    }
    const image = await this.media.processImage({ buffer: input.content }, IMAGE_INPUTS);
    const objects: PreparedObject[] = [
      { id, variant: 'Original', body: image.original, mimeType: 'image/jpeg', width: image.width, height: image.height, name },
    ];
    if (withThumbnail) {
      const meta = await sharp(image.thumbnail).metadata();
      objects.push({
        id: randomUUID(),
        variant: 'Miniatura',
        body: image.thumbnail,
        mimeType: 'image/jpeg',
        width: meta.width ?? null,
        height: meta.height ?? null,
      });
    } else {
      image.thumbnail.fill(0);
    }
    return objects;
  }
}
