/**
 * Hash de bcrypt (costo 12) de un texto que no es la contraseña de nadie. Cuando la cuenta no existe se
 * compara contra él para que el ingreso tarde lo mismo que con una cuenta real y el tiempo no revele
 * qué correos tienen cuenta.
 */
export const TIMING_EQUALIZER_HASH = '$2b$12$9pFLnWG5CEcRXI9H4kMXY.UkGDuWnsHDpqr6iCe/sUshVaQlfSqKm';
