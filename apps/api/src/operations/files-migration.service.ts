import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { AccessLogService } from '../common/files/access-log.service';
import { FileService } from '../common/files/file.service';
import { PublicMediaService } from '../common/files/public-media.service';
import { FileCryptoService, type FileRef } from '../common/file-crypto/file-crypto.service';
import { assertSafeObjectKey } from '../common/media/object-key';
import { S3Service } from '../common/media/s3.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { includeDeleted } from '../common/prisma/soft-delete';
import { OBJECT_STORAGE, type ObjectStorage } from '../common/storage/object-storage';
import { TenantContextService } from '../common/tenant/tenant-context.service';

/** Lo que migra el comando: cada clase de fila que todavía apunta a un objeto en claro del bucket anterior. */
export const MIGRATION_KINDS = ['persons', 'photos', 'tickets', 'libro-iva', 'bills'] as const;
export type MigrationKind = (typeof MIGRATION_KINDS)[number];

export const DEFAULT_MIGRATION_BATCH = 50;

export interface MigrationOptions {
  /** Solo cuenta y valida; no escribe nada. */
  dryRun: boolean;
  /** Una sola inmobiliaria (su `slug`). */
  tenantSlug?: string | null;
  kinds?: readonly MigrationKind[];
  batch?: number;
  /** Quién corre el comando (solo para los borrados, que dejan una fila del registro de accesos). */
  operator?: string | null;
}

/** Cantidades de una clase. Nunca lleva contenido ni datos personales: solo ids y códigos. */
export interface KindReport {
  kind: MigrationKind;
  /** Filas con objeto en claro y sin archivo cifrado al empezar. */
  pendientes: number;
  /** Filas que esta corrida dejó con archivo cifrado. */
  migradas: number;
  /** Filas que ya tenían archivo cifrado (y conservan el objeto anterior hasta `--delete-legacy`). */
  yaMigradas: number;
  /** Filas cuyo dueño ya no existe o está eliminado: no se migran. */
  sinDueno: number;
  errores: number;
  detalle: Array<{ id: string; codigo: string }>;
}

export interface MigrationReport {
  dryRun: boolean;
  kinds: KindReport[];
  /** Propiedades publicadas cuya copia pública se sincronizó (solo fotos). */
  propiedadesSincronizadas: number;
}

export interface DeleteLegacyReport {
  dryRun: boolean;
  kinds: Array<{
    kind: MigrationKind;
    /** Filas con archivo cifrado verificado y objeto anterior todavía presente. */
    verificadas: number;
    /** Objetos anteriores borrados (originales y miniaturas). */
    objetosBorrados: number;
    /** Filas cuyo objeto anterior ya no estaba. */
    yaBorradas: number;
    errores: number;
    detalle: Array<{ id: string; codigo: string }>;
  }>;
}

interface Candidate {
  kind: MigrationKind;
  id: string;
  tenantId: string;
  ownerId: string;
  /** Dirección o clave guardada en la fila, sin resolver. */
  legacy: { key: string | null; thumbKey: string | null };
  name: string | null;
  fileId: string | null;
  thumbFileId: string | null;
}

/** Un error con un código estable: lo único que el informe muestra de una fila que falló. */
export class MigrationRowError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'MigrationRowError';
  }
}

const PURPOSE: Record<MigrationKind, 'PersonDocument' | 'PropertyPhoto' | 'TicketPhoto' | 'LibroIva' | 'BillPdf'> = {
  persons: 'PersonDocument',
  photos: 'PropertyPhoto',
  tickets: 'TicketPhoto',
  'libro-iva': 'LibroIva',
  bills: 'BillPdf',
};

/** El código de un error cualquiera, sin su mensaje (que puede traer direcciones o datos). */
export function errorCode(err: unknown): string {
  if (err instanceof MigrationRowError) return err.code;
  const response = (err as { response?: { error?: unknown } } | null)?.response;
  if (response && typeof response.error === 'string') return response.error;
  return err instanceof Error ? err.name : typeof err;
}

/**
 * Migración de los archivos anteriores al almacén cifrado (ADR-0024, S8). Cada fila de negocio que todavía guarda la
 * dirección de un objeto en claro del bucket anterior (`url`, `s3Key`, `storageKey`) y no tiene `fileId` pasa por el
 * mismo camino que una subida: el tipo sale del contenido, las imágenes se recodifican y llevan miniatura, el PDF pasa
 * la revisión del propósito y se guarda cifrado. La fila queda enlazada (`fileId`) y conserva la dirección anterior
 * hasta S9. Es una transacción por fila: una que falla no frena a las demás y se reintenta en la próxima corrida.
 *
 * El borrado de los objetos en claro es una segunda fase explícita (`deleteLegacy`), que solo toca una fila cuyo
 * archivo cifrado se verificó en el momento: existe, su hash es el guardado, se descifra y, si no es una imagen
 * recodificada, es idéntico byte por byte al objeto anterior.
 *
 * Nada de lo que se lee o se escribe llega al registro del proceso: solo cantidades, ids y códigos.
 */
@Injectable()
export class FilesMigrationService {
  private readonly logger = new Logger(FilesMigrationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
    private readonly tenantContext: TenantContextService,
    private readonly files: FileService,
    private readonly crypto: FileCryptoService,
    private readonly legacy: S3Service,
    private readonly publicMedia: PublicMediaService,
    private readonly accessLog: AccessLogService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  /** Corre dentro del contexto de una inmobiliaria, como un pedido de ella. */
  private inTenant<T>(tenantId: string, fn: () => Promise<T>): Promise<T> {
    return this.cls.run({ ifNested: 'override' }, async () => {
      this.tenantContext.setTenantId(tenantId);
      return fn();
    });
  }

  private async tenantIdOf(slug: string | null | undefined): Promise<string | undefined> {
    if (!slug) return undefined;
    const tenant = await this.prisma.baseClient.tenant.findFirst({ where: { slug }, select: { id: true } });
    if (!tenant) throw new MigrationRowError('TENANT_NOT_FOUND');
    return tenant.id;
  }

  /** De la dirección guardada a la clave del objeto en el bucket anterior; error si no tiene la forma esperada. */
  private keyOf(value: string | null, isUrl: boolean): string | null {
    if (!value) return null;
    const key = isUrl ? this.legacy.keyFromObjectUrl(value) : value;
    if (!key) throw new MigrationRowError('LEGACY_URL_UNEXPECTED');
    try {
      assertSafeObjectKey(key, { propertyPhoto: key.split('/')[1] === 'properties' });
    } catch {
      throw new MigrationRowError('LEGACY_KEY_UNEXPECTED');
    }
    return key;
  }

  /** Una página de filas de una clase: las que tienen objeto anterior y, según `linked`, con o sin archivo cifrado. */
  private async page(kind: MigrationKind, linked: boolean, cursor: string, take: number, tenantId?: string): Promise<Candidate[]> {
    const db = this.prisma.baseClient;
    const base = { id: { gt: cursor }, ...(tenantId ? { tenantId } : {}) };
    const link = linked ? { fileId: { not: null } } : { fileId: null };
    const paging = { orderBy: { id: 'asc' as const }, take };
    const safe = (fn: () => string | null): string | null => {
      try {
        return fn();
      } catch {
        return null;
      }
    };
    switch (kind) {
      case 'persons': {
        const rows = await db.personDocument.findMany({ where: { ...base, ...link, url: { not: null } }, ...paging });
        return rows.map((r) => ({
          kind, id: r.id, tenantId: r.tenantId, ownerId: r.personId, name: r.fileName || null, fileId: r.fileId, thumbFileId: null,
          legacy: { key: safe(() => this.keyOf(r.url, true)), thumbKey: null },
        }));
      }
      case 'photos': {
        const rows = await db.propertyMedia.findMany({ where: { ...base, ...link, url: { not: null } }, ...paging });
        return rows.map((r) => ({
          kind, id: r.id, tenantId: r.tenantId, ownerId: r.propertyId, name: null, fileId: r.fileId, thumbFileId: r.thumbFileId,
          legacy: { key: safe(() => this.keyOf(r.url, true)), thumbKey: safe(() => this.keyOf(r.thumbnailUrl, true)) },
        }));
      }
      case 'tickets': {
        const rows = await db.ticketAttachment.findMany({
          where: { ...base, ...link, url: { not: null } },
          select: { id: true, tenantId: true, url: true, thumbnailUrl: true, fileId: true, thumbFileId: true, comment: { select: { ticketId: true } } },
          ...paging,
        });
        return rows.map((r) => ({
          kind, id: r.id, tenantId: r.tenantId, ownerId: r.comment.ticketId, name: null, fileId: r.fileId, thumbFileId: r.thumbFileId,
          legacy: { key: safe(() => this.keyOf(r.url, true)), thumbKey: safe(() => this.keyOf(r.thumbnailUrl, true)) },
        }));
      }
      case 'libro-iva': {
        const rows = await db.libroIvaExport.findMany({
          where: { ...base, ...link, OR: [{ s3Key: { not: null } }, { fileUrl: { not: null } }] },
          ...paging,
        });
        return rows.map((r) => ({
          kind, id: r.id, tenantId: r.tenantId, ownerId: r.tenantId, name: null, fileId: r.fileId, thumbFileId: null,
          legacy: { key: safe(() => (r.s3Key ? this.keyOf(r.s3Key, false) : this.keyOf(r.fileUrl, true))), thumbKey: null },
        }));
      }
      case 'bills': {
        const rows = await db.billDocument.findMany({ where: { ...base, ...link, storageKey: { not: null } }, ...paging });
        return rows.map((r) => ({
          kind, id: r.id, tenantId: r.tenantId, ownerId: r.id, name: r.fileName, fileId: r.fileId, thumbFileId: null,
          legacy: { key: safe(() => this.keyOf(r.storageKey, false)), thumbKey: null },
        }));
      }
    }
  }

  /** Cuenta las filas con objeto anterior, con y sin archivo cifrado. */
  private async count(kind: MigrationKind, tenantId?: string): Promise<{ pending: number; linked: number }> {
    let pending = 0;
    let linked = 0;
    for (const isLinked of [false, true]) {
      let cursor = '';
      for (;;) {
        const rows = await this.page(kind, isLinked, cursor, 500, tenantId);
        if (rows.length === 0) break;
        if (isLinked) linked += rows.length;
        else pending += rows.length;
        cursor = rows[rows.length - 1].id;
      }
    }
    return { pending, linked };
  }

  async migrate(options: MigrationOptions): Promise<MigrationReport> {
    const tenantId = await this.tenantIdOf(options.tenantSlug);
    const batch = options.batch ?? DEFAULT_MIGRATION_BATCH;
    const report: MigrationReport = { dryRun: options.dryRun, kinds: [], propiedadesSincronizadas: 0 };
    const touchedProperties = new Map<string, string>();

    for (const kind of options.kinds?.length ? options.kinds : MIGRATION_KINDS) {
      const counts = await this.count(kind, tenantId);
      const entry: KindReport = { kind, pendientes: counts.pending, migradas: 0, yaMigradas: counts.linked, sinDueno: 0, errores: 0, detalle: [] };
      report.kinds.push(entry);

      let cursor = '';
      for (;;) {
        const rows = await this.page(kind, false, cursor, batch, tenantId);
        if (rows.length === 0) break;
        cursor = rows[rows.length - 1].id;
        for (const row of rows) {
          try {
            await this.migrateRow(row, options.dryRun);
            if (!options.dryRun) {
              entry.migradas++;
              if (kind === 'photos') touchedProperties.set(row.ownerId, row.tenantId);
            }
          } catch (err) {
            const code = errorCode(err);
            if (code === 'FILE_OWNER_NOT_FOUND') {
              entry.sinDueno++;
            } else {
              entry.errores++;
              entry.detalle.push({ id: row.id, codigo: code });
            }
            this.logger.warn(`Migración de archivo (${kind}) fila=${row.id}: ${code}`);
          }
        }
      }
    }

    // Las fotos de propiedades publicadas también tienen copia pública: se sincroniza cada propiedad que se tocó.
    if (!options.dryRun) {
      for (const [propertyId, tenant] of touchedProperties) {
        try {
          await this.inTenant(tenant, () => this.publicMedia.syncProperty(propertyId));
          report.propiedadesSincronizadas++;
        } catch (err) {
          this.logger.warn(`Sincronización de la copia pública: propiedad=${propertyId}: ${errorCode(err)}`);
        }
      }
    }
    return report;
  }

  /** Una fila: lee el objeto anterior, lo valida y (salvo en seco) lo guarda cifrado y enlaza la fila. */
  private async migrateRow(row: Candidate, dryRun: boolean): Promise<void> {
    if (!row.legacy.key) throw new MigrationRowError('LEGACY_URL_UNEXPECTED');
    const content = await this.legacy.readLegacy(row.legacy.key);
    if (!content) throw new MigrationRowError('LEGACY_OBJECT_MISSING');
    const purpose = PURPOSE[row.kind];
    await this.inTenant(row.tenantId, async () => {
      if (dryRun) {
        // Lo mismo que rechazaría una subida (tipo por contenido y tope), sin recodificar ni cifrar.
        this.files.validate(purpose, content);
        return;
      }
      const prepared = await this.files.prepare(
        { purpose, ownerId: row.ownerId, content, originalName: row.name, channel: 'migration' },
        { checkOwner: true },
      );
      const key = row.legacy.key!;
      await this.files.commit(prepared, async (tx, ids) => {
        const stored = await tx.storedFile.findFirstOrThrow({
          where: { id: ids.id },
          select: { mimeType: true, sizeBytes: true, width: true, height: true },
        });
        await tx.storedFile.updateMany({ where: { id: ids.id }, data: { legacyObjectKey: key } });
        const linked = await this.link(tx, row, ids, stored);
        // Otro proceso enlazó la fila entre la lectura y esta transacción: se deshace y no queda nada.
        if (linked !== 1) throw new MigrationRowError('ROW_CHANGED_CONCURRENTLY');
      });
    });
  }

  private async link(
    tx: any,
    row: Candidate,
    ids: { id: string; thumbnailId: string | null },
    stored: { mimeType: string; sizeBytes: number; width: number | null; height: number | null },
  ): Promise<number> {
    const where = { id: row.id, fileId: null };
    const picture = { mimeType: stored.mimeType, sizeBytes: stored.sizeBytes, width: stored.width, height: stored.height };
    switch (row.kind) {
      case 'persons':
        return (await tx.personDocument.updateMany({ where, data: { fileId: ids.id, mimeType: stored.mimeType, sizeBytes: stored.sizeBytes } })).count;
      case 'photos':
        return (await tx.propertyMedia.updateMany({ where, data: { fileId: ids.id, thumbFileId: ids.thumbnailId, ...picture } })).count;
      case 'tickets':
        return (await tx.ticketAttachment.updateMany({ where, data: { fileId: ids.id, thumbFileId: ids.thumbnailId, ...picture } })).count;
      case 'libro-iva':
        return (await tx.libroIvaExport.updateMany({ where, data: { fileId: ids.id } })).count;
      case 'bills':
        return (await tx.billDocument.updateMany({ where, data: { fileId: ids.id } })).count;
    }
  }

  /**
   * Segunda fase: borra los objetos en claro de las filas ya migradas, solo si el archivo cifrado se verifica ahora.
   * Con `dryRun` hace la misma verificación y no borra. Idempotente: lo que ya no está se cuenta y se sigue.
   */
  async deleteLegacy(options: MigrationOptions): Promise<DeleteLegacyReport> {
    const tenantId = await this.tenantIdOf(options.tenantSlug);
    const batch = options.batch ?? DEFAULT_MIGRATION_BATCH;
    const report: DeleteLegacyReport = { dryRun: options.dryRun, kinds: [] };
    const publicChecked = new Map<string, boolean>();

    for (const kind of options.kinds?.length ? options.kinds : MIGRATION_KINDS) {
      const entry: DeleteLegacyReport['kinds'][number] = { kind, verificadas: 0, objetosBorrados: 0, yaBorradas: 0, errores: 0, detalle: [] };
      report.kinds.push(entry);
      let cursor = '';
      for (;;) {
        const rows = await this.page(kind, true, cursor, batch, tenantId);
        if (rows.length === 0) break;
        cursor = rows[rows.length - 1].id;
        for (const row of rows) {
          try {
            const outcome = await this.deleteLegacyRow(row, options, publicChecked);
            if (outcome === 'gone') entry.yaBorradas++;
            else {
              entry.verificadas++;
              entry.objetosBorrados += outcome;
            }
          } catch (err) {
            entry.errores++;
            entry.detalle.push({ id: row.id, codigo: errorCode(err) });
            this.logger.warn(`Borrado de archivo anterior (${kind}) fila=${row.id}: ${errorCode(err)}`);
          }
        }
      }
    }
    return report;
  }

  /** Devuelve `gone` si no quedaba ningún objeto anterior, o la cantidad de objetos que borró (o borraría, en seco). */
  private async deleteLegacyRow(row: Candidate, options: MigrationOptions, publicChecked: Map<string, boolean>): Promise<'gone' | number> {
    if (!row.legacy.key || !row.fileId) throw new MigrationRowError('LEGACY_URL_UNEXPECTED');
    const original = await this.legacy.readLegacy(row.legacy.key);
    const thumb = row.legacy.thumbKey ? await this.legacy.readLegacy(row.legacy.thumbKey) : null;
    if (!original && !thumb) return 'gone';

    await this.verifyStored(row.fileId, original);
    if (row.legacy.thumbKey) {
      if (!row.thumbFileId) throw new MigrationRowError('THUMBNAIL_NOT_MIGRATED');
      await this.verifyStored(row.thumbFileId, null);
    }
    if (row.kind === 'photos') await this.assertPublicCopy(row, publicChecked);

    const keys = [original ? row.legacy.key : null, thumb ? row.legacy.thumbKey : null].filter((k): k is string => !!k);
    if (!options.dryRun) {
      for (const key of keys) await this.legacy.deleteStrict(key);
      await this.accessLog.record({
        tenantId: row.tenantId,
        resource: 'file',
        subjectId: row.fileId,
        actor: { type: 'Operator', id: options.operator ?? null, role: null },
        action: 'Purge',
        outcome: 'Granted',
      });
    }
    original?.fill(0);
    return keys.length;
  }

  /** La copia pública de una foto de propiedad publicada ya existe (se vuelve a sincronizar una vez por propiedad). */
  private async assertPublicCopy(row: Candidate, checked: Map<string, boolean>): Promise<void> {
    let ok = checked.get(row.ownerId);
    if (ok === undefined) {
      const result = await this.inTenant(row.tenantId, () => this.publicMedia.syncProperty(row.ownerId));
      ok = result.failed === 0;
      checked.set(row.ownerId, ok);
    }
    if (!ok) throw new MigrationRowError('PUBLIC_COPY_PENDING');
  }

  /**
   * El archivo cifrado de una fila está sano ahora: la fila lista, el objeto presente con el hash guardado, se
   * descifra con su sobre y tiene el tamaño guardado y, si hay un objeto anterior que no era una imagen (que se
   * recodifica), el contenido es idéntico.
   */
  private async verifyStored(fileId: string, legacyBytes: Buffer | null): Promise<void> {
    const file = await this.prisma.baseClient.storedFile.findFirst({ where: { id: fileId, ...includeDeleted() } });
    if (!file || file.status !== 'Listo') throw new MigrationRowError('FILE_NOT_READY');
    const object = await this.storage.get('private', file.objectKey);
    if (createHash('sha256').update(object).digest('hex') !== file.storedSha256) throw new MigrationRowError('STORED_HASH_MISMATCH');
    const ref: FileRef = { fileId: file.id, purpose: file.purpose, variant: file.variant, ownerType: file.ownerType, ownerId: file.ownerId };
    const plain = await this.crypto.forTenantWithoutRequest(file.tenantId).open(object, file.dekWrapped, ref);
    try {
      if (plain.length !== file.sizeBytes) throw new MigrationRowError('SIZE_MISMATCH');
      if (legacyBytes && !file.mimeType.startsWith('image/') && !plain.equals(legacyBytes)) throw new MigrationRowError('CONTENT_DIFFERS');
    } finally {
      plain.fill(0);
    }
  }
}
