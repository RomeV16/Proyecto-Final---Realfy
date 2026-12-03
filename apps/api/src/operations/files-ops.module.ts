import { Module } from '@nestjs/common';
import { FileRecoveryService } from './file-recovery.service';
import { FilesMigrationService } from './files-migration.service';
import { FilesRewrapService } from './files-rewrap.service';

/** Comandos de operación del almacén de archivos cifrados: migración de lo anterior, nueva envoltura y recuperación. */
@Module({
  providers: [FilesMigrationService, FilesRewrapService, FileRecoveryService],
  exports: [FilesMigrationService, FilesRewrapService, FileRecoveryService],
})
export class FilesOpsModule {}
