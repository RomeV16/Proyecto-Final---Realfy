/** Acepta el CUIT con o sin guiones y lo devuelve como XX-XXXXXXXX-X; null si no tiene 11 dígitos. */
export function formatCuit(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  return digits.length === 11 ? `${digits.slice(0, 2)}-${digits.slice(2, 10)}-${digits.slice(10)}` : null;
}
