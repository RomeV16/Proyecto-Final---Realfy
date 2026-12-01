import { Injectable } from '@nestjs/common';
import { S3Service } from '../../common/media/s3.service';

/**
 * Los PDF de boletas anteriores al almacén cifrado (ADR-0024) conservan su clave en el almacenamiento de objetos. Esto
 * solo sirve para seguir viéndolos: los documentos nuevos se guardan cifrados por `FileService` (propósito `BillPdf`) y
 * se abren por `GET /files/:id`. Se retira cuando se migren los archivos existentes (S8) y se quiten las columnas (S9).
 */
@Injectable()
export class BillDocumentStorage {
  constructor(private readonly s3: S3Service) {}

  /** Enlace temporal de lectura de un documento anterior. */
  async urlFor(key: string): Promise<string> {
    return this.s3.getPresignedUrl(key, 600);
  }
}
