/** Solo los dígitos de un CUIT, CUIL o CDI ("20-30000000-1" -> "20300000001"). */
export function cuitDigits(raw: string): string {
  return raw.replace(/\D/g, '');
}

/**
 * `true` si el texto es un CUIT, CUIL o CDI de once dígitos (con o sin guiones) cuyo dígito verificador es el que
 * calcula el algoritmo de ARCA: se pesan los diez primeros dígitos con 5, 4, 3, 2, 7, 6, 5, 4, 3 y 2; con resto 0 el
 * verificador es 0, con resto 1 es 9 y en el resto de los casos es 11 menos el resto.
 */
export function isValidCuit(raw: string): boolean {
  if (!/^\d{2}-?\d{8}-?\d$/.test(raw)) return false;
  const digits = cuitDigits(raw);
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = weights.reduce((acc, w, i) => acc + w * Number(digits[i]), 0);
  const remainder = sum % 11;
  const check = remainder === 0 ? 0 : remainder === 1 ? 9 : 11 - remainder;
  return check === Number(digits[10]);
}
