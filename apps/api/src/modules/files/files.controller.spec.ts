import { EventEmitter } from 'node:events';
import { StreamableFile } from '@nestjs/common';
import type { FileAccessService, OpenedFile } from '../../common/files/file-access.service';
import { FilesBusyError } from '../../common/files/semaphore';
import { FilesController, sendDeadlineMs } from './files.controller';

/** Respuesta de Express mínima: cabeceras y los eventos de fin y de corte. */
class FakeResponse extends EventEmitter {
  headers: Record<string, string> = {};
  destroyed = false;
  writableFinished = false;
  destroy() {
    this.destroyed = true;
    this.emit('close');
    return this;
  }
  set(values: Record<string, string> | string, value?: string) {
    if (typeof values === 'string') this.headers[values] = value ?? '';
    else Object.assign(this.headers, values);
    return this;
  }
}

function opened(release: () => void): OpenedFile {
  return {
    content: Buffer.from('%PDF-1.4'),
    mimeType: 'application/pdf',
    fileName: 'a.pdf',
    cacheControl: 'no-store',
    disposition: 'attachment',
    release,
  };
}

/** M1 de la revisión del PR #284: lo tomado del semáforo se devuelve cuando la respuesta termina o el cliente corta. */
describe('CP-3388 — la descarga devuelve su lugar en memoria al terminar o al cortarse, una sola vez', () => {
  const call = (files: Partial<FileAccessService>, res: FakeResponse, headers: Record<string, string | undefined> = {}) =>
    new FilesController(files as FileAccessService).download('id', undefined, undefined, headers['user-agent'], headers['sec-fetch-site'], headers.referer, res as never);

  it('al terminar de enviar (finish y después close) libera una sola vez', async () => {
    const release = jest.fn();
    const res = new FakeResponse();
    const body = await call({ open: async () => opened(release) }, res);
    expect(body).toBeInstanceOf(StreamableFile);
    expect(release).not.toHaveBeenCalled();
    res.emit('finish');
    res.emit('close');
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('si el cliente corta antes de terminar (solo close), también libera', async () => {
    const release = jest.fn();
    const res = new FakeResponse();
    await call({ open: async () => opened(release) }, res);
    res.emit('close');
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('si la conexión ya estaba cerrada cuando el archivo estuvo listo, libera enseguida', async () => {
    const release = jest.fn();
    const res = new FakeResponse();
    res.destroyed = true;
    await call({ open: async () => opened(release) }, res);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('ocupado: 503 con Retry-After', async () => {
    const res = new FakeResponse();
    const err = await call(
      {
        open: async () => {
          throw new FilesBusyError(7);
        },
      },
      res,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FilesBusyError);
    expect(res.headers['Retry-After']).toBe('7');
  });

  it('CP-3414 — un cliente que lee muy lento no retiene su lugar: al vencer el tiempo de envío se corta y se libera (B-15)', async () => {
    jest.useFakeTimers();
    try {
      const release = jest.fn();
      const res = new FakeResponse();
      await call({ open: async () => opened(release) }, res);
      jest.advanceTimersByTime(sendDeadlineMs(8) - 1);
      expect(release).not.toHaveBeenCalled();
      expect(res.destroyed).toBe(false);
      jest.advanceTimersByTime(1);
      expect(res.destroyed).toBe(true);
      expect(release).toHaveBeenCalledTimes(1);
      res.emit('close');
      expect(release).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('CP-3414 — el tiempo de envío crece con el tamaño (15 s más 128 KB/s, hasta 3 min) y se cancela al terminar', async () => {
    expect(sendDeadlineMs(0)).toBe(15_000);
    expect(sendDeadlineMs(15 * 1024 * 1024)).toBe(15_000 + 120_000);
    expect(sendDeadlineMs(64 * 1024 * 1024)).toBe(180_000);
    jest.useFakeTimers();
    try {
      const release = jest.fn();
      const res = new FakeResponse();
      await call({ open: async () => opened(release) }, res);
      res.emit('finish');
      jest.advanceTimersByTime(sendDeadlineMs(8) + 1);
      expect(res.destroyed).toBe(false);
      expect(release).toHaveBeenCalledTimes(1);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('pasa al servicio de dónde viene el pedido (Sec-Fetch-Site y Referer) y el navegador', async () => {
    const open = jest.fn(async () => opened(() => undefined));
    await call({ open }, new FakeResponse(), { 'user-agent': 'UA', 'sec-fetch-site': 'same-site', referer: 'https://app.realfy.app/x' });
    expect(open).toHaveBeenCalledWith(
      expect.objectContaining({ userAgent: 'UA', fetchSite: 'same-site', referer: 'https://app.realfy.app/x' }),
    );
  });
});
