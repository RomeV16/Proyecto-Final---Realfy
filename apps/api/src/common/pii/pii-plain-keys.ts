/**
 * Las columnas en claro de personas y cuentas que tienen una copia cifrada (`<columna>Enc`). Vive aparte, sin
 * dependencias, para que la guarda de escritura de Prisma las use sin importar el servicio de cifrado.
 */
export const IDENTITY_PLAIN_KEYS = ['cuit', 'dni'] as const;
export const BANK_PLAIN_KEYS = ['cbu', 'alias', 'holder'] as const;
