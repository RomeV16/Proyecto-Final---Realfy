import { BadRequestException } from '@nestjs/common';

/** Tipos de contenido que el sistema reconoce por los primeros bytes del archivo. */
export type DetectedFileType = 'jpeg' | 'png' | 'webp' | 'pdf';

/** Lista blanca de imágenes (fotos de propiedades, de reclamos y documentos escaneados). */
export const IMAGE_FILE_TYPES: readonly DetectedFileType[] = ['jpeg', 'png', 'webp'];
/** Documentos de persona: imágenes o PDF. */
export const DOCUMENT_FILE_TYPES: readonly DetectedFileType[] = ['jpeg', 'png', 'webp', 'pdf'];
/** Solo PDF (boletas). */
export const PDF_FILE_TYPES: readonly DetectedFileType[] = ['pdf'];

const EXTENSIONS: Record<DetectedFileType, string> = {
  jpeg: 'jpg',
  png: 'png',
  webp: 'webp',
  pdf: 'pdf',
};

const MIME_TYPES: Record<DetectedFileType, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
};

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Detecta el tipo real del contenido por su firma. Ignora el nombre y el
 * `Content-Type` que declara el cliente. Devuelve `null` si no es un tipo conocido.
 */
export function detectFileType(content: Buffer | undefined | null): DetectedFileType | null {
  if (!content || content.length < 5) return null;
  if (content.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff) return 'jpeg';
  if (content.length >= 8 && content.subarray(0, 8).equals(PNG_SIGNATURE)) return 'png';
  if (
    content.length >= 12 &&
    content.subarray(0, 4).toString('latin1') === 'RIFF' &&
    content.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

export const extensionFor = (type: DetectedFileType): string => EXTENSIONS[type];
export const mimeTypeFor = (type: DetectedFileType): string => MIME_TYPES[type];

/**
 * Exige que el contenido sea de un tipo de la lista y lo devuelve; si no, 400
 * `FILE_TYPE_NOT_ALLOWED`. El tipo declarado por el cliente no cuenta.
 */
export function assertAllowedContent(
  content: Buffer | undefined | null,
  allowed: readonly DetectedFileType[],
): DetectedFileType {
  const type = detectFileType(content);
  if (!type || !allowed.includes(type)) {
    throw new BadRequestException({
      error: 'FILE_TYPE_NOT_ALLOWED',
      message: `The file content is not an allowed type (allowed: ${allowed.map((t) => EXTENSIONS[t]).join(', ')})`,
    });
  }
  return type;
}

/**
 * Nombre original saneado solo para mostrar: sin ruta, sin caracteres de control
 * ni separadores, con largo acotado. Nunca forma parte de una clave de objeto.
 */
export function sanitizeDisplayFileName(name: unknown): string {
  const raw = typeof name === 'string' ? name : '';
  const base = raw.split(/[\\/]/).pop() ?? '';
  const clean = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
    .replace(/\.{2,}/g, '.')
    .trim()
    .slice(0, 120);
  return clean.replace(/^\.+/, '') || 'archivo';
}
