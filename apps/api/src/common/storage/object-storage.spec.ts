import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MemoryObjectStorage } from './memory-object-storage.testing';
import {
  InvalidStorageKeyError,
  ObjectMissingError,
  StorageUnavailableError,
  assertStorageKey,
  privateObjectKey,
} from './object-storage';
import { S3ObjectStorage } from './s3-object-storage';

const T = '6f1d2c3b-0000-4000-8000-000000000001';
const F = '6f1d2c3b-0000-4000-8000-0000000000aa';

describe('CP-3357 — claves opacas del almacenamiento', () => {
  it('la clave privada es v1/<inmobiliaria>/<archivo>, sin nombre, tipo, persona ni extensión', () => {
    expect(privateObjectKey(T, F)).toBe(`v1/${T}/${F}`);
  });

  it('rechaza identificadores con barras, puntos, espacios o vacíos: nada del usuario llega a la clave', () => {
    for (const bad of ['', 'a/b', '..', 'x.pdf', 'con espacio', 'properties', `${'a'.repeat(65)}`]) {
      expect(() => privateObjectKey(bad, F)).toThrow(InvalidStorageKeyError);
      expect(() => privateObjectKey(T, bad)).toThrow(InvalidStorageKeyError);
    }
  });

  it('cada bucket acepta solo su forma de clave', () => {
    expect(() => assertStorageKey('private', `v1/${T}/${F}`)).not.toThrow();
    expect(() => assertStorageKey('public', `v1/${T}/${F}`)).toThrow(InvalidStorageKeyError);
    expect(() => assertStorageKey('public', `m/${F}.jpg`)).not.toThrow();
    expect(() => assertStorageKey('public', `m/${F}-t.jpg`)).not.toThrow();
    expect(() => assertStorageKey('private', `m/${F}.jpg`)).toThrow(InvalidStorageKeyError);
    expect(() => assertStorageKey('private', `${T}/properties/x/original.jpg`)).toThrow(InvalidStorageKeyError);
  });
});

describe('CP-3358 — almacenamiento en memoria (el falso de las pruebas) cumple el mismo contrato', () => {
  it('guarda, lee, borra y distingue los buckets', async () => {
    const storage = new MemoryObjectStorage();
    await storage.put('private', `v1/${T}/${F}`, Buffer.from('cifrado'), { contentType: 'application/octet-stream' });
    expect(await storage.get('private', `v1/${T}/${F}`)).toEqual(Buffer.from('cifrado'));
    await expect(storage.get('public', `m/${F}.jpg`)).rejects.toBeInstanceOf(ObjectMissingError);
    await storage.delete('private', `v1/${T}/${F}`);
    await expect(storage.get('private', `v1/${T}/${F}`)).rejects.toBeInstanceOf(ObjectMissingError);
    await expect(storage.put('private', 'x/../y', Buffer.from('x'), { contentType: 'x' })).rejects.toBeInstanceOf(
      InvalidStorageKeyError,
    );
  });

  it('lo que devuelve es una copia: cambiarla no cambia lo guardado', async () => {
    const storage = new MemoryObjectStorage();
    await storage.put('private', `v1/${T}/${F}`, Buffer.from('abc'), { contentType: 'application/octet-stream' });
    const read = await storage.get('private', `v1/${T}/${F}`);
    read[0] = 0x7a;
    expect(await storage.get('private', `v1/${T}/${F}`)).toEqual(Buffer.from('abc'));
  });
});

describe('CP-3359 — S3ObjectStorage (S3 compatible: MinIO hoy, R2 después)', () => {
  const config = (values: Record<string, string>) =>
    ({ get: (key: string, fallback?: string) => values[key] ?? fallback }) as unknown as ConfigService;
  let send: jest.Mock;
  let storage: S3ObjectStorage;

  beforeEach(() => {
    for (const level of ['log', 'warn', 'error'] as const) jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    storage = new S3ObjectStorage(config({ S3_ENDPOINT: 'http://almacenamiento.test', S3_PRIVATE_BUCKET: 'privado', S3_PUBLIC_BUCKET: 'publico' }));
    send = jest.fn();
    (storage as unknown as { client: { send: jest.Mock } }).client = { send };
  });
  afterEach(() => jest.restoreAllMocks());

  it('usa un bucket por audiencia y los valores por defecto realfy-files y realfy-public', async () => {
    send.mockResolvedValue({});
    await storage.put('private', `v1/${T}/${F}`, Buffer.from('x'), { contentType: 'application/octet-stream' });
    await storage.put('public', `m/${F}.jpg`, Buffer.from('x'), { contentType: 'image/jpeg', cacheControl: 'public, max-age=3600' });
    const [priv, pub] = send.mock.calls.map(([cmd]) => cmd as PutObjectCommand);
    expect(priv).toBeInstanceOf(PutObjectCommand);
    expect(priv.input).toMatchObject({ Bucket: 'privado', Key: `v1/${T}/${F}`, ContentType: 'application/octet-stream' });
    expect(pub.input).toMatchObject({ Bucket: 'publico', Key: `m/${F}.jpg`, CacheControl: 'public, max-age=3600' });

    const defaults = new S3ObjectStorage(config({}));
    expect(defaults.bucketName('private')).toBe('realfy-files');
    expect(defaults.bucketName('public')).toBe('realfy-public');
  });

  it('una clave inválida no llega al proveedor', async () => {
    await expect(storage.get('private', '../otra')).rejects.toBeInstanceOf(InvalidStorageKeyError);
    expect(send).not.toHaveBeenCalled();
  });

  it('lee el objeto, y un objeto que no está es ObjectMissingError; cualquier otro fallo, StorageUnavailableError sin detalles', async () => {
    send.mockResolvedValueOnce({ Body: { transformToByteArray: async () => new Uint8Array([1, 2, 3]) }, ContentLength: 3 });
    expect(await storage.get('private', `v1/${T}/${F}`)).toEqual(Buffer.from([1, 2, 3]));
    expect((send.mock.calls[0][0] as GetObjectCommand).input).toEqual({ Bucket: 'privado', Key: `v1/${T}/${F}` });

    send.mockRejectedValueOnce(Object.assign(new Error('The specified key does not exist.'), { name: 'NoSuchKey' }));
    await expect(storage.get('private', `v1/${T}/${F}`)).rejects.toBeInstanceOf(ObjectMissingError);

    send.mockRejectedValueOnce(new Error('connect ECONNREFUSED http://usuario:clave@almacenamiento.test'));
    const err = await storage.get('private', `v1/${T}/${F}`).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(StorageUnavailableError);
    expect(JSON.stringify((err as StorageUnavailableError).getResponse())).not.toContain('clave');
  });

  it('un objeto más grande que el tope no se baja entero a memoria', async () => {
    send.mockResolvedValueOnce({ Body: { transformToByteArray: jest.fn() }, ContentLength: 64 * 1024 * 1024 });
    await expect(storage.get('private', `v1/${T}/${F}`)).rejects.toBeInstanceOf(StorageUnavailableError);
  });

  it('borra con su bucket; un error al subir o borrar es StorageUnavailableError', async () => {
    send.mockResolvedValueOnce({});
    await storage.delete('private', `v1/${T}/${F}`);
    expect(send.mock.calls[0][0]).toBeInstanceOf(DeleteObjectCommand);
    send.mockRejectedValueOnce(new Error('AccessDenied'));
    await expect(storage.put('private', `v1/${T}/${F}`, Buffer.from('x'), { contentType: 'x' })).rejects.toBeInstanceOf(
      StorageUnavailableError,
    );
    send.mockRejectedValueOnce(new Error('AccessDenied'));
    await expect(storage.delete('private', `v1/${T}/${F}`)).rejects.toBeInstanceOf(StorageUnavailableError);
  });

  it('CP-3389 — un proveedor que no responde se corta en el tiempo máximo (S3_TIMEOUT_MS), con la señal de corte al SDK', async () => {
    const hurried = new S3ObjectStorage(config({ S3_TIMEOUT_MS: '30' }));
    const hang = jest.fn((_cmd: unknown, options?: { abortSignal?: AbortSignal }) => new Promise((_resolve, reject) => {
      options?.abortSignal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    (hurried as unknown as { client: { send: jest.Mock } }).client = { send: hang };
    const started = Date.now();
    await expect(hurried.get('private', `v1/${T}/${F}`)).rejects.toBeInstanceOf(StorageUnavailableError);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(hang.mock.calls[0][1]?.abortSignal).toBeInstanceOf(AbortSignal);
    // Aunque el cliente no respetara la señal, el corte ocurre igual.
    (hurried as unknown as { client: { send: jest.Mock } }).client = { send: jest.fn(() => new Promise(() => undefined)) };
    await expect(hurried.put('private', `v1/${T}/${F}`, Buffer.from('x'), { contentType: 'x' })).rejects.toBeInstanceOf(StorageUnavailableError);
  });
});
