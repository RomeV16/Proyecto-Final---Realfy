/**
 * Datos personales en los registros: lo que identifica a una persona no se escribe entero.
 * En los registros va el id del registro; si hace falta distinguir un valor, se usa su versión enmascarada.
 */

const DIGITS = /\D/g;

/** `juan.perez@dominio.com` -> `j***@d***.com`. Lo que no parece un correo queda totalmente oculto. */
export function maskEmail(value: string | null | undefined): string {
  if (!value) return '';
  const at = value.lastIndexOf('@');
  if (at < 1 || at === value.length - 1) return '***';
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  const host = dot > 0 ? domain.slice(0, dot) : domain;
  const tld = dot > 0 ? domain.slice(dot) : '';
  return `${local[0]}***@${host[0] ?? ''}***${tld}`;
}

/** `20-12345678-5` -> `**-****5678-*`: quedan solo cuatro dígitos del número de documento. */
export function maskCuit(value: string | null | undefined): string {
  if (!value) return '';
  const digits = value.replace(DIGITS, '');
  if (digits.length !== 11) return '***';
  return `**-****${digits.slice(6, 10)}-*`;
}

/** DNI: solo los dos últimos dígitos. */
export function maskDni(value: string | null | undefined): string {
  if (!value) return '';
  const digits = value.replace(DIGITS, '');
  if (digits.length < 6) return '***';
  return `******${digits.slice(-2)}`;
}

/** CBU: solo los cuatro últimos dígitos. Los alias no se escriben nunca. */
export function maskCbu(value: string | null | undefined): string {
  if (!value) return '';
  const digits = value.replace(DIGITS, '');
  if (digits.length < 8) return '***';
  return `${'*'.repeat(18)}${digits.slice(-4)}`;
}

/** Teléfono: solo los dos últimos dígitos. */
export function maskPhone(value: string | null | undefined): string {
  if (!value) return '';
  const digits = value.replace(DIGITS, '');
  if (digits.length < 6) return '***';
  return `${'*'.repeat(digits.length - 2)}${digits.slice(-2)}`;
}

const EMAIL_IN_TEXT = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const CUIT_IN_TEXT = /\b\d{2}-?\d{8}-?\d\b/g;
const TOKEN_IN_TEXT = /\b(?:eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*|[A-Fa-f0-9]{32,}|[A-Za-z0-9_-]{40,})\b/g;
const CBU_IN_TEXT = /\b\d{22}\b/g;
const PHONE_IN_TEXT = /\+\d[\d\s().-]{7,}\d/g;

/** Limpia un texto libre (mensaje de error, respuesta SOAP) de tokens, correos, CBU, CUIT y teléfonos. */
export function redactText(text: string | null | undefined): string {
  if (!text) return '';
  return text
    .replace(TOKEN_IN_TEXT, '[token]')
    .replace(EMAIL_IN_TEXT, (m) => maskEmail(m))
    .replace(CBU_IN_TEXT, (m) => maskCbu(m))
    .replace(CUIT_IN_TEXT, (m) => maskCuit(m))
    .replace(PHONE_IN_TEXT, (m) => maskPhone(m));
}
