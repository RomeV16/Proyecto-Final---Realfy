import { Global, Module } from '@nestjs/common';
import { OBJECT_STORAGE } from '../storage/object-storage';
import { S3ObjectStorage } from '../storage/s3-object-storage';
import { AccessLogService } from './access-log.service';
import { FileAccessService } from './file-access.service';
import { FileOwners } from './file-owners';
import { FileService } from './file.service';
import { PdfInspector } from './pdf-inspector';
import { PublicMediaService } from './public-media.service';
import { PdfUploadLimiter } from './upload-limiter';

/**
 * Almacén de archivos cifrados (ADR-0024): guardar (`FileService`), abrir y describir (`FileAccessService`) y el
 * registro de accesos. Global, como el cifrado y el almacenamiento: cada flujo que pase al almacén (documentos de
 * persona, fotos, Libro IVA, boletas) lo usa sin importarlo. El almacenamiento es `OBJECT_STORAGE`, que las pruebas
 * reemplazan por uno en memoria.
 */
@Global()
@Module({
  providers: [
    { provide: OBJECT_STORAGE, useClass: S3ObjectStorage },
    AccessLogService,
    FileOwners,
    PdfInspector,
    PdfUploadLimiter,
    FileService,
    FileAccessService,
    PublicMediaService,
  ],
  exports: [OBJECT_STORAGE, AccessLogService, FileService, FileAccessService, PdfInspector, PublicMediaService],
})
export class FilesModule {}
