import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { StoredFile } from '@prisma/client';
import { byCode } from '../compare';
import { FileIntegrityError } from '../file-crypto/errors';
import { FileCryptoService } from '../file-crypto/file-crypto.service';
import { PrismaService } from '../prisma/prisma.service';
import { includeDeleted } from '../prisma/soft-delete';
import { OBJECT_STORAGE, type ObjectStorage } from '../storage/object-storage';
import { TenantContextService } from '../tenant/tenant-context.service';
import { isPublishedState, liveListingWhere } from '../../modules/listings/publication-state';

/** El navegador y el CDN guardan la foto una hora: es lo que tarda en dejar de verse una foto retirada. */
const PUBLIC_CACHE_CONTROL = 'public, max-age=3600';

export interface PublicMediaSyncResult {
  /** Copias públicas creadas en esta pasada. */
  published: number;
  /** Copias públicas retiradas en esta pasada. */
  removed: number;
  /** Objetos que no se pudieron copiar o retirar: la próxima pasada los reintenta. */
  failed: number;
}

const EMPTY: PublicMediaSyncResult = { published: 0, removed: 0, failed: 0 };

/**
 * Copia pública de las fotos de las propiedades publicadas (ADR-0024, plan de documentos §5).
 *
 * El original cifrado nunca sale del bucket privado. Mientras la propiedad está publicada (un aviso `Publicado`, sin
 * vencer, de una operación `Disponible`, la propiedad sin eliminar: `publication-state.ts`) cada foto viva, original
 * y miniatura, tiene una copia en claro en el bucket público con una clave aleatoria (`m/<uuid>.jpg`, `m/<uuid>-t.jpg`)
 * que no lleva inmobiliaria ni propiedad. Al dejar de estarlo, la copia se borra del bucket y la fila pierde la clave:
 * al publicar otra vez nace una clave nueva, así un enlace viejo filtrado no vuelve a servir.
 *
 * `syncProperty` es idempotente: calcula el estado deseado y lo compara con el real, así que se puede llamar desde
 * cada lugar que cambia algo (avisos, estado de la operación, fotos, baja y restauración) y desde la pasada
 * periódica que cubre los vencimientos. Lo que falla no corta nada: la fila conserva la clave hasta que el borrado
 * del objeto salió bien, y la próxima pasada lo reintenta.
 *
 * Es el único lugar que lee objetos privados sin pasar por `FileAccessService`: lo hace el sistema, solo para fotos
 * de propiedades publicadas por la inmobiliaria, y deja una fila `Share` o `Unshare` en el registro de accesos.
 */
@Injectable()
export class PublicMediaService {
  private readonly logger = new Logger(PublicMediaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly crypto: FileCryptoService,
    private readonly config: ConfigService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  /**
   * Dirección pública de una copia: `PUBLIC_MEDIA_BASE_URL` (el dominio de medios, con el bucket si hace falta) más
   * la clave. Sin esa variable se usa el bucket público del propio almacenamiento. `null` si no hay clave o no hay
   * de dónde armar la dirección.
   */
  publicUrl(publicKey: string | null | undefined): string | null {
    if (!publicKey) return null;
    const configured = this.config.get<string>('PUBLIC_MEDIA_BASE_URL')?.trim();
    const endpoint = this.config.get<string>('S3_ENDPOINT')?.trim();
    const bucket = this.config.get<string>('S3_PUBLIC_BUCKET', 'realfy-public');
    const base = configured || (endpoint ? `${endpoint.replace(/\/+$/, '')}/${bucket}` : '');
    return base ? `${base.replace(/\/+$/, '')}/${publicKey}` : null;
  }

  /** Deja las copias públicas de una propiedad como corresponde a su estado actual. Dentro del contexto de la inmobiliaria. */
  async syncProperty(propertyId: string): Promise<PublicMediaSyncResult> {
    const tenantId = this.tenantContext.getTenantId();
    if (!tenantId) return { ...EMPTY };
    const db = this.prisma.client;
    const property = await db.property.findFirst({
      where: { id: propertyId, ...includeDeleted() },
      select: {
        deletedAt: true,
        operations: { select: { operationType: true, state: true } },
        listings: { select: { operationType: true, status: true, expiresAt: true } },
        media: { select: { fileId: true, thumbFileId: true } },
      },
    });
    const published = property
      ? isPublishedState({ deleted: property.deletedAt !== null, listings: property.listings, operations: property.operations }, new Date())
      : false;
    const wanted = new Set<string>();
    if (published) {
      for (const m of property?.media ?? []) {
        if (m.fileId) wanted.add(m.fileId);
        if (m.thumbFileId) wanted.add(m.thumbFileId);
      }
    }

    // Todas las filas de fotos de la propiedad, también las eliminadas: la copia de una foto borrada se retira.
    const files = await db.storedFile.findMany({
      where: { ownerType: 'Property', ownerId: propertyId, purpose: 'PropertyPhoto', ...includeDeleted() },
      select: {
        id: true,
        tenantId: true,
        ownerType: true,
        ownerId: true,
        purpose: true,
        variant: true,
        status: true,
        deletedAt: true,
        objectKey: true,
        storedSha256: true,
        dekWrapped: true,
        publicKey: true,
      },
      orderBy: { id: 'asc' },
    });

    const result: PublicMediaSyncResult = { ...EMPTY };
    for (const file of files) {
      const shouldHave = wanted.has(file.id) && file.deletedAt === null && file.status === 'Listo';
      try {
        if (shouldHave && !file.publicKey) {
          if (await this.publish(file)) result.published++;
        } else if (!shouldHave && file.publicKey) {
          await this.unpublish(file, file.publicKey);
          result.removed++;
        }
      } catch (err) {
        result.failed++;
        // Sin datos de la foto: el id del archivo alcanza para encontrarla.
        this.logger.warn(`No se pudo sincronizar la copia pública (archivo=${file.id}): ${(err as Error).message}`);
      }
    }
    return result;
  }

  /**
   * Recorre las propiedades de la inmobiliaria que tienen o deberían tener copias públicas: las que ya las tienen
   * (para retirar las que se vencieron o dejaron de estar disponibles) y las que tienen un aviso vigente (para
   * crearlas). Es lo que cubre los vencimientos, que se evalúan al leer.
   */
  async syncTenant(): Promise<PublicMediaSyncResult> {
    const db = this.prisma.client;
    const withCopy = await db.storedFile.findMany({
      where: { ownerType: 'Property', purpose: 'PropertyPhoto', publicKey: { not: null }, ...includeDeleted() },
      select: { ownerId: true },
      distinct: ['ownerId'],
      take: 5000,
    });
    const live = await db.propertyListing.findMany({
      where: liveListingWhere(new Date()),
      select: { propertyId: true },
      distinct: ['propertyId'],
      take: 5000,
    });
    const ids = [...new Set([...withCopy.map((f) => f.ownerId), ...live.map((l) => l.propertyId)])].sort(byCode);
    const total: PublicMediaSyncResult = { ...EMPTY };
    for (const id of ids) {
      const r = await this.syncProperty(id);
      total.published += r.published;
      total.removed += r.removed;
      total.failed += r.failed;
    }
    return total;
  }

  /** Mismo efecto que `syncProperty`, pero un fallo no corta a quien llama: es lo que una escritura del usuario necesita. */
  async syncPropertyQuietly(propertyId: string): Promise<void> {
    try {
      await this.syncProperty(propertyId);
    } catch (err) {
      this.logger.warn(`No se pudo sincronizar las fotos públicas (propiedad=${propertyId}): ${(err as Error).message}`);
    }
  }

  private async publish(file: SyncFile): Promise<boolean> {
    const object = await this.storage.get('private', file.objectKey);
    if (createHash('sha256').update(object).digest('hex') !== file.storedSha256) throw new FileIntegrityError('authentication');
    const content = await this.crypto.open(object, file.dekWrapped, {
      fileId: file.id,
      purpose: file.purpose,
      variant: file.variant,
      ownerType: file.ownerType,
      ownerId: file.ownerId,
    });
    const key = `m/${randomUUID()}${file.variant === 'Miniatura' ? '-t' : ''}.jpg`;
    try {
      await this.storage.put('public', key, content, { contentType: 'image/jpeg', cacheControl: PUBLIC_CACHE_CONTROL });
    } finally {
      content.fill(0);
    }
    // Solo si nadie la publicó mientras tanto y la foto sigue viva; si no, la copia recién subida sobra.
    const claimed = await this.prisma.client.storedFile.updateMany({
      where: { id: file.id, publicKey: null, status: 'Listo' },
      data: { publicKey: key, publishedAt: new Date() },
    });
    if (claimed.count === 0) {
      await this.storage.delete('public', key).catch(() => this.logger.warn(`Quedó una copia pública sin fila (clave=${key})`));
      return false;
    }
    await this.record(file, 'Share');
    return true;
  }

  private async unpublish(file: SyncFile, publicKey: string): Promise<void> {
    // Primero el objeto: si el borrado falla la fila conserva la clave y la próxima pasada lo reintenta.
    await this.storage.delete('public', publicKey);
    await this.prisma.client.storedFile.updateMany({
      where: { id: file.id, publicKey, ...includeDeleted() },
      data: { publicKey: null, publishedAt: null },
    });
    await this.record(file, 'Unshare');
  }

  /** Una fila por original; la miniatura acompaña a su original y no suma ruido. */
  private async record(file: SyncFile, action: 'Share' | 'Unshare'): Promise<void> {
    if (file.variant !== 'Original') return;
    await this.prisma.client.sensitiveAccessLog.create({
      data: {
        tenantId: file.tenantId,
        resource: 'file',
        subjectId: file.id,
        actorType: this.tenantContext.getUserId() ? 'Staff' : 'System',
        actorId: this.tenantContext.getUserId() ?? null,
        action,
        outcome: 'Granted',
        reason: null,
      },
    });
  }
}

type SyncFile = Pick<
  StoredFile,
  'id' | 'tenantId' | 'ownerType' | 'ownerId' | 'purpose' | 'variant' | 'objectKey' | 'storedSha256' | 'dekWrapped'
>;
