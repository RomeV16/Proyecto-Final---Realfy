import { Module } from '@nestjs/common';
import { FilesController } from './files.controller';

/** Rutas de los archivos privados; el almacén vive en `common/files` (global). */
@Module({ controllers: [FilesController] })
export class FilesHttpModule {}
