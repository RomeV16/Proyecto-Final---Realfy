/**
 * El CUIT/CUIL sin los separadores habituales (espacios, puntos y guiones). Cualquier otro carácter que
 * no sea un dígito queda, y hace inválido el CUIT: la validación y la forma única usan este mismo criterio.
 */
export function cuitDigits(cuit: string): string {
  return cuit.replace(/[\s.\-]/g, '');
}

const WEIGHTS = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];

/**
 * `true` si el texto es un CUIT, CUIL o CDI de once dígitos (con o sin espacios, puntos o guiones) con el dígito
 * verificador correcto. Es la única validación del dígito verificador: la usan las personas, la inmobiliaria, los
 * proveedores, los emisores y los receptores de la facturación, los importadores y la web.
 *
 * Se pesan los diez primeros dígitos con 5, 4, 3, 2, 7, 6, 5, 4, 3 y 2 y se toma el resto de dividir la suma por 11:
 * con resto 0 el verificador es 0; con resto 1 el número no es válido; con cualquier otro resto el verificador es 11
 * menos el resto. Con resto 1 ARCA no emite el número: cambia el prefijo (20 o 27 a 23, 30 a 33), y con el prefijo
 * nuevo el resto ya no es 1. Es la más estricta de las dos reglas que convivían (la otra tomaba 9 como verificador
 * con resto 1): rechaza un número dudoso en lugar de aceptarlo.
 */
export function isValidCuit(raw: string): boolean {
  const digits = cuitDigits(raw ?? '');
  if (!/^\d{11}$/.test(digits)) return false;
  const remainder = WEIGHTS.reduce((acc, w, i) => acc + w * Number(digits[i]), 0) % 11;
  if (remainder === 1) return false;
  const check = remainder === 0 ? 0 : 11 - remainder;
  return check === Number(digits[10]);
}
