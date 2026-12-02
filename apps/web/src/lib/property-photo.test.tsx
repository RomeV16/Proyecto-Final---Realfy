// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const { apiBlob } = vi.hoisted(() => ({ apiBlob: vi.fn() }));
vi.mock('./api-client', () => ({ apiBlob: (...a: unknown[]) => apiBlob(...a) }));

import { hasPhoto, legacyPhotoUrl, photoFilePath, usePhotoSrc } from './property-photo';

describe('fotos de propiedades del almacén cifrado', () => {
  let revoked: string[];
  let counter: number;

  beforeEach(() => {
    revoked = [];
    counter = 0;
    apiBlob.mockReset();
    URL.createObjectURL = vi.fn(() => `blob:foto-${++counter}`);
    URL.revokeObjectURL = vi.fn((u: string) => {
      revoked.push(u);
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('CP-4405 — la ruta del archivo pide la imagen en línea y la miniatura como variante del original', () => {
    expect(photoFilePath('f-1', 'full')).toBe('/files/f-1?disposition=inline');
    expect(photoFilePath('f-1', 'thumb')).toBe('/files/f-1?disposition=inline&variant=thumb');
    expect(photoFilePath('a/b', 'full')).toBe('/files/a%2Fb?disposition=inline');
  });

  it('CP-4405 — una foto anterior al almacén usa su dirección directa; la miniatura cae a la original', () => {
    const photo = { url: 'https://viejo.test/o.jpg', thumbnailUrl: 'https://viejo.test/t.jpg' };
    expect(legacyPhotoUrl(photo, 'full')).toBe('https://viejo.test/o.jpg');
    expect(legacyPhotoUrl(photo, 'thumb')).toBe('https://viejo.test/t.jpg');
    expect(legacyPhotoUrl({ url: 'https://viejo.test/o.jpg' }, 'thumb')).toBe('https://viejo.test/o.jpg');
    expect(legacyPhotoUrl({}, 'full')).toBeNull();
    expect(legacyPhotoUrl(null, 'full')).toBeNull();
  });

  it('CP-4405 — hasPhoto distingue una foto con archivo o dirección de una vacía', () => {
    expect(hasPhoto({ fileId: 'f' })).toBe(true);
    expect(hasPhoto({ url: 'u' })).toBe(true);
    expect(hasPhoto({ thumbnailUrl: 't' })).toBe(true);
    expect(hasPhoto({ url: null, fileId: null })).toBe(false);
    expect(hasPhoto(undefined)).toBe(false);
  });

  it('CP-4406 — una foto anterior no baja nada: devuelve su dirección al instante', () => {
    const { result } = renderHook(() => usePhotoSrc({ url: 'https://viejo.test/o.jpg' }, 'full'));
    expect(result.current).toBe('https://viejo.test/o.jpg');
    expect(apiBlob).not.toHaveBeenCalled();
    expect(renderHook(() => usePhotoSrc(null, 'full')).result.current).toBeNull();
  });

  it('CP-4406 — una foto del almacén se baja con la sesión: undefined mientras carga y después una URL de objeto', async () => {
    apiBlob.mockResolvedValue({ blob: new Blob(['x']), filename: null });
    const { result } = renderHook(() => usePhotoSrc({ fileId: 'f-1' }, 'thumb'));
    expect(result.current).toBeUndefined();
    await waitFor(() => expect(result.current).toBe('blob:foto-1'));
    expect(apiBlob).toHaveBeenCalledWith('/files/f-1?disposition=inline&variant=thumb');
  });

  it('CP-4406 — si no se puede leer la foto devuelve null', async () => {
    apiBlob.mockRejectedValue(new Error('403'));
    const { result } = renderHook(() => usePhotoSrc({ fileId: 'f-1' }, 'full'));
    await waitFor(() => expect(result.current).toBeNull());
  });

  it('CP-4406 — al desmontar o cambiar de foto libera la URL de objeto', async () => {
    apiBlob.mockResolvedValue({ blob: new Blob(['x']), filename: null });
    const { result, rerender, unmount } = renderHook(({ id }) => usePhotoSrc({ fileId: id }, 'full'), { initialProps: { id: 'f-1' } });
    await waitFor(() => expect(result.current).toBe('blob:foto-1'));
    rerender({ id: 'f-2' });
    // Mientras la nueva carga no se muestra la anterior.
    expect(result.current).toBeUndefined();
    await waitFor(() => expect(result.current).toBe('blob:foto-2'));
    expect(revoked).toEqual(['blob:foto-1']);
    unmount();
    expect(revoked).toEqual(['blob:foto-1', 'blob:foto-2']);
  });

  it('CP-4406 — si se desmonta antes de que llegue la foto no crea ninguna URL', async () => {
    let resolve!: (v: { blob: Blob; filename: null }) => void;
    apiBlob.mockReturnValue(new Promise((r) => (resolve = r)));
    const { unmount } = renderHook(() => usePhotoSrc({ fileId: 'f-1' }, 'full'));
    unmount();
    resolve({ blob: new Blob(['x']), filename: null });
    await Promise.resolve();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});
