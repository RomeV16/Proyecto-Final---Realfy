import { BadRequestException } from '@nestjs/common';

/** Tipos de contenido que el sistema reconoce por los primeros bytes del archivo. */
export type DetectedFileType = 'jpeg' | 'png' | 'webp' | 'gif' | 'avif' | 'tiff' | 'pdf';

/**
 * Imágenes de entrada de las fotos (propiedades y reclamos). La salida siempre es un JPEG
 * recodificado, así que el formato de entrada no llega al almacenamiento.
 */
export const IMAGE_FILE_TYPES: readonly DetectedFileType[] = ['jpeg', 'png', 'webp', 'gif', 'avif', 'tiff'];
/** Imágenes de los documentos de persona: escaneos incluidos (TIFF), sin GIF ni AVIF. */
export const DOCUMENT_IMAGE_FILE_TYPES: readonly DetectedFileType[] = ['jpeg', 'png', 'webp', 'tiff'];
/** Documentos de persona: esas imágenes o PDF. */
export const DOCUMENT_FILE_TYPES: readonly DetectedFileType[] = [...DOCUMENT_IMAGE_FILE_TYPES, 'pdf'];
/** Solo PDF (boletas). */
export const PDF_FILE_TYPES: readonly DetectedFileType[] = ['pdf'];

const EXTENSIONS: Record<DetectedFileType, string> = {
  jpeg: 'jpg',
  png: 'png',
  webp: 'webp',
  gif: 'gif',
  avif: 'avif',
  tiff: 'tiff',
  pdf: 'pdf',
};

const MIME_TYPES: Record<DetectedFileType, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  tiff: 'image/tiff',
  pdf: 'application/pdf',
};

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Como los lectores de PDF: la firma puede no estar en el primer byte. */
const PDF_SCAN_BYTES = 1024;
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);

const ascii = (content: Buffer, from: number, to: number): string => content.subarray(from, to).toString('latin1');

/** Marca `ftyp` de un contenedor ISO (AVIF, HEIC): la marca principal y las compatibles. */
function isoBrands(content: Buffer): string[] {
  if (content.length < 12 || ascii(content, 4, 8) !== 'ftyp') return [];
  const size = Math.min(content.readUInt32BE(0), 64, content.length);
  const brands = [ascii(content, 8, 12)];
  for (let at = 16; at + 4 <= size; at += 4) brands.push(ascii(content, at, at + 4));
  return brands;
}

/**
 * Detecta el tipo real del contenido por su firma. Ignora el nombre y el
 * `Content-Type` que declara el cliente. Devuelve `null` si no es un tipo conocido.
 */
export function detectFileType(content: Buffer | undefined | null): DetectedFileType | null {
  if (!content || content.length < 5) return null;
  if (content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff) return 'jpeg';
  if (content.length >= 8 && content.subarray(0, 8).equals(PNG_SIGNATURE)) return 'png';
  if (content.length >= 12 && ascii(content, 0, 4) === 'RIFF' && ascii(content, 8, 12) === 'WEBP') return 'webp';
  if (content.length >= 6 && ['GIF87a', 'GIF89a'].includes(ascii(content, 0, 6))) return 'gif';
  const head = ascii(content, 0, 4);
  if (head === 'II*\u0000' || head === 'MM\u0000*') return 'tiff';
  const brands = isoBrands(content);
  if (brands[0] === 'avif' || brands[0] === 'avis') return 'avif';
  if (content.subarray(0, PDF_SCAN_BYTES).includes('%PDF-', 0, 'latin1')) return 'pdf';
  return null;
}

/** HEIC/HEIF (fotos de iPhone sin convertir): se reconoce solo para dar un mensaje claro. */
export function isHeic(content: Buffer | undefined | null): boolean {
  if (!content) return false;
  const brands = isoBrands(content);
  return brands.length > 0 && brands[0] !== 'avif' && brands[0] !== 'avis' && brands.some((b) => HEIC_BRANDS.has(b));
}

export const extensionFor = (type: DetectedFileType): string => EXTENSIONS[type];
export const mimeTypeFor = (type: DetectedFileType): string => MIME_TYPES[type];

/**
 * Exige que el contenido sea de un tipo de la lista y lo devuelve; si no, 400
 * `FILE_TYPE_NOT_ALLOWED` (o `HEIC_NOT_SUPPORTED` para HEIC). El tipo declarado por el
 * cliente no cuenta.
 */
export function assertAllowedContent(
  content: Buffer | undefined | null,
  allowed: readonly DetectedFileType[],
): DetectedFileType {
  const type = detectFileType(content);
  if (!type || !allowed.includes(type)) {
    if (isHeic(content)) {
      throw new BadRequestException({
        error: 'HEIC_NOT_SUPPORTED',
        message: 'HEIC photos are not supported: convert the photo to JPEG or PNG',
      });
    }
    throw new BadRequestException({
      error: 'FILE_TYPE_NOT_ALLOWED',
      message: `The file content is not an allowed type (allowed: ${allowed.map((t) => EXTENSIONS[t]).join(', ')})`,
    });
  }
  return type;
}

/**
 * Caracteres que no se muestran o que cambian cómo se lee un nombre: controles C0 y C1,
 * marcas y aislamientos de dirección, y los de ancho cero.
 */
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;

/**
 * Nombre original saneado solo para mostrar: sin ruta, sin caracteres de control ni de
 * dirección ni de ancho cero, con largo acotado. Nunca forma parte de una clave de objeto.
 */
export function sanitizeDisplayFileName(name: unknown): string {
  const raw = typeof name === 'string' ? name : '';
  const base = raw.split(/[\\/]/).pop() ?? '';
  const clean = base
    .replace(INVISIBLE, '')
    .replace(/[<>:"|?*]/g, '')
    .replace(/\.{2,}/g, '.')
    .trim();
  // Se corta por puntos de código, no por unidades UTF-16: un emoji en el borde no queda partido.
  const cut = Array.from(clean).slice(0, 120).join('');
  return cut.replace(/^\.+/, '') || 'archivo';
}
