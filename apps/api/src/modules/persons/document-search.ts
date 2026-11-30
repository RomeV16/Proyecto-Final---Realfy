import { canonicalCuit, cuitDigits } from '@realfy/shared';

/**
 * Búsqueda de un CUIT o un DNI por sus dígitos, sin importar cómo se escribió ni cómo está guardado.
 *
 * Un CUIT se guarda en su forma única `XX-XXXXXXXX-X` (la del alta, `canonicalCuit`), salvo los de antes de esa forma,
 * que quedaron solo con dígitos. Un DNI se guarda como vino: con los puntos de los miles (`28.999.888`) o sin ellos.
 * En lugar de quitar los separadores fila por fila (una función por fila, sin índice), lo escrito se compara contra esas
 * formas guardadas: un CUIT completo por igualdad con sus dos formas (usa el índice único `(tenantId, cuit)`) y un
 * fragmento con cada forma en que puede aparecer dentro de ellas.
 *
 * Solo la usa quien puede leer documentos: para el resto la búsqueda no mira el DNI ni el CUIT.
 */

const CUIT_LENGTH = 11;
/** Antes de qué dígitos lleva guion la forma única del CUIT (`XX-XXXXXXXX-X`). */
const CUIT_DASHES = [2, 10];
/** Largos de un DNI con los puntos de los miles. */
const DNI_LENGTHS = [7, 8];

/** El fragmento `digits` escrito como aparecería en un número de `length` dígitos que empieza en `offset`. */
function withSeparators(digits: string, offset: number, separatorBefore: number[], separator: string): string {
  let out = '';
  for (let i = 0; i < digits.length; i += 1) {
    if (i > 0 && separatorBefore.includes(offset + i)) out += separator;
    out += digits[i];
  }
  return out;
}

/** Cada forma en que el fragmento puede aparecer dentro de un número guardado con separadores, más la de solo dígitos. */
function fragments(digits: string, length: number, separatorBefore: number[], separator: string): string[] {
  const out = new Set<string>([digits]);
  for (let offset = 0; offset + digits.length <= length; offset += 1) {
    out.add(withSeparators(digits, offset, separatorBefore, separator));
  }
  return [...out];
}

/**
 * Las condiciones para buscar `word` en el CUIT y el DNI por sus dígitos, o ninguna si no es un número de documento
 * (lleva algo más que dígitos, espacios, puntos y guiones). Se suman a las del resto de los campos.
 */
export function documentSearchConditions(word: string): Record<string, unknown>[] {
  const digits = cuitDigits(word);
  if (!/^\d+$/.test(digits)) return [];
  const conditions: Record<string, unknown>[] = [];
  if (digits.length === CUIT_LENGTH) {
    conditions.push({ cuit: { in: [canonicalCuit(digits), digits] } });
  } else if (digits.length < CUIT_LENGTH) {
    for (const fragment of fragments(digits, CUIT_LENGTH, CUIT_DASHES, '-')) conditions.push({ cuit: { contains: fragment } });
  }
  const dni = new Set<string>();
  for (const length of DNI_LENGTHS.filter((l) => digits.length <= l)) {
    for (const fragment of fragments(digits, length, [length - 6, length - 3], '.')) dni.add(fragment);
  }
  for (const fragment of dni) conditions.push({ dni: { contains: fragment } });
  return conditions;
}
