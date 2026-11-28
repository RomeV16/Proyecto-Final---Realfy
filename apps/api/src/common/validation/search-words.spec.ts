import { escapeLike, MAX_SEARCH_LENGTH, MAX_SEARCH_WORDS, searchWords } from './search-words';

describe('searchWords', () => {
  it('parte en palabras y descarta los espacios de más', () => {
    expect(searchWords('  Juan   Pérez ')).toEqual(['Juan', 'Pérez']);
    expect(searchWords('')).toEqual([]);
    expect(searchWords(undefined)).toEqual([]);
    expect(searchWords(null)).toEqual([]);
  });

  it('usa solo las primeras palabras', () => {
    const text = Array.from({ length: 20 }, (_, i) => `p${i}`).join(' ');
    const words = searchWords(text);
    expect(words).toHaveLength(MAX_SEARCH_WORDS);
    expect(words[0]).toBe('p0');
  });

  it('recorta el largo total del texto', () => {
    const words = searchWords('a'.repeat(MAX_SEARCH_LENGTH + 50));
    expect(words).toEqual(['a'.repeat(MAX_SEARCH_LENGTH)]);
  });
});

describe('escapeLike', () => {
  it('escapa los comodines y la barra', () => {
    expect(escapeLike('50%_off\\')).toBe('50\\%\\_off\\\\');
    expect(escapeLike('normal')).toBe('normal');
  });
});
