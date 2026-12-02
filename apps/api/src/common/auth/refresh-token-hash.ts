import { createHash } from 'crypto';

/**
 * Los tokens de renovación se guardan como su SHA-256 en hexadecimal (64 caracteres): una copia de la base no sirve para
 * abrir una sesión. El valor en claro solo existe en la cookie de quien lo recibió; cada búsqueda hashea el valor que llega.
 * Los tokens son aleatorios de 122 bits o más, así que no hace falta un hash lento ni una sal.
 */
export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
