import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import sharp from 'sharp';
import { S3Service } from './s3.service';
import { assertAllowedContent, IMAGE_FILE_TYPES } from './file-signature';

export interface ProcessedMedia {
  originalKey: string;
  thumbnailKey: string;
  url: string;
  thumbnailUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
}

@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);

  /** Max width for original image */
  private readonly originalMaxWidth = 1920;
  /** Max width for thumbnail */
  private readonly thumbnailWidth = 400;

  constructor(private readonly s3: S3Service) {}

  /**
   * Process a Multer file buffer: resize to original + thumbnail, upload both to S3.
   * Returns S3 keys and URLs for both versions.
   *
   * Buffer-to-buffer processing — no temp files.
   */
  async processAndUpload(
    file: { buffer: Buffer; mimetype: string; originalname: string },
    keyPrefix: string,
    opts: { propertyPhoto?: boolean } = {},
  ): Promise<ProcessedMedia> {
    if (!file.buffer || file.buffer.length === 0) {
      throw new BadRequestException({
        error: 'EMPTY_FILE',
        message: 'Uploaded file is empty',
      });
    }

    // El tipo sale del contenido (jpeg, png o webp), no del nombre ni del tipo declarado
    assertAllowedContent(file.buffer, IMAGE_FILE_TYPES);

    // Get image metadata
    const metadata = await sharp(file.buffer)
      .metadata()
      .catch(() => {
        throw new BadRequestException({
          error: 'INVALID_IMAGE',
          message: 'Could not read the image',
        });
      });
    if (!metadata.width || !metadata.height) {
      throw new BadRequestException({
        error: 'INVALID_IMAGE',
        message: 'Could not read image dimensions',
      });
    }

    let originalBuffer: Buffer;
    let thumbnailBuffer: Buffer;
    let originalMeta: sharp.Metadata;
    try {
      // Resize original to max 1920px wide, JPEG 80%
      originalBuffer = await sharp(file.buffer)
        .resize({ width: this.originalMaxWidth, withoutEnlargement: true })
        .jpeg({ quality: 80 })
        .toBuffer();

      // Resize thumbnail to 400px wide, JPEG 70%
      thumbnailBuffer = await sharp(file.buffer)
        .resize({ width: this.thumbnailWidth, withoutEnlargement: true })
        .jpeg({ quality: 70 })
        .toBuffer();

      // Get processed dimensions
      originalMeta = await sharp(originalBuffer).metadata();
    } catch {
      throw new BadRequestException({
        error: 'INVALID_IMAGE',
        message: 'Could not read the image',
      });
    }

    const originalKey = `${keyPrefix}/original.jpg`;
    const thumbnailKey = `${keyPrefix}/thumb.jpg`;

    // Upload to S3 — upload both before returning
    // If either upload fails, the S3Service throws with context
    await this.s3.upload(originalKey, originalBuffer, 'image/jpeg', opts);
    await this.s3.upload(thumbnailKey, thumbnailBuffer, 'image/jpeg', opts);

    return {
      originalKey,
      thumbnailKey,
      url: this.s3.getObjectUrl(originalKey),
      thumbnailUrl: this.s3.getObjectUrl(thumbnailKey),
      width: originalMeta.width ?? metadata.width,
      height: originalMeta.height ?? metadata.height,
      sizeBytes: originalBuffer.length,
    };
  }

  /**
   * Delete both original and thumbnail from S3.
   */
  async deleteMedia(keyPrefix: string): Promise<void> {
    await this.s3.delete(`${keyPrefix}/original.jpg`);
    await this.s3.delete(`${keyPrefix}/thumb.jpg`);
  }
}
