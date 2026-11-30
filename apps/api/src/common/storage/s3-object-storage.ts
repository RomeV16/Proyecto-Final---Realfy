import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MAX_PLAINTEXT_BYTES, OBJECT_OVERHEAD_BYTES } from '../file-crypto/format';
import {
  type ObjectStorage,
  type PutOptions,
  type StorageBucket,
  ObjectMissingError,
  StorageUnavailableError,
  assertStorageKey,
} from './object-storage';

/** Un objeto privado nunca supera el tope del cifrado más su sobrecarga; uno mayor no se baja a memoria. */
const MAX_OBJECT_BYTES = MAX_PLAINTEXT_BYTES + OBJECT_OVERHEAD_BYTES;

const MISSING = new Set(['NoSuchKey', 'NotFound']);

/** Nombre del error, sin su mensaje: el mensaje del SDK puede traer la dirección o credenciales. */
const errorName = (err: unknown): string => (err instanceof Error ? err.name : typeof err);

/**
 * Implementación S3 compatible de `ObjectStorage` (MinIO hoy, Cloudflare R2 después; ADR-0024). Usa la misma
 * dirección y las mismas credenciales que el resto del almacenamiento (`S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY`,
 * `S3_SECRET_KEY`) y dos buckets propios: `S3_PRIVATE_BUCKET` (por defecto `realfy-files`) y `S3_PUBLIC_BUCKET`
 * (por defecto `realfy-public`). No crea buckets al arrancar: los crea quien opera el ambiente, con su política
 * (docs/despliegue.md); la credencial de la API no necesita ese permiso.
 */
@Injectable()
export class S3ObjectStorage implements ObjectStorage {
  private readonly logger = new Logger(S3ObjectStorage.name);
  private readonly client: Pick<S3Client, 'send'>;
  private readonly buckets: Record<StorageBucket, string>;

  constructor(config: ConfigService) {
    this.buckets = {
      private: config.get<string>('S3_PRIVATE_BUCKET', 'realfy-files'),
      public: config.get<string>('S3_PUBLIC_BUCKET', 'realfy-public'),
    };
    this.client = new S3Client({
      endpoint: config.get<string>('S3_ENDPOINT'),
      region: config.get<string>('S3_REGION', 'us-east-1'),
      credentials: {
        accessKeyId: config.get<string>('S3_ACCESS_KEY', ''),
        secretAccessKey: config.get<string>('S3_SECRET_KEY', ''),
      },
      forcePathStyle: true,
    });
  }

  bucketName(bucket: StorageBucket): string {
    return this.buckets[bucket];
  }

  async put(bucket: StorageBucket, key: string, body: Buffer, options: PutOptions): Promise<void> {
    assertStorageKey(bucket, key);
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.buckets[bucket],
          Key: key,
          Body: body,
          ContentType: options.contentType,
          ...(options.cacheControl ? { CacheControl: options.cacheControl } : {}),
        }),
      );
    } catch (err) {
      this.logger.error(`No se pudo guardar el objeto (bucket=${bucket} clave=${key}): ${errorName(err)}`);
      throw new StorageUnavailableError();
    }
  }

  async get(bucket: StorageBucket, key: string): Promise<Buffer> {
    assertStorageKey(bucket, key);
    let res;
    try {
      res = await this.client.send(new GetObjectCommand({ Bucket: this.buckets[bucket], Key: key }));
    } catch (err) {
      if (MISSING.has(errorName(err))) {
        this.logger.error(`Falta el objeto de un archivo (bucket=${bucket} clave=${key})`);
        throw new ObjectMissingError();
      }
      this.logger.error(`No se pudo leer el objeto (bucket=${bucket} clave=${key}): ${errorName(err)}`);
      throw new StorageUnavailableError();
    }
    if ((res.ContentLength ?? 0) > MAX_OBJECT_BYTES || !res.Body) {
      this.logger.error(`Objeto fuera de tope o sin cuerpo (bucket=${bucket} clave=${key})`);
      throw new StorageUnavailableError();
    }
    try {
      return Buffer.from(await res.Body.transformToByteArray());
    } catch (err) {
      this.logger.error(`No se pudo leer el cuerpo del objeto (bucket=${bucket} clave=${key}): ${errorName(err)}`);
      throw new StorageUnavailableError();
    }
  }

  async delete(bucket: StorageBucket, key: string): Promise<void> {
    assertStorageKey(bucket, key);
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.buckets[bucket], Key: key }));
    } catch (err) {
      this.logger.error(`No se pudo borrar el objeto (bucket=${bucket} clave=${key}): ${errorName(err)}`);
      throw new StorageUnavailableError();
    }
  }
}
