import { randomBytes } from 'node:crypto';

/** Alfabeto de la codificación base64 propia de bcrypt. */
const BCRYPT_ALPHABET = './ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/**
 * Hash con formato de bcrypt (costo 12, el mismo de las contraseñas) armado con bytes aleatorios al
 * arrancar: no corresponde a ningún texto. Cuando la cuenta no existe se compara contra él para que el
 * ingreso tarde lo mismo que con una cuenta real y el tiempo no revele qué correos tienen cuenta.
 */
export const TIMING_EQUALIZER_HASH =
  '$2b$12$' + Array.from(randomBytes(53), (byte) => BCRYPT_ALPHABET[byte % 64]).join('');
