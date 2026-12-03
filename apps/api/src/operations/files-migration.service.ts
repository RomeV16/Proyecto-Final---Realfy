import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { AccessLogService } from '../common/files/access-log.service';
import { FileService } from '../common/files/file.service';
import { PublicMediaService } from '../common/files/public-media.service';
import { FileCryptoService, type FileRef } from '../common/file-crypto/file-crypto.service';
import { MAX_UPLOAD_BYTES } from '../common/files/file-purposes';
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
  /** Solo para el borrado: no se borra el original de un archivo cifrado hace menos de estos días (por defecto 7). */
  minAgeDays?: number;
}

/** Días que tiene que tener el archivo cifrado antes de borrar su original en claro (plan de documentos, §10). */
export const DEFAULT_MIN_AGE_DAYS = 7;

/** Cantidades de una clase. Nunca lleva contenido ni datos personales: solo ids y códigos. */
export interface KindReport {
  kind: MigrationKind;
  /** Filas con objeto en claro y sin archivo cifrado al empezar. */
  pendientes: number;
  /** Filas que esta corrida dejó con archivo cifrado. */
  migradas: number;
  /** Filas que ya tenían archivo cifrado (y conservan el objeto anterior hasta `--delete-legacy`). */
  yaMigradas: number;
  /** Filas cuyo dueño no existe: no se migran, salen con su id y el código `OWNER_NOT_FOUND`. */
  sinDueno: number;
  /** Ids de las filas migradas cuyo dueño está eliminado (restaurable): el archivo es de la fila, no del dueño. */
  conDuenoEliminado: string[];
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
    /** Filas cuyo archivo cifrado es más nuevo que la edad mínima: no se tocan. */
    recientes: number;
    errores: number;
    detalle: Array<{ id: string; codigo: string }>;
  }>;
}

/** La clave de lo que hay en el bucket anterior para una fila, ya validada, o el código por el que no sirve. */
interface LegacyRef {
  key: string | null;
  /** Miniatura propia de la fila (fotos y adjuntos), o la hermana `thumb.jpg` de un documento de persona. */
  thumbKey: string | null;
  /** La miniatura no tiene columna: solo se borra junto con el original, no se migra. */
  thumbImplicit: boolean;
  error: string | null;
  thumbError: string | null;
}

interface Candidate {
  kind: MigrationKind;
  id: string;
  tenantId: string;
  ownerId: string;
  /** Dirección o clave guardada en la fila, sin resolver. */
  legacy: LegacyRef;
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
 * Una clave del bucket anterior, que solo se lee: sin segmentos vacíos ni `.`/`..` ni caracteres de control, y de la
 * inmobiliaria de la fila (`<inmobiliaria>/...` o `<carpeta>/<inmobiliaria>/...`). Una dirección de otra inmobiliaria
 * se informa y no se copia ni se borra.
 */
export function assertLegacyKey(key: string, tenantId: string): void {
  // eslint-disable-next-line no-control-regex
  if (key.length === 0 || key.length > 500 || /[\u0000-\u001f\u007f\\]/.test(key)) throw new MigrationRowError('LEGACY_KEY_UNEXPECTED');
  const segments = key.split('/');
  if (segments.length < 2 || segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new MigrationRowError('LEGACY_KEY_UNEXPECTED');
  }
  if (segments[0] !== tenantId && segments[1] !== tenantId) throw new MigrationRowError('LEGACY_KEY_FOREIGN_TENANT');
}

/**
 * Los documentos de persona que eran imagen se guardaban como `<carpeta>/original.<ext>` junto a `thumb.jpg`, sin
 * columna que apunte a la miniatura. Es la clave de esa miniatura (que el borrado quita y la purga de S9 también), o
 * `null` si la clave no tiene esa forma.
 */
export function implicitThumbKey(key: string | null): string | null {
  const match = key ? /^(.+)\/original\.[A-Za-z0-9]{1,5}$/.exec(key) : null;
  return match ? `${match[1]}/thumb.jpg` : null;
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

  /**
   * De la dirección guardada a la clave del objeto en el bucket anterior. Es una clave que solo se lee: no se le exige
   * la forma de las subidas nuevas (mayúsculas, sin extensión o extensión larga son válidas). Lo que importa: sin
   * segmentos vacíos ni `.`/`..`, y que sea de la inmobiliaria de la fila.
   */
  private keyOf(value: string | null, isUrl: boolean, tenantId: string): string | null {
    if (!value) return null;
    const key = isUrl ? this.legacy.keyFromObjectUrl(value) : value;
    if (!key) throw new MigrationRowError('LEGACY_URL_UNEXPECTED');
    assertLegacyKey(key, tenantId);
    return key;
  }

  private refOf(tenantId: string, main: [string | null, boolean], thumb?: [string | null, boolean], implicitThumb = false): LegacyRef {
    const attempt = (value: [string | null, boolean]): { key: string | null; error: string | null } => {
      try {
        return { key: this.keyOf(value[0], value[1], tenantId), error: null };
      } catch (err) {
        return { key: null, error: errorCode(err) };
      }
    };
    const m = attempt(main);
    const t = thumb ? attempt(thumb) : { key: null, error: null };
    return {
      key: m.key,
      thumbKey: implicitThumb ? implicitThumbKey(m.key) : t.key,
      thumbImplicit: implicitThumb && implicitThumbKey(m.key) !== null,
      error: m.error,
      thumbError: t.error,
    };
  }

  /** Una página de filas de una clase: las que tienen objeto anterior y, según `linked`, con o sin archivo cifrado. */
  private async page(kind: MigrationKind, linked: boolean, cursor: string, take: number, tenantId?: string): Promise<Candidate[]> {
    const db = this.prisma.baseClient;
    const base = { id: { gt: cursor }, ...(tenantId ? { tenantId } : {}) };
    const link = linked ? { fileId: { not: null } } : { fileId: null };
    const paging = { orderBy: { id: 'asc' as const }, take };
    switch (kind) {
      case 'persons': {
        const rows = await db.personDocument.findMany({ where: { ...base, ...link, url: { not: null } }, ...paging });
        return rows.map((r) => ({
          kind, id: r.id, tenantId: r.tenantId, ownerId: r.personId, name: r.fileName || null, fileId: r.fileId, thumbFileId: null,
          legacy: this.refOf(r.tenantId, [r.url, true], undefined, true),
        }));
      }
      case 'photos': {
        const rows = await db.propertyMedia.findMany({ where: { ...base, ...link, url: { not: null } }, ...paging });
        return rows.map((r) => ({
          kind, id: r.id, tenantId: r.tenantId, ownerId: r.propertyId, name: null, fileId: r.fileId, thumbFileId: r.thumbFileId,
          legacy: this.refOf(r.tenantId, [r.url, true], [r.thumbnailUrl, true]),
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
          legacy: this.refOf(r.tenantId, [r.url, true], [r.thumbnailUrl, true]),
        }));
      }
      case 'libro-iva': {
        const rows = await db.libroIvaExport.findMany({
          where: { ...base, ...link, OR: [{ s3Key: { not: null } }, { fileUrl: { not: null } }] },
          ...paging,
        });
        return rows.map((r) => ({
          kind, id: r.id, tenantId: r.tenantId, ownerId: r.tenantId, name: null, fileId: r.fileId, thumbFileId: null,
          legacy: this.refOf(r.tenantId, r.s3Key ? [r.s3Key, false] : [r.fileUrl, true]),
        }));
      }
      case 'bills': {
        const rows = await db.billDocument.findMany({ where: { ...base, ...link, storageKey: { not: null } }, ...paging });
        return rows.map((r) => ({
          kind, id: r.id, tenantId: r.tenantId, ownerId: r.id, name: r.fileName, fileId: r.fileId, thumbFileId: null,
          legacy: this.refOf(r.tenantId, [r.storageKey, false]),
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

  /**
   * Si el dueño de la fila existe. Una persona o una propiedad dada de baja (restaurable) sigue siendo dueña: el
   * archivo es de la fila y se cifra igual. Solo cuenta como inexistente la que no está en la inmobiliaria de la fila.
   */
  private async ownerState(row: Candidate): Promise<'live' | 'deleted' | 'missing'> {
    const db = this.prisma.baseClient;
    const where = { id: row.ownerId, tenantId: row.tenantId, ...includeDeleted() };
    switch (row.kind) {
      case 'persons': {
        const owner = await db.person.findFirst({ where, select: { deletedAt: true } });
        return !owner ? 'missing' : owner.deletedAt ? 'deleted' : 'live';
      }
      case 'photos': {
        const owner = await db.property.findFirst({ where, select: { deletedAt: true } });
        return !owner ? 'missing' : owner.deletedAt ? 'deleted' : 'live';
      }
      case 'tickets':
        return (await db.ticket.findFirst({ where: { id: row.ownerId, tenantId: row.tenantId }, select: { id: true } })) ? 'live' : 'missing';
      default:
        // Libro IVA (dueña: la inmobiliaria) y boletas (dueña: la propia fila).
        return 'live';
    }
  }

  async migrate(options: MigrationOptions): Promise<MigrationReport> {
    const tenantId = await this.tenantIdOf(options.tenantSlug);
    const batch = options.batch ?? DEFAULT_MIGRATION_BATCH;
    const report: MigrationReport = { dryRun: options.dryRun, kinds: [], propiedadesSincronizadas: 0 };

    for (const kind of options.kinds?.length ? options.kinds : MIGRATION_KINDS) {
      const counts = await this.count(kind, tenantId);
      const entry: KindReport = { kind, pendientes: counts.pending, migradas: 0, yaMigradas: counts.linked, sinDueno: 0, conDuenoEliminado: [], errores: 0, detalle: [] };
      report.kinds.push(entry);

      let cursor = '';
      for (;;) {
        const rows = await this.page(kind, false, cursor, batch, tenantId);
        if (rows.length === 0) break;
        cursor = rows[rows.length - 1].id;
        const touchedProperties = new Map<string, string>();
        for (const row of rows) {
          try {
            const owner = await this.ownerState(row);
            if (owner === 'missing') {
              entry.sinDueno++;
              entry.detalle.push({ id: row.id, codigo: 'OWNER_NOT_FOUND' });
              continue;
            }
            await this.migrateRow(row, options.dryRun);
            if (owner === 'deleted') entry.conDuenoEliminado.push(row.id);
            if (!options.dryRun) {
              entry.migradas++;
              if (kind === 'photos') touchedProperties.set(row.ownerId, row.tenantId);
            }
          } catch (err) {
            const code = errorCode(err);
            entry.errores++;
            entry.detalle.push({ id: row.id, codigo: code });
            this.logger.warn(`Migración de archivo (${kind}) fila=${row.id}: ${code}`);
          }
        }
        // Las fotos de propiedades publicadas también tienen copia pública: se sincroniza al terminar cada lote, no al
        // final, para que una foto ya enlazada no deje la propiedad sin foto en el micrositio si el proceso se corta.
        if (!options.dryRun) await this.syncBatch(touchedProperties, entry, report);
      }
    }
    return report;
  }

  /** Sincroniza la copia pública de cada propiedad tocada; una que falla se informa (id de la propiedad) y suma un error. */
  private async syncBatch(touched: Map<string, string>, entry: KindReport, report: MigrationReport): Promise<void> {
    for (const [propertyId, tenant] of touched) {
      let code: string | null = null;
      try {
        const result = await this.inTenant(tenant, () => this.publicMedia.syncProperty(propertyId));
        if (result.failed > 0) code = 'PUBLIC_COPY_SYNC_FAILED';
      } catch (err) {
        code = errorCode(err);
      }
      if (code) {
        entry.errores++;
        entry.detalle.push({ id: propertyId, codigo: code });
        this.logger.warn(`Sincronización de la copia pública: propiedad=${propertyId}: ${code}`);
      } else {
        report.propiedadesSincronizadas++;
      }
    }
  }

  /**
   * Una fila: lee el objeto anterior, lo valida como una subida (tipo por contenido, tope, revisión del PDF,
   * recodificación y cifrado) y, salvo en seco, lo guarda y enlaza la fila. El seco hace todo menos escribir.
   */
  private async migrateRow(row: Candidate, dryRun: boolean): Promise<void> {
    if (row.legacy.error) throw new MigrationRowError(row.legacy.error);
    if (!row.legacy.key) throw new MigrationRowError('LEGACY_URL_UNEXPECTED');
    const content = await this.legacy.readLegacy(row.legacy.key, MAX_UPLOAD_BYTES);
    if (!content) throw new MigrationRowError('LEGACY_OBJECT_MISSING');
    const purpose = PURPOSE[row.kind];
    await this.inTenant(row.tenantId, async () => {
      // El dueño ya se comprobó (incluye a los eliminados): no se vuelve a pedir con el cliente que oculta lo eliminado.
      const prepared = await this.files.prepare({ purpose, ownerId: row.ownerId, content, originalName: row.name, channel: 'migration' });
      if (dryRun) {
        prepared.discard();
        return;
      }
      const key = row.legacy.key!;
      await this.files.commit(
        prepared,
        async (tx, ids) => {
          const stored = await tx.storedFile.findFirstOrThrow({
            where: { id: ids.id },
            select: { mimeType: true, sizeBytes: true, width: true, height: true },
          });
          await tx.storedFile.updateMany({ where: { id: ids.id }, data: { legacyObjectKey: key } });
          const linked = await this.link(tx, row, ids, stored);
          // Otro proceso enlazó la fila entre la lectura y esta transacción: se deshace y no queda nada.
          if (linked !== 1) throw new MigrationRowError('ROW_CHANGED_CONCURRENTLY');
        },
        { ownerCreatedInTransaction: true },
      );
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
   * Segunda fase: borra los objetos en claro de las filas ya migradas, solo si el archivo cifrado se verifica ahora
   * y tiene al menos `minAgeDays` días. Con `dryRun` hace la misma verificación y no escribe nada. Idempotente: lo
   * que ya no está se cuenta y se sigue.
   */
  async deleteLegacy(options: MigrationOptions): Promise<DeleteLegacyReport> {
    const tenantId = await this.tenantIdOf(options.tenantSlug);
    const batch = options.batch ?? DEFAULT_MIGRATION_BATCH;
    const report: DeleteLegacyReport = { dryRun: options.dryRun, kinds: [] };
    const publicChecked = new Map<string, boolean>();

    for (const kind of options.kinds?.length ? options.kinds : MIGRATION_KINDS) {
      const entry: DeleteLegacyReport['kinds'][number] = { kind, verificadas: 0, objetosBorrados: 0, yaBorradas: 0, recientes: 0, errores: 0, detalle: [] };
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
            else if (outcome === 'recent') entry.recientes++;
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

  /** El archivo cifrado de una fila, listo (también si está eliminado: la migración no lo ve, el borrado sí). */
  private async loadStored(fileId: string) {
    const file = await this.prisma.baseClient.storedFile.findFirst({ where: { id: fileId, ...includeDeleted() } });
    if (!file || file.status !== 'Listo') throw new MigrationRowError('FILE_NOT_READY');
    return file;
  }

  /**
   * Cuántas filas todavía sin migrar apuntan a este mismo objeto anterior (por su clave o por su dirección), sin
   * contar a esta. Si hay alguna, borrarlo le quitaría el archivo.
   */
  private async referencedByOthers(key: string, row: Candidate): Promise<boolean> {
    const db = this.prisma.baseClient;
    const values = [key, this.legacy.getObjectUrl(key)];
    const except = (kind: MigrationKind) => (kind === row.kind ? { id: { not: row.id } } : {});
    const counts = await Promise.all([
      db.personDocument.count({ where: { fileId: null, url: { in: values }, ...except('persons') } }),
      db.propertyMedia.count({
        where: { OR: [{ fileId: null, url: { in: values } }, { thumbFileId: null, thumbnailUrl: { in: values } }], ...except('photos') },
      }),
      db.ticketAttachment.count({
        where: { OR: [{ fileId: null, url: { in: values } }, { thumbFileId: null, thumbnailUrl: { in: values } }], ...except('tickets') },
      }),
      db.libroIvaExport.count({ where: { fileId: null, OR: [{ s3Key: { in: values } }, { fileUrl: { in: values } }], ...except('libro-iva') } }),
      db.billDocument.count({ where: { fileId: null, storageKey: { in: values }, ...except('bills') } }),
    ]);
    return counts.some((n) => n > 0);
  }

  /**
   * Devuelve `gone` si no quedaba ningún objeto anterior, `recent` si el archivo cifrado es más nuevo que la edad
   * mínima, o la cantidad de objetos que borró (o borraría, en seco).
   */
  private async deleteLegacyRow(row: Candidate, options: MigrationOptions, publicChecked: Map<string, boolean>): Promise<'gone' | 'recent' | number> {
    if (row.legacy.error) throw new MigrationRowError(row.legacy.error);
    if (!row.legacy.key || !row.fileId) throw new MigrationRowError('LEGACY_URL_UNEXPECTED');
    if (row.legacy.thumbError) throw new MigrationRowError(row.legacy.thumbError);

    const file = await this.loadStored(row.fileId);
    const minAge = (options.minAgeDays ?? DEFAULT_MIN_AGE_DAYS) * 24 * 3600 * 1000;
    if (Date.now() - file.createdAt.getTime() < minAge) return 'recent';

    const original = await this.legacy.readLegacy(row.legacy.key, MAX_UPLOAD_BYTES);
    const thumb = row.legacy.thumbKey ? await this.legacy.readLegacy(row.legacy.thumbKey, MAX_UPLOAD_BYTES) : null;
    if (!original && !thumb) return 'gone';

    await this.verifyStored(file, original);
    if (row.legacy.thumbKey && !row.legacy.thumbImplicit) {
      if (!row.thumbFileId) throw new MigrationRowError('THUMBNAIL_NOT_MIGRATED');
      await this.verifyStored(await this.loadStored(row.thumbFileId), null);
    }
    if (row.kind === 'photos') await this.assertPublicCopy(row, publicChecked, options.dryRun);

    const keys = [original ? row.legacy.key : null, thumb ? row.legacy.thumbKey : null].filter((k): k is string => !!k);
    for (const key of keys) {
      if (await this.referencedByOthers(key, row)) throw new MigrationRowError('LEGACY_OBJECT_SHARED');
    }
    if (!options.dryRun) {
      const entry = {
        tenantId: row.tenantId,
        resource: 'file' as const,
        subjectId: row.fileId,
        actor: { type: 'Operator' as const, id: options.operator ?? null, role: null },
        action: 'Purge' as const,
      };
      // La intención queda registrada antes de borrar nada: si no se puede registrar, no se borra.
      await this.accessLog.record({ ...entry, outcome: 'Granted' });
      try {
        for (const key of keys) await this.legacy.deleteStrict(key);
      } catch (err) {
        await this.accessLog.recordQuietly({ ...entry, outcome: 'Denied', reason: 'STORAGE' });
        throw err;
      }
    }
    original?.fill(0);
    return keys.length;
  }

  /**
   * La copia pública de una foto de propiedad publicada ya existe. En seco solo se mira (no se sincroniza); al
   * borrar de verdad se sincroniza una vez por propiedad.
   */
  private async assertPublicCopy(row: Candidate, checked: Map<string, boolean>, dryRun: boolean): Promise<void> {
    let ok = checked.get(row.ownerId);
    if (ok === undefined) {
      if (dryRun) {
        ok = (await this.inTenant(row.tenantId, () => this.publicMedia.missingCopies(row.ownerId))) === 0;
      } else {
        const result = await this.inTenant(row.tenantId, () => this.publicMedia.syncProperty(row.ownerId));
        ok = result.failed === 0;
      }
      checked.set(row.ownerId, ok);
    }
    if (!ok) throw new MigrationRowError('PUBLIC_COPY_PENDING');
  }

  /**
   * El archivo cifrado de una fila está sano ahora: el objeto presente con el hash guardado, se descifra con su
   * sobre y tiene el tamaño guardado y, si hay un objeto anterior que no era una imagen (que se recodifica), el
   * contenido es idéntico.
   */
  private async verifyStored(file: Awaited<ReturnType<FilesMigrationService['loadStored']>>, legacyBytes: Buffer | null): Promise<void> {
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
