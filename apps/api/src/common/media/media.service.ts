import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import sharp from 'sharp';
import { S3Service } from './s3.service';
import { Semaphore } from '../files/semaphore';
import { assertAllowedContent, DetectedFileType, IMAGE_FILE_TYPES } from './file-signature';

export interface ProcessedMedia {
  originalKey: string;
  thumbnailKey: string;
  url: string;
  thumbnailUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
}

/** Las dos versiones de una imagen ya decodificada y recodificada, todavía sin subir. */
export interface ProcessedImage {
  original: Buffer;
  thumbnail: Buffer;
  width: number;
  height: number;
  sizeBytes: number;
}

/** Tope de píxeles de la imagen de entrada (alto por ancho): protege la memoria del servidor. */
export const MAX_INPUT_PIXELS = 40_000_000;

/**
 * Decodificaciones de imagen a la vez (B4 de la revisión del PR #300): cada una ocupa CPU y entre 100 y 200 MB. El
 * resto espera su turno; las subidas no dejan de funcionar, solo se serializan.
 */
export const IMAGE_DECODE_CONCURRENCY = 2;

@Injectable()
export class MediaService {
  private readonly decodeSlots = new Semaphore(IMAGE_DECODE_CONCURRENCY);

  private readonly logger = new Logger(MediaService.name);

  /** Max width for original image */
  private readonly originalMaxWidth = 1920;
  /** Max width for thumbnail */
  private readonly thumbnailWidth = 400;

  constructor(private readonly s3: S3Service) {}

  /**
   * Valida el contenido, decodifica una sola vez y recodifica a JPEG (original y miniatura),
   * respetando la orientación EXIF antes de descartar los metadatos. No toca el
   * almacenamiento: se llama ANTES de escribir nada en la base, para que un archivo
   * ilegible no deje registros a medias.
   *
   * 400 `EMPTY_FILE`, `FILE_TYPE_NOT_ALLOWED`, `HEIC_NOT_SUPPORTED`, `IMAGE_TOO_LARGE`
   * o `INVALID_IMAGE`.
   */
  async processImage(
    file: { buffer: Buffer },
    allowed: readonly DetectedFileType[] = IMAGE_FILE_TYPES,
  ): Promise<ProcessedImage> {
    if (!file.buffer || file.buffer.length === 0) {
      throw new BadRequestException({
        error: 'EMPTY_FILE',
        message: 'Uploaded file is empty',
      });
    }

    // El tipo sale del contenido, no del nombre ni del tipo declarado
    assertAllowedContent(file.buffer, allowed);

    try {
      const { decoded, thumbnail } = await this.decodeSlots.run(async () => {
        const decoded = await sharp(file.buffer, { limitInputPixels: MAX_INPUT_PIXELS, sequentialRead: true })
          .rotate()
          .resize({ width: this.originalMaxWidth, withoutEnlargement: true })
          .jpeg({ quality: 80 })
          .toBuffer({ resolveWithObject: true });
        if (!decoded.info.width || !decoded.info.height) throw new Error('no dimensions');

        // La miniatura sale del original ya reducido: no se decodifica la imagen grande otra vez
        const thumbnail = await sharp(decoded.data)
          .resize({ width: this.thumbnailWidth, withoutEnlargement: true })
          .jpeg({ quality: 70 })
          .toBuffer();
        return { decoded, thumbnail };
      });

      return {
        original: decoded.data,
        thumbnail,
        width: decoded.info.width,
        height: decoded.info.height,
        sizeBytes: decoded.data.length,
      };
    } catch (err) {
      if (/pixel limit/i.test((err as Error).message)) {
        throw new BadRequestException({
          error: 'IMAGE_TOO_LARGE',
          message: 'The image has too many pixels',
        });
      }
      throw new BadRequestException({
        error: 'INVALID_IMAGE',
        message: 'Could not read the image',
      });
    }
  }

  /**
   * Sube las dos versiones de una imagen ya procesada.
   * Si alguna subida falla, S3Service lanza con contexto.
   */
  async uploadProcessed(
    processed: ProcessedImage,
    keyPrefix: string,
    opts: { propertyPhoto?: boolean } = {},
  ): Promise<ProcessedMedia> {
    const originalKey = `${keyPrefix}/original.jpg`;
    const thumbnailKey = `${keyPrefix}/thumb.jpg`;

    await this.s3.upload(originalKey, processed.original, 'image/jpeg', opts);
    await this.s3.upload(thumbnailKey, processed.thumbnail, 'image/jpeg', opts);

    return {
      originalKey,
      thumbnailKey,
      url: this.s3.getObjectUrl(originalKey),
      thumbnailUrl: this.s3.getObjectUrl(thumbnailKey),
      width: processed.width,
      height: processed.height,
      sizeBytes: processed.sizeBytes,
    };
  }

  /**
   * Procesa y sube. Los puntos de subida que crean registros usan `processImage` antes de
   * escribir en la base y `uploadProcessed` después; esto es para los que no crean nada antes.
   */
  async processAndUpload(
    file: { buffer: Buffer; mimetype?: string; originalname?: string },
    keyPrefix: string,
    opts: { propertyPhoto?: boolean; allowed?: readonly DetectedFileType[] } = {},
  ): Promise<ProcessedMedia> {
    const processed = await this.processImage(file, opts.allowed);
    return this.uploadProcessed(processed, keyPrefix, { propertyPhoto: opts.propertyPhoto });
  }

  /**
   * Delete both original and thumbnail from S3.
   */
  async deleteMedia(keyPrefix: string): Promise<void> {
    await this.s3.delete(`${keyPrefix}/original.jpg`);
    await this.s3.delete(`${keyPrefix}/thumb.jpg`);
  }
}
