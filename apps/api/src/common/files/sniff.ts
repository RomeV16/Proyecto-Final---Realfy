import { BadRequestException } from '@nestjs/common';
import { detectFileType, isHeic } from '../media/file-signature';
import { MAX_DECODED_PDF_BYTES } from './pdf-decode-budget';
import type { PdfStructureCause, PdfStructureRules } from './pdf-structure';

/**
 * Tipo de un archivo privado por su contenido (ADR-0024). Lista blanca cerrada: JPEG, PNG, WebP, PDF y, solo para lo que
 * genera el sistema (el Libro IVA), una planilla XLSX sin macros ni objetos incrustados. Se ignoran el
 * nombre y el `Content-Type` que declara el cliente; el tipo que se guarda y con el que se sirve es este.
 *
 * Sin dependencias: `file-type` es solo ESM y choca con el empaquetado de Nest. Las firmas son las de
 * `media/file-signature.ts`, con dos diferencias: GIF, AVIF y TIFF quedan fuera, y la firma de PDF tiene que estar
 * en el primer byte (un HTML que la menciona más adelante no pasa por PDF).
 *
 * Para un PDF, acá hay solo una **primera barrera barata**: busca en los bytes, sin copiarlos ni pasarlos a texto, los
 * nombres activos escritos en claro, y corta lo obvio sin ocupar un hilo. No decodifica escapes ni descomprime nada:
 * quien decide es la revisión de la estructura (`pdf-structure.ts`) en un hilo aparte (`pdf-inspector.ts`).
 */
export const STORED_FILE_KINDS = ['jpeg', 'png', 'webp', 'pdf', 'xlsx'] as const;
export type StoredFileKind = (typeof STORED_FILE_KINDS)[number];

export interface Sniffed {
  kind: StoredFileKind;
  mimeType: string;
  extension: string;
  isImage: boolean;
}

/**
 * Qué se rechaza de un PDF; lo decide cada propósito (`file-purposes.ts`): cifrado (también solo con contraseña de
 * propietario); contenido activo (toda acción que no sea ir a una página del mismo documento, adjuntos, XFA); y si
 * se admite un enlace a una dirección http(s).
 */
export type PdfRules = PdfStructureRules;

export const STRICT_PDF_RULES: PdfRules = { rejectEncrypted: true, rejectActive: true, allowWebLinks: true, maxDecodedBytes: MAX_DECODED_PDF_BYTES };

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const INFO: Record<StoredFileKind, Omit<Sniffed, 'kind'>> = {
  jpeg: { mimeType: 'image/jpeg', extension: 'jpg', isImage: true },
  png: { mimeType: 'image/png', extension: 'png', isImage: true },
  webp: { mimeType: 'image/webp', extension: 'webp', isImage: true },
  pdf: { mimeType: 'application/pdf', extension: 'pdf', isImage: false },
  xlsx: { mimeType: XLSX_MIME, extension: 'xlsx', isImage: false },
};

export const sniffedInfo = (kind: StoredFileKind): Sniffed => ({ kind, ...INFO[kind] });

const PDF_MAGIC = Buffer.from('%PDF-', 'latin1');
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
/** Una planilla XLSX trae estas dos partes; los nombres de las partes van sin comprimir en el ZIP. */
const XLSX_PARTS = [Buffer.from('[Content_Types].xml', 'latin1'), Buffer.from('xl/workbook.xml', 'latin1')];
/** Macros y objetos incrustados: una planilla que los trae no es una planilla de datos. */
const XLSX_ACTIVE_PARTS = [Buffer.from('vbaProject.bin', 'latin1'), Buffer.from('xl/embeddings/', 'latin1'), Buffer.from('xl/activeX/', 'latin1')];

/** Si el contenido es un ZIP con las partes de una planilla y ninguna de las que ejecutan o incrustan algo. */
function isPlainXlsx(content: Buffer): boolean {
  return (
    content.length >= ZIP_MAGIC.length &&
    content.subarray(0, ZIP_MAGIC.length).equals(ZIP_MAGIC) &&
    XLSX_PARTS.every((part) => content.includes(part)) &&
    !XLSX_ACTIVE_PARTS.some((part) => content.includes(part))
  );
}

/** Por qué un PDF tiene contenido activo; va en el cuerpo del rechazo (`cause`). */
export type PdfActiveCause = 'actions' | 'attachments' | 'xfa';

/** Nombres de PDF que ejecutan código, abren programas u otros archivos, envían datos, traen archivos o formularios XFA. */
const ACTIVE_NAMES: ReadonlyArray<[Buffer, PdfActiveCause]> = (
  [
    ['JavaScript', 'actions'],
    ['JS', 'actions'],
    ['Launch', 'actions'],
    ['SubmitForm', 'actions'],
    ['ImportData', 'actions'],
    ['GoToR', 'actions'],
    ['GoToE', 'actions'],
    ['RichMedia', 'actions'],
    ['EmbeddedFile', 'attachments'],
    ['EmbeddedFiles', 'attachments'],
    ['XFA', 'xfa'],
  ] as const
).map(([name, cause]) => [Buffer.from(`/${name}`, 'latin1'), cause]);
const ENCRYPT_NAME = Buffer.from('/Encrypt', 'latin1');

/** Fin de un nombre de PDF: espacio, delimitador o fin del archivo. */
const ENDS_NAME = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20, 0x2f, 0x3c, 0x3e, 0x5b, 0x5d, 0x28, 0x29, 0x25, 0x7b, 0x7d]);

/** Si el nombre aparece completo (no como prefijo de otro, como `/JSONData`). Cada búsqueda es lineal y no copia. */
function hasName(content: Buffer, name: Buffer): boolean {
  for (let at = content.indexOf(name); at >= 0; at = content.indexOf(name, at + name.length)) {
    const next = at + name.length;
    if (next >= content.length || ENDS_NAME.has(content[next])) return true;
  }
  return false;
}

/**
 * Causa del primer nombre activo escrito en claro, o `null`. Un falso positivo (un texto literal que escribe
 * `/JavaScript`) rechaza un PDF legítimo y se prefiere a dejar pasar uno activo.
 */
export function findPdfActiveContent(content: Buffer): PdfActiveCause | null {
  for (const [name, cause] of ACTIVE_NAMES) if (hasName(content, name)) return cause;
  return null;
}

const ACTIVE_MESSAGES: Record<PdfActiveCause, string> = {
  actions:
    'El PDF contiene acciones (JavaScript, abrir programas, enviar formularios o abrir otros archivos) y no se acepta. Imprimilo o exportalo de nuevo como PDF y volvé a subirlo.',
  attachments: 'El PDF trae archivos adjuntos y no se acepta. Exportalo de nuevo como PDF sin adjuntos y volvé a subirlo.',
  xfa: 'El PDF es un formulario XFA y no se acepta. Imprimilo como PDF y volvé a subirlo.',
};

export const pdfActiveContentError = (cause: PdfActiveCause): BadRequestException =>
  new BadRequestException({ error: 'PDF_ACTIVE_CONTENT', cause, message: ACTIVE_MESSAGES[cause] });

export const pdfUnverifiableError = (): BadRequestException =>
  new BadRequestException({
    error: 'PDF_UNVERIFIABLE',
    cause: 'unverifiable',
    message: 'No se pudo verificar el PDF: puede estar dañado o tener un formato que no se admite. Exportalo de nuevo como PDF y volvé a subirlo.',
  });

export const pdfTooLargeUncompressedError = (): BadRequestException =>
  new BadRequestException({
    error: 'FILE_TOO_LARGE_UNCOMPRESSED',
    message: 'El PDF ocupa demasiado al descomprimirse y no se acepta. Exportalo de nuevo como PDF más liviano y volvé a subirlo.',
  });

export const pdfEncryptedError = (): BadRequestException =>
  new BadRequestException({
    error: 'PDF_ENCRYPTED',
    cause: 'encrypted',
    message: 'El PDF está protegido con contraseña o cifrado. Quitale la protección (o imprimilo como PDF) y volvé a subirlo.',
  });

/** El rechazo de cada causa, venga de la primera barrera o de la revisión del hilo. */
export function pdfRejection(cause: PdfStructureCause): BadRequestException {
  if (cause === 'encrypted') return pdfEncryptedError();
  if (cause === 'unverifiable') return pdfUnverifiableError();
  return pdfActiveContentError(cause);
}

function reject(error: string, message: string): never {
  throw new BadRequestException({ error, message });
}

/**
 * Exige que el contenido sea de un tipo de la lista (por defecto, los cuatro) y lo devuelve. 400 con:
 * `EMPTY_FILE`, `FILE_TYPE_NOT_ALLOWED`, `HEIC_NOT_SUPPORTED`, `PDF_ENCRYPTED` o `PDF_ACTIVE_CONTENT` (estos dos llevan
 * `cause`). Los mensajes no repiten el nombre ni nada del contenido. Un PDF que pasa todavía tiene que pasar la
 * revisión de la estructura.
 */
export function sniffFile(
  content: Buffer | undefined | null,
  allowed: readonly StoredFileKind[] = STORED_FILE_KINDS,
  pdfRules: PdfRules = STRICT_PDF_RULES,
): Sniffed {
  if (!content || content.length === 0) reject('EMPTY_FILE', 'Uploaded file is empty');
  const kind = detectKind(content);
  if (!kind || !allowed.includes(kind)) {
    if (isHeic(content)) reject('HEIC_NOT_SUPPORTED', 'HEIC photos are not supported: convert the photo to JPEG or PNG');
    reject('FILE_TYPE_NOT_ALLOWED', `The file content is not an allowed type (allowed: ${allowed.map((k) => INFO[k].extension).join(', ')})`);
  }
  if (kind === 'pdf') {
    if (pdfRules.rejectEncrypted && hasName(content, ENCRYPT_NAME)) throw pdfEncryptedError();
    const cause = pdfRules.rejectActive ? findPdfActiveContent(content) : null;
    if (cause) throw pdfActiveContentError(cause);
  }
  return sniffedInfo(kind);
}

function detectKind(content: Buffer): StoredFileKind | null {
  if (content.length >= PDF_MAGIC.length && content.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) return 'pdf';
  if (isPlainXlsx(content)) return 'xlsx';
  const detected = detectFileType(content);
  return detected === 'jpeg' || detected === 'png' || detected === 'webp' ? detected : null;
}
