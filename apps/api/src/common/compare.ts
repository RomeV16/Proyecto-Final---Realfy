/**
 * Comparador de textos por código de carácter: determinista y sin depender de la configuración regional (a diferencia
 * de `localeCompare`). Es el orden que se usa para tomar varios bloqueos y para ordenar códigos y ids.
 */
export const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Comparador por `id` con el mismo criterio. */
export const byId = (a: { id: string }, b: { id: string }): number => byCode(a.id, b.id);
