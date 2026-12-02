import { Readable } from 'node:stream';
import { HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { S3Service } from './s3.service';

/** Lectura del bucket anterior con tope: el objeto enorme nunca se carga entero. */
describe('S3Service.readLegacy', () => {
  const build = (send: jest.Mock): S3Service => {
    const service = new S3Service(new ConfigService({ S3_ENDPOINT: 'http://localhost:9000' }));
    (service as unknown as { client: { send: jest.Mock } }).client = { send };
    return service;
  };

  it('devuelve el contenido cuando entra en el tope', async () => {
    const send = jest.fn().mockResolvedValue({ ContentLength: 5, Body: Readable.from([Buffer.from('ab'), Buffer.from('cde')]) });
    expect((await build(send).readLegacy('t/x.pdf', 10))?.toString()).toBe('abcde');
  });

  it('corta antes de leer si el tamaño declarado supera el tope (LEGACY_TOO_LARGE)', async () => {
    const body = Readable.from([Buffer.alloc(10)]);
    const send = jest.fn().mockResolvedValue({ ContentLength: 11, Body: body });
    await expect(build(send).readLegacy('t/x.pdf', 10)).rejects.toMatchObject({ response: { error: 'LEGACY_TOO_LARGE' } });
    expect(body.destroyed).toBe(true);
  });

  it('corta durante la lectura si el cuerpo supera el tope aunque no declare tamaño', async () => {
    const body = Readable.from([Buffer.alloc(6), Buffer.alloc(6), Buffer.alloc(6)]);
    const send = jest.fn().mockResolvedValue({ Body: body });
    const error = await build(send).readLegacy('t/x.pdf', 10).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getResponse()).toMatchObject({ error: 'LEGACY_TOO_LARGE' });
    expect(body.destroyed).toBe(true);
  });

  it('un objeto que no existe es null y cualquier otro fallo es un error', async () => {
    expect(await build(jest.fn().mockRejectedValue({ name: 'NoSuchKey' })).readLegacy('t/x.pdf', 10)).toBeNull();
    await expect(build(jest.fn().mockRejectedValue({ name: 'Boom' })).readLegacy('t/x.pdf', 10)).rejects.toMatchObject({ response: { error: 'S3_DOWNLOAD_FAILED' } });
  });
});
