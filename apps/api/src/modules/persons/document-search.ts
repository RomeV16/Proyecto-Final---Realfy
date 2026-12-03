import { type IndexDb, cuitIndex, dniIndexes } from '../../common/pii/identity-index';
import { cuilDniKey, cuitKey, dniKey } from '../../common/pii/identity-keys';

/**
 * Búsqueda de un CUIT o un DNI por igualdad exacta, sin importar cómo se escribió (ADR-0027). El documento está cifrado:
 * se busca por su índice ciego, así que solo encuentra un número completo (un DNI de 7 u 8 dígitos, un CUIT o CUIL de 11,
 * o un documento con letras completo). Un fragmento («5678») ya no encuentra por documento: sigue encontrando por nombre,
 * correo o teléfono. Buscar por parte de un dato cifrado exigiría guardar fragmentos que lo vuelven a abrir.
 *
 * Se calcula sobre cada palabra del texto y sobre el texto entero sin separadores («12 345 678» es un solo DNI).
 * Solo la usa quien puede leer documentos: para el resto la búsqueda no mira el DNI ni el CUIT.
 */

/** Solo letras, dígitos y los separadores de un documento (espacios, puntos, guiones): un correo o un texto con símbolos no lo es. */
const hasSomethingToCompare = (text: string): boolean => /^[\p{L}\d .-]+$/u.test(text) && /[\p{L}\d]/u.test(text);

/** Las claves normalizadas que puede tener lo escrito: CUIT, DNI propio y el DNI que lleva un CUIL físico. */
export function documentSearchKeys(text: string): { cuit: string[]; dni: string[] } {
  const cuit = new Set<string>();
  const dni = new Set<string>();
  if (!hasSomethingToCompare(text)) return { cuit: [], dni: [] };
  const asCuit = cuitKey(text);
  if (asCuit) {
    cuit.add(asCuit);
    const fromCuil = cuilDniKey(asCuit, 'Fisica');
    if (fromCuil) dni.add(fromCuil);
  } else {
    const own = dniKey(text);
    if (own) dni.add(own);
  }
  return { cuit: [...cuit], dni: [...dni] };
}

/**
 * Las condiciones para buscar el texto en el CUIT y el DNI por su índice ciego, o ninguna si no es un documento completo.
 * `candidates` son las palabras y el texto entero; se suman a las del resto de los campos.
 */
export async function documentSearchConditions(db: IndexDb, tenantId: string, ...candidates: string[]): Promise<Record<string, unknown>[]> {
  const cuit = new Set<string>();
  const dni = new Set<string>();
  for (const text of new Set(candidates.map((c) => c.trim()).filter(Boolean))) {
    const keys = documentSearchKeys(text);
    for (const key of keys.cuit) {
      const index = await cuitIndex(db, tenantId, key);
      if (index) cuit.add(index);
    }
    for (const index of await dniIndexes(db, tenantId, keys.dni)) dni.add(index);
  }
  const conditions: Record<string, unknown>[] = [];
  if (cuit.size) conditions.push({ cuitBidx: { in: [...cuit] } });
  if (dni.size) conditions.push({ dniBidx: { in: [...dni] } }, { cuilDniBidx: { in: [...dni] } });
  return conditions;
}
