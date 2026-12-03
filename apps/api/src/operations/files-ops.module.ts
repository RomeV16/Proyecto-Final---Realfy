import { Module } from '@nestjs/common';
import { LegacyBucket } from '../common/storage/legacy-bucket';
import { PiiModule } from '../common/pii/pii.module';
import { FileRecoveryService } from './file-recovery.service';
import { FilesPurgeService } from './files-purge.service';
import { FilesRewrapService } from './files-rewrap.service';
import { KeyRotationService } from './key-rotation.service';

/**
 * Comandos de operación del cifrado: purga de los originales en claro, nueva envoltura de las claves de los archivos,
 * recuperación y rotación de la clave maestra de datos (que usa la nueva envoltura para los archivos).
 */
@Module({
  imports: [PiiModule],
  providers: [LegacyBucket, FilesPurgeService, FilesRewrapService, FileRecoveryService, KeyRotationService],
  exports: [FilesPurgeService, FilesRewrapService, FileRecoveryService, KeyRotationService],
})
export class FilesOpsModule {}
