import { DeleteObjectCommand, HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StorageUnavailableError } from './object-storage';

const MISSING = new Set(['NoSuchKey', 'NotFound']);

/** Nombre del error, sin su mensaje: el mensaje del SDK puede traer la dirección o credenciales. */
const errorName = (err: unknown): string => (err instanceof Error ? err.name : typeof err);

/**
 * El bucket anterior al almacén cifrado (`S3_BUCKET`, por defecto `realfy-media`), donde quedan los originales en claro
 * hasta que `ops:purge-legacy-files` los borra. Solo sabe decir si un objeto existe y borrarlo: la aplicación ya no
 * lee de acá ni arma direcciones hacia él.
 */
@Injectable()
export class LegacyBucket {
  private readonly logger = new Logger(LegacyBucket.name);
  private readonly client: Pick<S3Client, 'send'>;
  readonly name: string;

  constructor(config: ConfigService) {
    this.name = config.get<string>('S3_BUCKET', 'realfy-media');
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

  /** Si el objeto sigue en el bucket; ante cualquier otro fallo, `StorageUnavailableError`. */
  async exists(key: string): Promise<boolean> {
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.name, Key: key }));
      return true;
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (MISSING.has(errorName(err)) || status === 404) return false;
      this.logger.error(`No se pudo consultar el objeto anterior (bucket=${this.name}): ${errorName(err)}`);
      throw new StorageUnavailableError();
    }
  }

  /** Borra el objeto y avisa si falla; borrar uno que ya no está no es un error. */
  async delete(key: string): Promise<void> {
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.name, Key: key }));
    } catch (err) {
      this.logger.error(`No se pudo borrar el objeto anterior (bucket=${this.name}): ${errorName(err)}`);
      throw new StorageUnavailableError();
    }
  }
}
