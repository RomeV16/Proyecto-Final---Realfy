/** Error de programación: una clave de objeto que no respeta la forma esperada. */
export class InvalidObjectKeyError extends Error {
  constructor(key: string, reason: string) {
    super(`Invalid object key (${reason}): ${JSON.stringify(key).slice(0, 200)}`);
    this.name = 'InvalidObjectKeyError';
  }
}

/** Segmentos de carpeta: letras, dígitos, guion y guion bajo. El último lleva una extensión corta. */
const FOLDER_SEGMENT = /^[A-Za-z0-9_-]+$/;
const FILE_SEGMENT = /^[A-Za-z0-9_-]+\.[a-z0-9]{2,5}$/;

/** La política anónima del bucket deja leer las claves que coinciden con el patrón de fotos de propiedades. */
const PUBLIC_SEGMENT = 'properties';

/**
 * Valida la forma de una clave antes de subir: solo `[A-Za-z0-9_-]` por segmento,
 * sin segmentos vacíos ni `..`, última parte con extensión. Una clave que no sea una
 * foto de propiedad no puede contener el segmento `properties`, que cae dentro de la
 * lectura anónima del bucket; una foto de propiedad debe tener exactamente la forma
 * `<inmobiliaria>/properties/<propiedad>/<foto>/<archivo>`.
 */
export function assertSafeObjectKey(key: string, opts: { propertyPhoto?: boolean } = {}): void {
  if (typeof key !== 'string' || key.length === 0 || key.length > 500) {
    throw new InvalidObjectKeyError(String(key), 'length');
  }
  const segments = key.split('/');
  if (segments.length < 2) throw new InvalidObjectKeyError(key, 'no folder');
  const last = segments.length - 1;
  segments.forEach((segment, i) => {
    if (segment === '') throw new InvalidObjectKeyError(key, 'empty segment');
    if (segment === '.' || segment === '..') throw new InvalidObjectKeyError(key, 'dot segment');
    const ok = i === last ? FILE_SEGMENT.test(segment) : FOLDER_SEGMENT.test(segment);
    if (!ok) throw new InvalidObjectKeyError(key, 'unexpected characters');
  });
  const folders = segments.slice(0, last);
  if (opts.propertyPhoto) {
    if (folders.length !== 4 || folders[1] !== PUBLIC_SEGMENT) {
      throw new InvalidObjectKeyError(key, 'not a property photo key');
    }
  } else if (folders.includes(PUBLIC_SEGMENT)) {
    throw new InvalidObjectKeyError(key, 'reserved public segment');
  }
}
