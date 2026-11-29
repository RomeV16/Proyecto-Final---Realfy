/** Largo máximo del texto de búsqueda que se considera. */
export const MAX_SEARCH_LENGTH = 100;
/** Cantidad máxima de palabras: cada una suma cláusulas sin índice a la consulta. */
export const MAX_SEARCH_WORDS = 8;

/** Las palabras de un texto de búsqueda libre, acotadas en largo y en cantidad. */
export function searchWords(text: string | undefined | null): string[] {
  return (text ?? '')
    .slice(0, MAX_SEARCH_LENGTH)
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, MAX_SEARCH_WORDS);
}

/** Escapa `\`, `%` y `_` para que un texto de búsqueda en un `contains` (ILIKE) valga como texto y no como comodín. */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}
