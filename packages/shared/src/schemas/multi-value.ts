import { z } from 'zod';

/**
 * Valor de filtro que admite varias opciones: llega como parámetro repetido
 * (`?role=A&role=B`), separado por comas (`?role=A,B`) o como valor único
 * (`?role=A`), y queda siempre como lista de valores sin repetir.
 */
export function multiValue<T extends z.ZodTypeAny>(item: T) {
  return z.preprocess((raw) => {
    if (raw === undefined || raw === null) return undefined;
    const parts = (Array.isArray(raw) ? raw : [raw])
      .flatMap((v) => (typeof v === 'string' ? v.split(',') : [v]))
      .map((v) => (typeof v === 'string' ? v.trim() : v))
      .filter((v) => v !== '');
    return parts.length === 0 ? undefined : [...new Set(parts)];
  }, z.array(item).optional());
}

/** Filtro múltiple sobre los valores de una enumeración. */
export function multiEnum<E extends Record<string, string>>(values: E) {
  return multiValue(z.nativeEnum(values));
}
