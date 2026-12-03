import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { StoredFile } from '@prisma/client';
import { AccessLogService } from '../common/files/access-log.service';
import { FileCryptoService, type FileRef } from '../common/file-crypto/file-crypto.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { includeDeleted } from '../common/prisma/soft-delete';
import { LegacyBucket } from '../common/storage/legacy-bucket';
import { OBJECT_STORAGE, type ObjectStorage } from '../common/storage/object-storage';

export const DEFAULT_PURGE_BATCH = 50;

/** Días que tiene que tener el archivo cifrado antes de borrar su original en claro (plan de documentos, §10). */
export const DEFAULT_MIN_AGE_DAYS = 7;

export interface PurgeOptions {
  /** Solo cuenta y verifica; no borra ni escribe nada. */
  dryRun: boolean;
  /** Una sola inmobiliaria (su `slug`). */
  tenantSlug?: string | null;
  batch?: number;
  /** Quién corre el comando: queda en el registro de accesos, una fila `Purge` por objeto. */
  operator?: string | null;
  /** No se borra el original de un archivo cifrado hace menos de estos días (por defecto 7). */
  minAgeDays?: number;
}

/** Cantidades de una corrida. Nunca lleva contenido ni datos personales: solo ids y códigos. */
export interface PurgeReport {
  dryRun: boolean;
  /** Archivos con el original en claro todavía anotado y verificados ahora. */
  verificadas: number;
  /** Objetos en claro que se borraron (o se borrarían, en seco): originales y miniaturas. */
  objetosBorrados: number;
  /** Archivos cuyos objetos anteriores ya no estaban en el bucket: se les quita la anotación. */
  yaBorradas: number;
  /** Archivos cifrados más nuevos que la edad mínima: no se tocan. */
  recientes: number;
  errores: number;
  detalle: Array<{ id: string; codigo: string }>;
}

/** Un error con un código estable: lo único que el informe muestra de una fila que falló. */
export class PurgeRowError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'PurgeRowError';
  }
}

/** El código de un error cualquiera, sin su mensaje (que puede traer direcciones o datos). */
export function errorCode(err: unknown): string {
  if (err instanceof PurgeRowError) return err.code;
  const response = (err as { response?: { error?: unknown } } | null)?.response;
  if (response && typeof response.error === 'string') return response.error;
  return err instanceof Error ? err.name : typeof err;
}

/**
 * Una clave del bucket anterior, que solo se borra si es de la inmobiliaria del archivo: sin segmentos vacíos ni
 * `.`/`..` ni caracteres de control, y de la forma `<inmobiliaria>/...` o `<carpeta>/<inmobiliaria>/...`. Una clave de
 * otra inmobiliaria se informa y no se toca.
 */
export function assertLegacyKey(key: string, tenantId: string): void {
  // eslint-disable-next-line no-control-regex
  if (key.length === 0 || key.length > 500 || /[\u0000-\u001f\u007f\\]/.test(key)) throw new PurgeRowError('LEGACY_KEY_UNEXPECTED');
  const segments = key.split('/');
  if (segments.length < 2 || segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new PurgeRowError('LEGACY_KEY_UNEXPECTED');
  }
  if (segments[0] !== tenantId && segments[1] !== tenantId) throw new PurgeRowError('LEGACY_KEY_FOREIGN_TENANT');
}

/**
 * Los originales de imagen se guardaban como `<carpeta>/original.<ext>` junto a `thumb.jpg`, sin columna que apunte a
 * la miniatura. Es la clave de esa miniatura, o `null` si la clave no tiene esa forma.
 */
export function implicitThumbKey(key: string | null): string | null {
  const match = key ? /^(.+)\/original\.[A-Za-z0-9]{1,5}$/.exec(key) : null;
  return match ? `${match[1]}/thumb.jpg` : null;
}

/** Los propósitos cuyos originales anteriores llevaban una miniatura hermana en el bucket. */
const WITH_SIBLING_THUMB = new Set(['PersonDocument', 'PropertyPhoto', 'TicketPhoto']);

/**
 * Purga de los originales en claro del bucket anterior (ADR-0024, S9). Desde S8 cada archivo migrado guarda en
 * `legacyObjectKey` la clave de su original en claro. Esta pasada, que solo corre cuando el operador la pide y 7 días
 * después de que el archivo cifrado se verificó, borra ese objeto (y la miniatura hermana de una imagen), escribe una
 * fila `Purge` del registro de accesos por objeto y deja la anotación en `null`.
 *
 * Solo toca un archivo cifrado que se verifica en el momento: el objeto existe, su hash es el guardado y se descifra con su
 * sobre. Uno dado de baja se purga igual (su original en claro no tiene motivo para quedar). Idempotente y
 * reanudable: lo que ya no está se cuenta y se sigue.
 *
 * Nada de lo que se lee o se escribe llega al registro del proceso: solo cantidades, ids y códigos.
 */
@Injectable()
export class FilesPurgeService {
  private readonly logger = new Logger(FilesPurgeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: FileCryptoService,
    private readonly legacy: LegacyBucket,
    private readonly accessLog: AccessLogService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  private async tenantIdOf(slug: string | null | undefined): Promise<string | undefined> {
    if (!slug) return undefined;
    const tenant = await this.prisma.baseClient.tenant.findFirst({ where: { slug }, select: { id: true } });
    if (!tenant) throw new PurgeRowError('TENANT_NOT_FOUND');
    return tenant.id;
  }

  async purge(options: PurgeOptions): Promise<PurgeReport> {
    const tenantId = await this.tenantIdOf(options.tenantSlug);
    const batch = options.batch ?? DEFAULT_PURGE_BATCH;
    const report: PurgeReport = { dryRun: options.dryRun, verificadas: 0, objetosBorrados: 0, yaBorradas: 0, recientes: 0, errores: 0, detalle: [] };
    // Se pagina por id: una corrida real saca de la lista lo que purga y la pasada no vuelve sobre lo ya visto.
    let cursor = '';
    for (;;) {
      const files = await this.prisma.baseClient.storedFile.findMany({
        where: { id: { gt: cursor }, legacyObjectKey: { not: null }, ...(tenantId ? { tenantId } : {}), ...includeDeleted() },
        orderBy: { id: 'asc' },
        take: batch,
      });
      if (files.length === 0) break;
      cursor = files[files.length - 1].id;
      for (const file of files) {
        try {
          const outcome = await this.purgeFile(file, options);
          if (outcome === 'gone') report.yaBorradas++;
          else if (outcome === 'recent') report.recientes++;
          else {
            report.verificadas++;
            report.objetosBorrados += outcome;
          }
        } catch (err) {
          const code = errorCode(err);
          report.errores++;
          report.detalle.push({ id: file.id, codigo: code });
          this.logger.warn(`Purga de archivo anterior fila=${file.id}: ${code}`);
        }
      }
    }
    return report;
  }

  /** Devuelve `gone` si no quedaba ningún objeto, `recent` si el archivo es nuevo, o la cantidad de objetos borrados. */
  private async purgeFile(file: StoredFile, options: PurgeOptions): Promise<'gone' | 'recent' | number> {
    const key = file.legacyObjectKey!;
    assertLegacyKey(key, file.tenantId);
    const sibling = WITH_SIBLING_THUMB.has(file.purpose) && file.variant === 'Original' ? implicitThumbKey(key) : null;

    const minAge = (options.minAgeDays ?? DEFAULT_MIN_AGE_DAYS) * 24 * 3600 * 1000;
    if (Date.now() - file.createdAt.getTime() < minAge) return 'recent';

    const present = [key, sibling].filter((k): k is string => !!k);
    const existing: string[] = [];
    for (const k of present) if (await this.legacy.exists(k)) existing.push(k);
    if (existing.length === 0) {
      if (!options.dryRun) await this.clearKey(file.id);
      return 'gone';
    }

    await this.verifyStored(file);
    if (!options.dryRun) {
      const entry = {
        tenantId: file.tenantId,
        resource: 'file' as const,
        subjectId: file.id,
        actor: { type: 'Operator' as const, id: options.operator ?? null, role: null },
        action: 'Purge' as const,
      };
      for (const k of existing) {
        // La intención queda registrada antes de borrar: si no se puede registrar, no se borra.
        await this.accessLog.record({ ...entry, outcome: 'Granted' });
        try {
          await this.legacy.delete(k);
        } catch (err) {
          await this.accessLog.recordQuietly({ ...entry, outcome: 'Denied', reason: 'STORAGE' });
          throw err;
        }
      }
      await this.clearKey(file.id);
    }
    return existing.length;
  }

  private async clearKey(id: string): Promise<void> {
    await this.prisma.baseClient.storedFile.updateMany({ where: { id }, data: { legacyObjectKey: null } });
  }

  /**
   * El archivo cifrado está sano ahora: está listo, el objeto está presente con el hash guardado y se descifra con
   * su sobre con el tamaño guardado. Un archivo dado de baja o ya purgado de su objeto cifrado no se verifica: lo que
   * se verifica es que el cifrado puede reemplazar al original en claro, y uno dado de baja no tiene que reemplazarlo.
   */
  private async verifyStored(file: StoredFile): Promise<void> {
    if (file.deletedAt) return;
    if (file.status !== 'Listo') throw new PurgeRowError('FILE_NOT_READY');
    const object = await this.storage.get('private', file.objectKey);
    if (createHash('sha256').update(object).digest('hex') !== file.storedSha256) throw new PurgeRowError('STORED_HASH_MISMATCH');
    const ref = { fileId: file.id, purpose: file.purpose, variant: file.variant, ownerType: file.ownerType, ownerId: file.ownerId } as FileRef;
    const plain = await this.crypto.forTenantWithoutRequest(file.tenantId).open(object, Buffer.from(file.dekWrapped), ref);
    try {
      if (plain.length !== file.sizeBytes) throw new PurgeRowError('SIZE_MISMATCH');
    } finally {
      plain.fill(0);
    }
  }
}
