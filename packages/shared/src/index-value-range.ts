import Decimal from 'decimal.js';
import { IndexType } from './enums';

/**
 * Rango razonable de un valor de índice cargado a mano.
 *
 * IPC, CVS y CER se guardan como VARIACIÓN MENSUAL en porcentaje (es lo que encadena el motor de ajustes); ICL y UVA,
 * como nivel diario, y la tasa activa del BNA como TNA. Cargar el NIVEL de un índice de precios (122, 127...) donde se
 * espera la variación multiplicaba el alquiler por decenas (un borrador de 533.000 llegó a 208 millones).
 *
 * El tope de 60 deja pasar todo dato real que vio el país desde que el INDEC publica la serie que usa el sistema
 * (base dic-2016 = 100): el máximo mensual es 25,5 % (diciembre de 2023) y las fuentes que trae el repo van de 1,5 a
 * 8,8 %. Y rechaza todo nivel de esa base, que nace en 100. El piso de -10 deja de sobra la deflación mensual real
 * (de décimas de punto). La hiperinflación de 1989-1990 (hasta 196 % en un mes) es anterior a toda serie del sistema:
 * un contrato de esa época no se ajusta por este índice.
 *
 * Solo rige para lo que se carga a mano; los valores de la fuente oficial automática no pasan por acá.
 */
export const INDEX_VARIATION_MIN = '-10';
export const INDEX_VARIATION_MAX = '60';

const MONTHLY_VARIATION_INDEXES: readonly IndexType[] = [IndexType.IPC, IndexType.CVS, IndexType.CER];

/** El índice se carga como variación mensual en porcentaje (y no como nivel ni como tasa anual). */
export function isMonthlyVariationIndex(type: IndexType | string): boolean {
  return (MONTHLY_VARIATION_INDEXES as readonly string[]).includes(type);
}

/**
 * `true` si el valor (texto decimal) cae fuera del rango razonable de ese índice. Compara con decimales exactos.
 * Un texto que no es un decimal no se juzga acá (lo rechaza el formato) y un índice sin rango no tiene fuera de rango.
 */
export function indexValueOutOfRange(type: IndexType | string, value: string): boolean {
  if (!isMonthlyVariationIndex(type)) return false;
  let parsed: Decimal;
  try {
    parsed = new Decimal(value.trim());
  } catch {
    return false;
  }
  if (!parsed.isFinite()) return false;
  return parsed.lt(INDEX_VARIATION_MIN) || parsed.gt(INDEX_VARIATION_MAX);
}
