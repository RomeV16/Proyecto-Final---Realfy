/** Acepta el CUIT con o sin guiones y lo devuelve como XX-XXXXXXXX-X; null si no tiene 11 dígitos. */
export function formatCuit(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  return digits.length === 11 ? `${digits.slice(0, 2)}-${digits.slice(2, 10)}-${digits.slice(10)}` : null;
}

/** CUIT/CUIL escrito de a poco: deja solo dígitos (hasta 11) y los agrupa como XX-XXXXXXXX-X mientras se escribe. */
export function formatCuitInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 11);
  if (digits.length <= 2) return digits;
  if (digits.length <= 10) return `${digits.slice(0, 2)}-${digits.slice(2)}`;
  return `${digits.slice(0, 2)}-${digits.slice(2, 10)}-${digits.slice(10)}`;
}
