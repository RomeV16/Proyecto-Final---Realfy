import { Injectable, BadRequestException } from '@nestjs/common';
import sharp from 'sharp';
import { Semaphore } from '../files/semaphore';
import { assertAllowedContent, DetectedFileType, IMAGE_FILE_TYPES } from './file-signature';

/** Las dos versiones de una imagen ya decodificada y recodificada, todavía sin guardar. */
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

  /** Max width for original image */
  private readonly originalMaxWidth = 1920;
  /** Max width for thumbnail */
  private readonly thumbnailWidth = 400;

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
}
