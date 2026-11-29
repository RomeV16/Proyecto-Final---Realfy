import { readCoordinate, readUserNumber, type NumberLocale, type NumberReadOptions, type NumberReadResult } from '@realfy/shared';

/**
 * Cuerpos de los formularios de alta y edición.
 *
 * Al crear, un campo vacío simplemente no se manda. Al editar, vaciarlo tiene que
 * borrar el valor guardado: se manda `null` (o `[]` en una lista). Con un `undefined`
 * el valor viejo quedaría y el usuario no podría vaciar nada.
 */
export type FormMode = 'create' | 'edit';

/** Lo que representa "vacío" en el cuerpo según el modo. */
function empty(mode: FormMode): null | undefined {
  return mode === 'edit' ? null : undefined;
}

/** Texto: vacío (o solo espacios) es "sin valor". */
export function optionalText(value: string | null | undefined, mode: FormMode): string | null | undefined {
  const text = value?.trim();
  return text ? text : empty(mode);
}

/** Un número ilegible no se manda nunca: el formulario lo marca antes; si igual llega, falla en voz alta. */
function numberOrThrow(result: NumberReadResult, text: string, mode: FormMode): number | null | undefined {
  if (result.ok === 'empty') return empty(mode);
  if (result.ok === false) throw new Error(`Número inválido: «${text}» (${result.reason})`);
  return Number(result.value);
}

/**
 * Número escrito en un campo de texto, leído con el lector único del producto según el idioma de la interfaz
 * («1.500» es mil quinientos en español; «65.5» se rechaza). Solo un campo realmente vacío es "sin valor".
 */
export function optionalNumber(
  value: string | null | undefined,
  mode: FormMode,
  locale: NumberLocale,
  options: NumberReadOptions = {},
): number | null | undefined {
  return numberOrThrow(readUserNumber(value, locale, options), value ?? '', mode);
}

/** Latitud o longitud: el punto es siempre el decimal. */
export function optionalCoordinate(value: string | null | undefined, mode: FormMode, limit: 90 | 180): number | null | undefined {
  return numberOrThrow(readCoordinate(value, limit), value ?? '', mode);
}

/** Lista: sin elementos es "sin valor" al crear y `[]` al editar. */
export function optionalList<T>(value: readonly T[] | null | undefined, mode: FormMode): T[] | undefined {
  if (value && value.length > 0) return [...value];
  return mode === 'edit' ? [] : undefined;
}

/** Saca las claves `undefined` (las `null` se conservan: son un borrado explícito). */
export function withoutUndefined<T extends Record<string, unknown>>(body: T): Partial<T> {
  return Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) as Partial<T>;
}
