import {
  Injectable,
  Logger,
  HttpException,
  HttpStatus,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  CreateBucketCommand,
  HeadBucketCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { assertSafeObjectKey } from './object-key';

@Injectable()
export class S3Service implements OnModuleInit {
  private readonly logger = new Logger(S3Service.name);
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(private readonly config: ConfigService) {
    const endpoint = this.config.get<string>('S3_ENDPOINT');
    const region = this.config.get<string>('S3_REGION', 'us-east-1');
    const accessKeyId = this.config.get<string>('S3_ACCESS_KEY', '');
    const secretAccessKey = this.config.get<string>('S3_SECRET_KEY', '');

    this.bucket = this.config.get<string>('S3_BUCKET', 'realfy-media');

    this.client = new S3Client({
      endpoint,
      region,
      credentials: { accessKeyId, secretAccessKey },
      forcePathStyle: true, // required for MinIO
    });
  }

  async onModuleInit() {
    try {
      await this.ensureBucket();
    } catch (err) {
      // Log but don't crash — bucket creation may fail in test environments
      this.logger.warn(
        `Could not ensure S3 bucket exists: bucket=${this.bucket} error=${(err as Error).message}`,
      );
    }
  }

  /**
   * Create the bucket if it doesn't exist.
   */
  async ensureBucket(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch {
      this.logger.log(`Creating S3 bucket: ${this.bucket}`);
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
    }
  }

  /**
   * Upload a buffer to S3.
   *
   * Toda subida pasa por acá: la clave se valida antes de escribir (solo `[A-Za-z0-9_-]`,
   * sin `..` ni segmentos vacíos) y solo una foto de propiedad (`propertyPhoto`) puede
   * llevar el segmento `properties`, el único que el bucket deja leer sin firma. Una
   * clave inválida es un error de programación y lanza `InvalidObjectKeyError`.
   */
  async upload(
    key: string,
    buffer: Buffer,
    contentType: string,
    opts: { propertyPhoto?: boolean; contentDisposition?: string } = {},
  ): Promise<void> {
    assertSafeObjectKey(key, opts);
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: buffer,
          ContentType: contentType,
          ...(opts.contentDisposition ? { ContentDisposition: opts.contentDisposition } : {}),
        }),
      );
      this.logger.log(`S3 upload success: bucket=${this.bucket} key=${key}`);
    } catch (err) {
      const message = (err as Error).message;
      this.logger.error(
        `S3 upload failed: bucket=${this.bucket} key=${key} error=${message}`,
      );
      // El bucket y la clave quedan en el registro del servidor; el cliente no los ve
      throw new HttpException(
        {
          error: 'S3_UPLOAD_FAILED',
          message: 'Failed to upload file to storage',
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Read an object into memory. Lets the API hand a stored file to an
   * authenticated caller instead of linking to the storage.
   */
  async getObject(key: string): Promise<Buffer> {
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      const bytes = await res.Body?.transformToByteArray();
      if (!bytes) throw new Error('empty body');
      return Buffer.from(bytes);
    } catch (err) {
      const message = (err as Error).message;
      this.logger.error(`S3 download failed: bucket=${this.bucket} key=${key} error=${message}`);
      throw new HttpException(
        { error: 'S3_DOWNLOAD_FAILED', message: 'Failed to read file from storage' },
        HttpStatus.BAD_GATEWAY,
      );
    }
  }

  /**
   * Lee un objeto del bucket anterior: `null` si no existe y error ante cualquier otro fallo. Lo usa la migración
   * de los archivos anteriores al almacén cifrado (`ops:migrate-files`); se retira junto con este servicio (S9).
   * Con `maxBytes` mira el tamaño declarado antes de leer y corta la lectura si el cuerpo lo supera: un objeto
   * enorme del bucket anterior nunca se carga entero en memoria (`LEGACY_TOO_LARGE`).
   */
  async readLegacy(key: string, maxBytes: number = Number.POSITIVE_INFINITY): Promise<Buffer | null> {
    const tooLarge = () => new HttpException({ error: 'LEGACY_TOO_LARGE', message: 'Legacy object exceeds the size limit' }, HttpStatus.PAYLOAD_TOO_LARGE);
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      const body = res.Body as (AsyncIterable<Uint8Array> & { destroy?: () => void }) | undefined;
      if (!body) throw new Error('empty body');
      if (typeof res.ContentLength === 'number' && res.ContentLength > maxBytes) {
        body.destroy?.();
        throw tooLarge();
      }
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of body) {
        total += chunk.length;
        if (total > maxBytes) {
          body.destroy?.();
          throw tooLarge();
        }
        chunks.push(Buffer.from(chunk));
      }
      return Buffer.concat(chunks);
    } catch (err) {
      if (err instanceof HttpException) throw err;
      const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (e.name === 'NoSuchKey' || e.name === 'NotFound' || e.$metadata?.httpStatusCode === 404) return null;
      this.logger.error(`S3 legacy read failed: bucket=${this.bucket} key=${key} error=${e.name ?? 'unknown'}`);
      throw new HttpException({ error: 'S3_DOWNLOAD_FAILED', message: 'Failed to read file from storage' }, HttpStatus.BAD_GATEWAY);
    }
  }

  /** Borra un objeto del bucket anterior y avisa si falla (a diferencia de `delete`, que ignora el error). */
  async deleteStrict(key: string): Promise<void> {
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (err) {
      this.logger.error(`S3 strict delete failed: bucket=${this.bucket} key=${key} error=${(err as Error).name}`);
      throw new HttpException({ error: 'S3_DELETE_FAILED', message: 'Failed to delete file from storage' }, HttpStatus.BAD_GATEWAY);
    }
  }

  /**
   * Delete an object from S3.
   */
  async delete(key: string): Promise<void> {
    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      );
      this.logger.log(`S3 delete success: bucket=${this.bucket} key=${key}`);
    } catch (err) {
      const message = (err as Error).message;
      this.logger.error(
        `S3 delete failed: bucket=${this.bucket} key=${key} error=${message}`,
      );
      // Don't throw on delete — orphan cleanup is best-effort
    }
  }

  /**
   * Generate a pre-signed URL for reading an object.
   */
  async getPresignedUrl(key: string, expiresIn = 3600): Promise<string> {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      { expiresIn },
    );
  }

  /**
   * Build the public URL for an object.
   * Uses the S3 endpoint + bucket + key path.
   */
  getObjectUrl(key: string): string {
    const endpoint = this.config.get<string>('S3_ENDPOINT', 'http://localhost:9000');
    return `${endpoint}/${this.bucket}/${key}`;
  }

  /**
   * Inverso de `getObjectUrl`: la clave de un objeto a partir de la URL que se guardó en la
   * base, o `null` si la URL no es de este bucket.
   */
  keyFromObjectUrl(url: string): string | null {
    const prefix = this.getObjectUrl('');
    return typeof url === 'string' && url.startsWith(prefix) && url.length > prefix.length
      ? url.slice(prefix.length)
      : null;
  }
}
