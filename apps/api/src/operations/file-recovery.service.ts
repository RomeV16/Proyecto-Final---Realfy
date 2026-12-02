import { createHash } from 'node:crypto';
import { type FileHandle, open as openFile, rm } from 'node:fs/promises';
import { Inject, Injectable } from '@nestjs/common';
import { FileCryptoService, type FileRef } from '../common/file-crypto/file-crypto.service';
import type { AccessReason } from '../common/files/access-log.service';
import { AccessLogService } from '../common/files/access-log.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { includeDeleted } from '../common/prisma/soft-delete';
import { OBJECT_STORAGE, ObjectMissingError, type ObjectStorage, StorageUnavailableError } from '../common/storage/object-storage';
import { FileIntegrityError, FileKeyUnavailableError } from '../common/file-crypto/errors';
import { MigrationRowError } from './files-migration.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface DecryptFileOptions {
  fileId: string;
  out: string;
  /** Tiene que ser el id del archivo, escrito a propósito: sin eso no se descifra nada. */
  confirm: string | null | undefined;
  /** Quién lo pide (nombre o usuario): queda en el registro de accesos. */
  operator: string | null | undefined;
}

export interface DecryptFileResult {
  fileId: string;
  mimeType: string;
  bytes: number;
}

/**
 * Herramienta de recuperación del operador (plan de documentos, §3.3 y §6): descifra un archivo del almacén a un
 * archivo local cuando la aplicación no puede abrirlo. Solo se corre dentro del contenedor de la API, con dos
 * personas presentes. Falla cerrada: sin confirmación explícita, sin quién lo pide, con un destino que ya existe o
 * sin poder dejar la fila del registro, no entrega nada. Cada intento queda en `sensitive_access_logs` como
 * `Operator`, concedido o rechazado con el motivo; nunca el nombre ni el contenido.
 */
@Injectable()
export class FileRecoveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: FileCryptoService,
    private readonly accessLog: AccessLogService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  async decrypt(options: DecryptFileOptions): Promise<DecryptFileResult> {
    const operator = options.operator?.trim();
    if (!operator) throw new MigrationRowError('OPERATOR_REQUIRED');
    if (!UUID.test(options.fileId)) throw new MigrationRowError('FILE_ID_INVALID');
    if (options.confirm !== options.fileId) throw new MigrationRowError('CONFIRMATION_REQUIRED');

    const file = await this.prisma.baseClient.storedFile.findFirst({ where: { id: options.fileId, ...includeDeleted() } });
    if (!file || file.status !== 'Listo') throw new MigrationRowError('FILE_NOT_FOUND');
    const actor = { type: 'Operator' as const, id: operator, role: null };
    const entry = (outcome: 'Granted' | 'Denied', reason?: AccessReason) => ({
      tenantId: file.tenantId, resource: 'file' as const, subjectId: file.id, actor, action: 'Download' as const, outcome, reason: reason ?? null,
    });

    // El destino se crea primero y sin pisar nada (`wx`, 0600): si no se puede, no se descifra ni se registra un acceso.
    let handle: FileHandle | null;
    try {
      handle = await openFile(options.out, 'wx', 0o600);
    } catch {
      throw new MigrationRowError('OUTPUT_NOT_WRITABLE');
    }
    let plain: Buffer | null = null;
    try {
      try {
        const object = await this.storage.get('private', file.objectKey);
        if (createHash('sha256').update(object).digest('hex') !== file.storedSha256) throw new FileIntegrityError('authentication');
        const ref: FileRef = { fileId: file.id, purpose: file.purpose, variant: file.variant, ownerType: file.ownerType, ownerId: file.ownerId };
        plain = await this.crypto.forTenantWithoutRequest(file.tenantId).open(object, file.dekWrapped, ref);
      } catch (err) {
        const reason: AccessReason =
          err instanceof FileKeyUnavailableError ? 'KEY_UNAVAILABLE' : err instanceof ObjectMissingError || err instanceof StorageUnavailableError ? 'STORAGE' : 'DECRYPT_FAILED';
        await this.accessLog.recordQuietly(entry('Denied', reason));
        throw new MigrationRowError(reason);
      }
      // La fila concedida se escribe antes de entregar el contenido: si no queda registrada, no se entrega nada.
      await this.accessLog.record(entry('Granted'));
      await handle.writeFile(plain);
      return { fileId: file.id, mimeType: file.mimeType, bytes: plain.length };
    } catch (err) {
      await handle.close().catch(() => undefined);
      handle = null;
      await rm(options.out, { force: true });
      throw err;
    } finally {
      plain?.fill(0);
      await handle?.close().catch(() => undefined);
    }
  }
}
