import { BadGatewayException, InternalServerErrorException } from '@nestjs/common';

/**
 * Almacenamiento de objetos del almacén de archivos (ADR-0024). Es una interfaz sin nada de un proveedor: hoy la
 * implementa `S3ObjectStorage` (S3 compatible: el MinIO de Railway) y el destino es Cloudflare R2, que habla el
 * mismo protocolo. Las pruebas la reemplazan por `MemoryObjectStorage`.
 *
 * - `private`: objetos cifrados de los archivos privados (`v1/<inmobiliaria>/<archivo>`). Sin política anónima.
 * - `public`: copias en claro de las fotos publicadas (`m/<uuid>.jpg`). Política anónima de solo lectura.
 *
 * Toda clave se valida antes de llegar al proveedor: nada que escriba el usuario forma parte de una clave.
 */
export type StorageBucket = 'private' | 'public';

export interface PutOptions {
  contentType: string;
  cacheControl?: string;
}

export interface ObjectStorage {
  put(bucket: StorageBucket, key: string, body: Buffer, options: PutOptions): Promise<void>;
  /** El objeto entero. `ObjectMissingError` si no existe; `StorageUnavailableError` ante cualquier otro fallo. */
  get(bucket: StorageBucket, key: string): Promise<Buffer>;
  delete(bucket: StorageBucket, key: string): Promise<void>;
}

export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');

/** Identificadores de la clave: los UUID de la base. Sin barras, puntos ni espacios. */
const ID = /^[A-Za-z0-9-]{1,64}$/;
const PRIVATE_KEY = /^v1\/[A-Za-z0-9-]{1,64}\/[A-Za-z0-9-]{1,64}$/;
const PUBLIC_KEY = /^m\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(-t)?\.jpg$/;

/** Error de programación: una clave que no tiene la forma de su bucket. Se responde como un 500 genérico. */
export class InvalidStorageKeyError extends Error {
  constructor(reason: string) {
    super(`Clave de almacenamiento inválida: ${reason}`);
    this.name = 'InvalidStorageKeyError';
  }
}

/** La fila existe y el objeto no: el almacenamiento perdió algo o la fila apunta mal. */
export class ObjectMissingError extends InternalServerErrorException {
  constructor() {
    super({ error: 'FILE_STORAGE_ERROR', message: 'El archivo no está disponible.' });
    this.name = 'ObjectMissingError';
  }
}

/** El proveedor no respondió o rechazó el pedido. Sin detalles hacia afuera (pueden llevar la dirección o credenciales). */
export class StorageUnavailableError extends BadGatewayException {
  constructor() {
    super({ error: 'FILE_STORAGE_UNAVAILABLE', message: 'El almacenamiento de archivos no respondió.' });
    this.name = 'StorageUnavailableError';
  }
}

/** `v1/<inmobiliaria>/<archivo>`: el prefijo de versión deja cambiar el esquema sin colisiones. */
export function privateObjectKey(tenantId: string, fileId: string): string {
  if (!ID.test(tenantId) || tenantId === 'properties') throw new InvalidStorageKeyError('inmobiliaria');
  if (!ID.test(fileId) || fileId === 'properties') throw new InvalidStorageKeyError('archivo');
  return `v1/${tenantId}/${fileId}`;
}

export function assertStorageKey(bucket: StorageBucket, key: string): void {
  const ok = typeof key === 'string' && (bucket === 'private' ? PRIVATE_KEY : PUBLIC_KEY).test(key);
  if (!ok) throw new InvalidStorageKeyError(`no es una clave del bucket ${bucket}`);
}
