import {
  type ObjectStorage,
  type PutOptions,
  type StorageBucket,
  ObjectMissingError,
  StorageUnavailableError,
  assertStorageKey,
} from './object-storage';

/**
 * Almacenamiento en memoria para las pruebas (unitarias y e2e): mismo contrato y misma validación de claves que el
 * real, sin un bucket. Deja inspeccionar y manipular lo guardado, y simular un proveedor caído.
 */
export class MemoryObjectStorage implements ObjectStorage {
  readonly objects = new Map<string, { body: Buffer; options: PutOptions }>();
  failing = false;

  private id(bucket: StorageBucket, key: string): string {
    assertStorageKey(bucket, key);
    return `${bucket}:${key}`;
  }

  async put(bucket: StorageBucket, key: string, body: Buffer, options: PutOptions): Promise<void> {
    const id = this.id(bucket, key);
    if (this.failing) throw new StorageUnavailableError();
    this.objects.set(id, { body: Buffer.from(body), options: { ...options } });
  }

  async get(bucket: StorageBucket, key: string): Promise<Buffer> {
    const id = this.id(bucket, key);
    if (this.failing) throw new StorageUnavailableError();
    const found = this.objects.get(id);
    if (!found) throw new ObjectMissingError();
    return Buffer.from(found.body);
  }

  async delete(bucket: StorageBucket, key: string): Promise<void> {
    const id = this.id(bucket, key);
    if (this.failing) throw new StorageUnavailableError();
    this.objects.delete(id);
  }

  /** Lo guardado en una clave, para inspeccionar o manipular desde la prueba. */
  raw(bucket: StorageBucket, key: string): Buffer | undefined {
    return this.objects.get(`${bucket}:${key}`)?.body;
  }

  replace(bucket: StorageBucket, key: string, body: Buffer): void {
    const found = this.objects.get(`${bucket}:${key}`);
    if (!found) throw new Error(`no hay objeto en ${bucket}:${key}`);
    found.body = Buffer.from(body);
  }
}
