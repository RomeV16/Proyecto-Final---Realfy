import { ConfigService } from '@nestjs/config';
import { LegacyBucket } from './legacy-bucket';
import { StorageUnavailableError } from './object-storage';

describe('LegacyBucket (bucket anterior al almacén cifrado)', () => {
  const build = (send: jest.Mock): LegacyBucket => {
    const bucket = new LegacyBucket(new ConfigService({ S3_ENDPOINT: 'http://localhost:9000', S3_BUCKET: 'viejo' }));
    (bucket as unknown as { client: { send: jest.Mock } }).client = { send };
    return bucket;
  };

  it('CP-4843 — toma el nombre del bucket de S3_BUCKET y por defecto es realfy-media', () => {
    expect(build(jest.fn()).name).toBe('viejo');
    expect(new LegacyBucket(new ConfigService({})).name).toBe('realfy-media');
  });

  it('CP-4843 — exists distingue un objeto presente, uno que no está y un fallo del almacenamiento', async () => {
    const send = jest.fn();
    const bucket = build(send);
    send.mockResolvedValueOnce({});
    await expect(bucket.exists('t/x/original.jpg')).resolves.toBe(true);
    send.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } }));
    await expect(bucket.exists('t/x/original.jpg')).resolves.toBe(false);
    send.mockRejectedValueOnce(Object.assign(new Error('boom'), { name: 'InternalError' }));
    await expect(bucket.exists('t/x/original.jpg')).rejects.toBeInstanceOf(StorageUnavailableError);
  });

  it('CP-4843 — delete borra con el bucket y la clave pedidos y un fallo no devuelve la dirección ni la clave', async () => {
    const send = jest.fn().mockResolvedValue({});
    const bucket = build(send);
    await bucket.delete('t/x/original.jpg');
    expect((send.mock.calls[0][0] as { input: unknown }).input).toEqual({ Bucket: 'viejo', Key: 't/x/original.jpg' });
    send.mockRejectedValueOnce(new Error('http://secreto/viejo/t/x/original.jpg'));
    const err = await bucket.delete('t/x/original.jpg').catch((e) => e);
    expect(err).toBeInstanceOf(StorageUnavailableError);
    expect(JSON.stringify(err.getResponse())).not.toContain('secreto');
  });
});
