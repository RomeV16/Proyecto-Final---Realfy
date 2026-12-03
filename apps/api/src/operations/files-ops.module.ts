import { Module } from '@nestjs/common';
import { LegacyBucket } from '../common/storage/legacy-bucket';
import { FileRecoveryService } from './file-recovery.service';
import { FilesPurgeService } from './files-purge.service';
import { FilesRewrapService } from './files-rewrap.service';

/** Comandos de operación del almacén de archivos cifrados: purga de los originales en claro, nueva envoltura y recuperación. */
@Module({
  providers: [LegacyBucket, FilesPurgeService, FilesRewrapService, FileRecoveryService],
  exports: [FilesPurgeService, FilesRewrapService, FileRecoveryService],
})
export class FilesOpsModule {}
