import { normalizeSearch } from './normalize-search';

describe('CP-3957 — normalizeSearch', () => {
  it('quita acentos, diéresis y eñes', () => {
    expect(normalizeSearch('Gómez')).toBe('gomez');
    expect(normalizeSearch('NÚÑEZ')).toBe('nunez');
    expect(normalizeSearch('Güemes Ç')).toBe('guemes c');
  });
  it('pasa a minúsculas y simplifica los espacios', () => {
    expect(normalizeSearch('  Juan   PÉREZ \t')).toBe('juan perez');
  });
  it('tolera null y undefined', () => {
    expect(normalizeSearch(null)).toBe('');
    expect(normalizeSearch(undefined)).toBe('');
  });
});
