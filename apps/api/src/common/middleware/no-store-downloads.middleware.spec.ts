import { EventEmitter } from 'node:events';
import { NoStoreDownloadsMiddleware } from './no-store-downloads.middleware';

function run(contentType: string | undefined, cacheControl?: string) {
  const headers = new Map<string, string>();
  if (contentType) headers.set('content-type', contentType);
  if (cacheControl) headers.set('cache-control', cacheControl);
  const writeHead = jest.fn().mockReturnThis();
  const res = Object.assign(new EventEmitter(), {
    writeHead,
    getHeader: (k: string) => headers.get(k.toLowerCase()),
    setHeader: (k: string, v: string) => headers.set(k.toLowerCase(), v),
  });
  const next = jest.fn();
  new NoStoreDownloadsMiddleware().use({} as any, res as any, next);
  res.writeHead(200);
  return { headers, writeHead, next };
}

describe('NoStoreDownloadsMiddleware (CP-4411)', () => {
  it.each([
    'application/pdf',
    'text/csv; charset=utf-8',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ])('%s sale con no-store', (type) => {
    const { headers, writeHead, next } = run(type);
    expect(next).toHaveBeenCalled();
    expect(writeHead).toHaveBeenCalledWith(200);
    expect(headers.get('cache-control')).toBe('no-store');
  });

  it('respeta la política que la respuesta ya declara y no toca el resto', () => {
    expect(run('application/pdf', 'private, max-age=60').headers.get('cache-control')).toBe('private, max-age=60');
    expect(run('application/json').headers.has('cache-control')).toBe(false);
    expect(run(undefined).headers.has('cache-control')).toBe(false);
  });
});
