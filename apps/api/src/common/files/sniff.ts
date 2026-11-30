import { inflateSync } from 'node:zlib';
import { BadRequestException } from '@nestjs/common';
import { detectFileType, isHeic } from '../media/file-signature';

/**
 * Tipo de un archivo privado por su contenido (ADR-0024). Lista blanca cerrada: JPEG, PNG, WebP y PDF. Se ignoran el
 * nombre y el `Content-Type` que declara el cliente; el tipo que se guarda y con el que se sirve es este.
 *
 * Sin dependencias: `file-type` es solo ESM y choca con el empaquetado de Nest. Las firmas son las de
 * `media/file-signature.ts`, con dos diferencias: GIF, AVIF y TIFF quedan fuera, y la firma de PDF tiene que estar
 * en el primer byte (un HTML que la menciona más adelante no pasa por PDF).
 */
export const STORED_FILE_KINDS = ['jpeg', 'png', 'webp', 'pdf'] as const;
export type StoredFileKind = (typeof STORED_FILE_KINDS)[number];

export interface Sniffed {
  kind: StoredFileKind;
  mimeType: string;
  extension: string;
  isImage: boolean;
}

const INFO: Record<StoredFileKind, Omit<Sniffed, 'kind'>> = {
  jpeg: { mimeType: 'image/jpeg', extension: 'jpg', isImage: true },
  png: { mimeType: 'image/png', extension: 'png', isImage: true },
  webp: { mimeType: 'image/webp', extension: 'webp', isImage: true },
  pdf: { mimeType: 'application/pdf', extension: 'pdf', isImage: false },
};

export const sniffedInfo = (kind: StoredFileKind): Sniffed => ({ kind, ...INFO[kind] });

const PDF_MAGIC = Buffer.from('%PDF-', 'latin1');

/**
 * Nombres de PDF que ejecutan código, abren programas, traen archivos dentro o formularios con guion. Se buscan como
 * nombre completo (`/JS` y no `/JSONData`), después de deshacer los escapes `#xx` de los nombres.
 */
const ACTIVE_NAMES = ['JavaScript', 'JS', 'Launch', 'EmbeddedFile', 'EmbeddedFiles', 'RichMedia', 'XFA'];
const ACTIVE_PATTERN = new RegExp(`/(${ACTIVE_NAMES.join('|')})(?=[\\s/<>\\[\\]()%{}]|$)`);
const ENCRYPT_PATTERN = /\/Encrypt(?=[\s/<>[\]()%{}]|$)/;
const OBJECT_STREAM_PATTERN = /\/Type\s*\/ObjStm(?=[\s/<>[\]()%{}]|$)/;

/** Topes de lo que se descomprime para mirar los flujos de objetos: un PDF real queda muy por debajo. */
const MAX_OBJECT_STREAM_BYTES = 8 * 1024 * 1024;
const MAX_INFLATED_TOTAL_BYTES = 32 * 1024 * 1024;

const decodeNameEscapes = (text: string): string =>
  text.replace(/#([0-9A-Fa-f]{2})/g, (_m, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));

class UnverifiablePdf extends Error {}

/**
 * Contenido de los flujos de objetos (`/Type /ObjStm`): desde PDF 1.5 los diccionarios pueden ir comprimidos ahí y no
 * se ven en el texto del archivo. Solo se admite `FlateDecode`; un flujo de objetos que no se puede descomprimir
 * dentro de los topes hace que el PDF no se pueda verificar.
 */
function objectStreams(text: string, content: Buffer): string[] {
  const out: string[] = [];
  let budget = MAX_INFLATED_TOTAL_BYTES;
  const streamKeyword = /stream\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = streamKeyword.exec(text)) !== null) {
    const start = match.index + match[0].length;
    if (match.index >= 3 && text.slice(match.index - 3, match.index) === 'end') continue;
    const dictStart = text.lastIndexOf('obj', match.index);
    const dictionary = decodeNameEscapes(text.slice(Math.max(0, dictStart), match.index));
    const end = text.indexOf('endstream', start);
    if (end < 0) throw new UnverifiablePdf('flujo sin cierre');
    streamKeyword.lastIndex = end;
    if (!OBJECT_STREAM_PATTERN.test(dictionary)) continue;
    if (!/\/FlateDecode(?=[\s/<>[\]()%{}]|$)/.test(dictionary)) throw new UnverifiablePdf('filtro no admitido');
    try {
      const inflated = inflateSync(content.subarray(start, end), {
        maxOutputLength: Math.min(MAX_OBJECT_STREAM_BYTES, budget),
      });
      budget -= inflated.length;
      out.push(inflated.toString('latin1'));
    } catch {
      throw new UnverifiablePdf('flujo de objetos ilegible');
    }
  }
  return out;
}

/**
 * Primer nombre activo que aparece en el PDF (en el texto de sus objetos o dentro de un flujo de objetos), o `null`.
 * No interpreta el archivo: busca los nombres, que es lo que un lector necesita para ejecutar algo. Un falso positivo
 * (un texto literal que escribe `/JavaScript`) rechaza un PDF legítimo; se prefiere a dejar pasar uno activo.
 */
export function findPdfActiveContent(content: Buffer): string | null {
  const text = content.toString('latin1');
  const visible = decodeNameEscapes(text);
  const direct = ACTIVE_PATTERN.exec(visible);
  if (direct) return direct[1];
  for (const inner of objectStreams(text, content)) {
    const found = ACTIVE_PATTERN.exec(decodeNameEscapes(inner));
    if (found) return found[1];
  }
  return null;
}

function reject(error: string, message: string): never {
  throw new BadRequestException({ error, message });
}

/**
 * Exige que el contenido sea de un tipo de la lista (por defecto, los cuatro) y lo devuelve. 400 con:
 * `EMPTY_FILE`, `FILE_TYPE_NOT_ALLOWED`, `HEIC_NOT_SUPPORTED`, `PDF_ENCRYPTED`, `PDF_ACTIVE_CONTENT` o
 * `PDF_UNVERIFIABLE`. Los mensajes no repiten el nombre ni nada del contenido.
 */
export function sniffFile(content: Buffer | undefined | null, allowed: readonly StoredFileKind[] = STORED_FILE_KINDS): Sniffed {
  if (!content || content.length === 0) reject('EMPTY_FILE', 'Uploaded file is empty');
  const kind = detectKind(content);
  if (!kind || !allowed.includes(kind)) {
    if (isHeic(content)) reject('HEIC_NOT_SUPPORTED', 'HEIC photos are not supported: convert the photo to JPEG or PNG');
    reject('FILE_TYPE_NOT_ALLOWED', `The file content is not an allowed type (allowed: ${allowed.map((k) => INFO[k].extension).join(', ')})`);
  }
  if (kind === 'pdf') assertInertPdf(content);
  return sniffedInfo(kind);
}

function detectKind(content: Buffer): StoredFileKind | null {
  if (content.length >= PDF_MAGIC.length && content.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) return 'pdf';
  const detected = detectFileType(content);
  return detected === 'jpeg' || detected === 'png' || detected === 'webp' ? detected : null;
}

function assertInertPdf(content: Buffer): void {
  if (ENCRYPT_PATTERN.test(decodeNameEscapes(content.toString('latin1')))) {
    reject('PDF_ENCRYPTED', 'Encrypted PDF files are not accepted');
  }
  let active: string | null;
  try {
    active = findPdfActiveContent(content);
  } catch (err) {
    if (err instanceof UnverifiablePdf) reject('PDF_UNVERIFIABLE', 'The PDF could not be verified');
    throw err;
  }
  if (active) reject('PDF_ACTIVE_CONTENT', 'PDF files with scripts, launch actions, embedded files or forms are not accepted');
}
