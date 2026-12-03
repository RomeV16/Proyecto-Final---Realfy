import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { FileCryptoService, type FileRef } from '../common/file-crypto/file-crypto.service';
import { KeyringService } from '../common/file-crypto/keyring.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { includeDeleted } from '../common/prisma/soft-delete';
import { OBJECT_STORAGE, type ObjectStorage } from '../common/storage/object-storage';
import { MigrationRowError, errorCode } from './files-migration.service';

export const DEFAULT_REWRAP_BATCH = 100;

export interface RewrapOptions {
  fromVersion: number;
  toVersion: number;
  batch?: number;
  dryRun?: boolean;
  /** Quién corre el comando: queda en cada fila `Rewrap` del registro de accesos. */
  operator?: string | null;
}

export interface RewrapReport {
  dryRun: boolean;
  fromVersion: number;
  toVersion: number;
  /** Archivos que tenían la clave de datos envuelta con la versión de origen al empezar. */
  encontrados: number;
  /** Archivos que esta corrida volvió a envolver y verificó. */
  reenvueltos: number;
  /** Otro proceso cambió el sobre entre la lectura y la escritura: queda para la próxima corrida. */
  conflictos: number;
  errores: number;
  /** Archivos que siguen con la versión de origen al terminar (0 cuando todo salió bien). */
  restantes: number;
  detalle: Array<{ id: string; codigo: string }>;
}

/**
 * Nueva envoltura de las claves de datos de los archivos con la versión activa de la clave maestra (ADR-0021, §3.3 del
 * plan). No toca ningún objeto del almacenamiento: solo el sobre de la fila. Por lotes, reanudable (una corrida
 * cortada deja lo hecho y la siguiente sigue con lo que quede en la versión de origen) y con comparar e intercambiar
 * sobre el sobre leído, así no pisa a una fusión de personas que cambia el dueño al mismo tiempo. Cada archivo queda
 * verificado antes de seguir: el objeto cifrado coincide con su hash y se abre con el sobre nuevo.
 */
@Injectable()
export class FilesRewrapService {
  private readonly logger = new Logger(FilesRewrapService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: FileCryptoService,
    private readonly keyring: KeyringService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  /** Versiones de la clave maestra que hoy envuelven alguna clave de datos de archivo, con su cantidad. */
  async versionCounts(): Promise<Array<{ version: number; archivos: number }>> {
    const rows = await this.prisma.baseClient.$queryRaw<Array<{ v: number; n: number }>>`
      -- incluye eliminados: un archivo eliminado se puede restaurar y sigue necesitando su versión de clave.
      SELECT (get_byte("dekWrapped", 5) * 256 + get_byte("dekWrapped", 6))::int AS v, count(*)::int AS n
      FROM "stored_files" GROUP BY 1 ORDER BY 1`;
    return rows.map((r) => ({ version: r.v, archivos: r.n }));
  }

  private async countAt(version: number): Promise<number> {
    const [row] = await this.prisma.baseClient.$queryRaw<Array<{ n: number }>>`
      -- incluye eliminados: un archivo eliminado se puede restaurar y sigue necesitando su versión de clave.
      SELECT count(*)::int AS n FROM "stored_files" WHERE (get_byte("dekWrapped", 5) * 256 + get_byte("dekWrapped", 6)) = ${version}`;
    return row?.n ?? 0;
  }

  private async idsAt(version: number, after: string, take: number): Promise<string[]> {
    const rows = await this.prisma.baseClient.$queryRaw<Array<{ id: string }>>`
      -- incluye eliminados: un archivo eliminado se puede restaurar y sigue necesitando su versión de clave.
      SELECT id FROM "stored_files"
      WHERE (get_byte("dekWrapped", 5) * 256 + get_byte("dekWrapped", 6)) = ${version} AND id > ${after}
      ORDER BY id LIMIT ${take}`;
    return rows.map((r) => r.id);
  }

  async rewrap(options: RewrapOptions): Promise<RewrapReport> {
    const { fromVersion, toVersion } = options;
    if (toVersion !== this.keyring.activeVersion()) throw new MigrationRowError('TARGET_NOT_ACTIVE');
    if (fromVersion === toVersion) throw new MigrationRowError('SAME_VERSION');
    if (!this.keyring.configuredVersions().includes(fromVersion)) throw new MigrationRowError('SOURCE_KEY_MISSING');
    const batch = options.batch ?? DEFAULT_REWRAP_BATCH;
    const report: RewrapReport = {
      dryRun: !!options.dryRun, fromVersion, toVersion, encontrados: await this.countAt(fromVersion),
      reenvueltos: 0, conflictos: 0, errores: 0, restantes: 0, detalle: [],
    };
    if (!options.dryRun) {
      let cursor = '';
      for (;;) {
        const ids = await this.idsAt(fromVersion, cursor, batch);
        if (ids.length === 0) break;
        cursor = ids[ids.length - 1];
        for (const id of ids) {
          try {
            if (await this.rewrapOne(id, options)) report.reenvueltos++;
            else report.conflictos++;
          } catch (err) {
            report.errores++;
            report.detalle.push({ id, codigo: errorCode(err) });
            this.logger.warn(`Nueva envoltura: archivo=${id}: ${errorCode(err)}`);
          }
        }
      }
    }
    report.restantes = await this.countAt(fromVersion);
    return report;
  }

  /** `true` si quedó con la versión nueva y verificada; `false` si otro proceso cambió el sobre (conflicto). */
  private async rewrapOne(id: string, options: RewrapOptions): Promise<boolean> {
    const db = this.prisma.baseClient;
    const row = await db.storedFile.findFirst({ where: { id, ...includeDeleted() } });
    if (!row) throw new MigrationRowError('FILE_NOT_FOUND');
    const ref: FileRef = { fileId: row.id, purpose: row.purpose, variant: row.variant, ownerType: row.ownerType, ownerId: row.ownerId };
    const tenantCrypto = this.crypto.forTenantWithoutRequest(row.tenantId);
    const next = await tenantCrypto.rewrap(row.dekWrapped, ref);
    if (!next.changed) return true;
    const changed = await db.$transaction(async (tx) => {
      const updated = await tx.storedFile.updateMany({
        where: { id: row.id, dekWrapped: new Uint8Array(next.previous), ...includeDeleted() },
        data: { dekWrapped: new Uint8Array(next.envelope) },
      });
      if (updated.count !== 1) return false;
      await tx.sensitiveAccessLog.create({
        data: {
          tenantId: row.tenantId,
          resource: 'file',
          subjectId: row.id,
          actorType: 'Operator',
          actorId: options.operator ?? null,
          action: 'Rewrap',
          outcome: 'Granted',
        },
      });
      return true;
    });
    if (!changed) return false;

    // Verificación: el objeto cifrado es el guardado y se abre con el sobre que quedó en la base.
    const fresh = await db.storedFile.findFirst({ where: { id: row.id, ...includeDeleted() }, select: { dekWrapped: true } });
    const object = await this.storage.get('private', row.objectKey);
    if (createHash('sha256').update(object).digest('hex') !== row.storedSha256) throw new MigrationRowError('STORED_HASH_MISMATCH');
    const plain = await tenantCrypto.open(object, fresh!.dekWrapped, ref);
    plain.fill(0);
    return true;
  }
}

