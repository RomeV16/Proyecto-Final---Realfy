import { describe, expect, it } from 'vitest';
import { API_BASE_URL } from './api-client';
import { attachmentLinks, fileUrl } from './file-url';

describe('fileUrl', () => {
  it('CP-3911 arma la dirección de la API, sin nada del almacenamiento', () => {
    expect(fileUrl('abc')).toBe(`${API_BASE_URL}/files/abc`);
    expect(fileUrl('abc', { thumb: true })).toBe(`${API_BASE_URL}/files/abc?variant=thumb`);
    expect(fileUrl('abc', { thumb: true, inline: true })).toBe(`${API_BASE_URL}/files/abc?variant=thumb&disposition=inline`);
    expect(fileUrl('a/b c')).toBe(`${API_BASE_URL}/files/a%2Fb%20c`);
  });
});

describe('attachmentLinks', () => {
  it('CP-3912 un adjunto cifrado se ve por la API: miniatura con el id del original y original en línea', () => {
    expect(attachmentLinks({ fileId: 'f1', thumbFileId: 't1', url: null, thumbnailUrl: null })).toEqual({
      thumbSrc: `${API_BASE_URL}/files/f1?variant=thumb&disposition=inline`,
      openHref: `${API_BASE_URL}/files/f1?disposition=inline`,
    });
  });

  it('CP-3912 sin miniatura propia se muestra el original', () => {
    expect(attachmentLinks({ fileId: 'f1' }).thumbSrc).toBe(`${API_BASE_URL}/files/f1?disposition=inline`);
  });

  it('CP-3913 un adjunto anterior conserva su dirección, con la miniatura si la tiene', () => {
    expect(attachmentLinks({ url: 'https://x.test/a.png', thumbnailUrl: 'https://x.test/t.png' })).toEqual({
      thumbSrc: 'https://x.test/t.png',
      openHref: 'https://x.test/a.png',
    });
    expect(attachmentLinks({ url: 'https://x.test/a.png' })).toEqual({ thumbSrc: 'https://x.test/a.png', openHref: 'https://x.test/a.png' });
    expect(attachmentLinks({})).toEqual({ thumbSrc: null, openHref: null });
  });
});

describe('CP-3978 — fileUrl arma la dirección de la API, nunca del almacenamiento', () => {
  it('descarga por defecto, con el id codificado', () => {
    expect(fileUrl('abc')).toBe(`${API_BASE_URL}/files/abc`);
    expect(fileUrl('a/b?c')).toBe(`${API_BASE_URL}/files/a%2Fb%3Fc`);
  });

  it('pide la miniatura o la vista en la página con parámetros de consulta', () => {
    expect(fileUrl('abc', { thumb: true })).toBe(`${API_BASE_URL}/files/abc?variant=thumb`);
    expect(fileUrl('abc', { inline: true })).toBe(`${API_BASE_URL}/files/abc?disposition=inline`);
    expect(fileUrl('abc', { thumb: true, inline: true })).toBe(`${API_BASE_URL}/files/abc?variant=thumb&disposition=inline`);
  });
});
