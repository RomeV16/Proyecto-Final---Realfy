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

/** Tiempo máximo de una operación completa (pedido y cuerpo), por defecto. */
const DEFAULT_TIMEOUT_MS = 30_000;
/** Tiempo máximo para abrir la conexión. */
const CONNECTION_TIMEOUT_MS = 5_000;

class StorageTimeout extends Error {
  constructor() {
    super('tiempo máximo del almacenamiento');
    this.name = 'StorageTimeout';
  }
}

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
  private readonly timeoutMs: number;

  constructor(config: ConfigService) {
    const timeout = Number(config.get<string>('S3_TIMEOUT_MS', String(DEFAULT_TIMEOUT_MS)));
    this.timeoutMs = Number.isInteger(timeout) && timeout > 0 ? timeout : DEFAULT_TIMEOUT_MS;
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
      requestHandler: { connectionTimeout: CONNECTION_TIMEOUT_MS, requestTimeout: this.timeoutMs },
    });
  }

  /**
   * Corre la operación con tiempo máximo: la señal de corte va al SDK y, aunque el SDK no la respetara, la promesa se
   * rechaza al vencer. Así una lectura colgada nunca retiene memoria ni un lugar del semáforo para siempre.
   */
  private withDeadline<T>(operation: (abortSignal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new StorageTimeout());
      }, this.timeoutMs);
      timer.unref();
    });
    return Promise.race([operation(controller.signal), deadline]).finally(() => clearTimeout(timer));
  }

  bucketName(bucket: StorageBucket): string {
    return this.buckets[bucket];
  }

  async put(bucket: StorageBucket, key: string, body: Buffer, options: PutOptions): Promise<void> {
    assertStorageKey(bucket, key);
    try {
      await this.withDeadline((abortSignal) => this.client.send(
        new PutObjectCommand({
          Bucket: this.buckets[bucket],
          Key: key,
          Body: body,
          ContentType: options.contentType,
          ...(options.cacheControl ? { CacheControl: options.cacheControl } : {}),
        }),
        { abortSignal },
      ));
    } catch (err) {
      this.logger.error(`No se pudo guardar el objeto (bucket=${bucket} clave=${key}): ${errorName(err)}`);
      throw new StorageUnavailableError();
    }
  }

  async get(bucket: StorageBucket, key: string): Promise<Buffer> {
    assertStorageKey(bucket, key);
    try {
      return await this.withDeadline(async (abortSignal) => {
        const res = await this.client.send(new GetObjectCommand({ Bucket: this.buckets[bucket], Key: key }), { abortSignal });
        if ((res.ContentLength ?? 0) > MAX_OBJECT_BYTES || !res.Body) throw new Error('fuera de tope o sin cuerpo');
        return Buffer.from(await res.Body.transformToByteArray());
      });
    } catch (err) {
      if (MISSING.has(errorName(err))) {
        this.logger.error(`Falta el objeto de un archivo (bucket=${bucket} clave=${key})`);
        throw new ObjectMissingError();
      }
      this.logger.error(`No se pudo leer el objeto (bucket=${bucket} clave=${key}): ${errorName(err)}`);
      throw new StorageUnavailableError();
    }
  }

  async delete(bucket: StorageBucket, key: string): Promise<void> {
    assertStorageKey(bucket, key);
    try {
      await this.withDeadline((abortSignal) =>
        this.client.send(new DeleteObjectCommand({ Bucket: this.buckets[bucket], Key: key }), { abortSignal }),
      );
    } catch (err) {
      this.logger.error(`No se pudo borrar el objeto (bucket=${bucket} clave=${key}): ${errorName(err)}`);
      throw new StorageUnavailableError();
    }
  }
}
