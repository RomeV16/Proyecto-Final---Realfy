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
 *
 * Para un PDF esta es la **primera capa**: un escaneo de bytes, de una sola pasada y con topes, que no interpreta el
 * documento. La segunda capa es la revisión estructural con pdf.js (`pdf-inspector.ts`), que corre fuera del hilo
 * principal. Ninguna de las dos garantiza lo que hará un lector propietario (ADR-0024).
 */
export const STORED_FILE_KINDS = ['jpeg', 'png', 'webp', 'pdf'] as const;
export type StoredFileKind = (typeof STORED_FILE_KINDS)[number];

export interface Sniffed {
  kind: StoredFileKind;
  mimeType: string;
  extension: string;
  isImage: boolean;
}

/** Qué se rechaza de un PDF; lo decide cada propósito (`file-purposes.ts`). */
export interface PdfRules {
  /** PDF cifrado o protegido con contraseña (también solo la de propietario). */
  rejectEncrypted: boolean;
  /** Acciones (JavaScript, abrir programas, enviar formularios, ir a otro archivo), adjuntos y formularios XFA. */
  rejectActive: boolean;
}

export const STRICT_PDF_RULES: PdfRules = { rejectEncrypted: true, rejectActive: true };

const INFO: Record<StoredFileKind, Omit<Sniffed, 'kind'>> = {
  jpeg: { mimeType: 'image/jpeg', extension: 'jpg', isImage: true },
  png: { mimeType: 'image/png', extension: 'png', isImage: true },
  webp: { mimeType: 'image/webp', extension: 'webp', isImage: true },
  pdf: { mimeType: 'application/pdf', extension: 'pdf', isImage: false },
};

export const sniffedInfo = (kind: StoredFileKind): Sniffed => ({ kind, ...INFO[kind] });

const PDF_MAGIC = Buffer.from('%PDF-', 'latin1');

/** Por qué un PDF tiene contenido activo; va en el cuerpo del rechazo (`cause`). */
export type PdfActiveCause = 'actions' | 'attachments' | 'xfa';

/** Nombres de PDF que ejecutan código, abren programas u otros archivos, envían datos, traen archivos o formularios XFA. */
const ACTIVE_NAMES: Record<string, PdfActiveCause> = {
  JavaScript: 'actions',
  JS: 'actions',
  Launch: 'actions',
  SubmitForm: 'actions',
  ImportData: 'actions',
  GoToR: 'actions',
  GoToE: 'actions',
  RichMedia: 'actions',
  EmbeddedFile: 'attachments',
  EmbeddedFiles: 'attachments',
  XFA: 'xfa',
};
const DELIMITER = '(?=[\\s/<>\\[\\]()%{}]|$)';
const ACTIVE_PATTERN = new RegExp(`/(${Object.keys(ACTIVE_NAMES).join('|')})${DELIMITER}`);
const ENCRYPT_PATTERN = new RegExp(`/Encrypt${DELIMITER}`);

/**
 * Topes del escaneo. Un PDF real queda muy por debajo; pasarlos es `PDF_UNVERIFIABLE`, nunca un escaneo parcial.
 * - flujos (cada palabra `stream` seguida de fin de línea cuenta, tenga o no diccionario);
 * - bytes descomprimidos por flujo y en total;
 * - ventana en la que se busca el diccionario de un flujo hacia atrás.
 */
export const MAX_PDF_STREAMS = 20_000;
const MAX_STREAM_INFLATED_BYTES = 16 * 1024 * 1024;
const MAX_TOTAL_INFLATED_BYTES = 48 * 1024 * 1024;
const DICT_WINDOW_BYTES = 4096;

const decodeNameEscapes = (text: string): string =>
  text.replace(/#([0-9A-Fa-f]{2})/g, (_m, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));

class UnverifiablePdf extends Error {}

const SPACE = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);

/**
 * Diccionario `<<…>>` que termina inmediatamente antes de `stream` (salteando espacios), buscado hacia atrás sin
 * pasar de `floor` (el fin del flujo anterior) ni de la ventana. `null` si lo de antes no es un diccionario: esa
 * palabra no abre un flujo. Si hay `>>` pero el diccionario no cierra dentro de la ventana, no se puede verificar.
 */
function dictionaryBefore(content: Buffer, at: number, floor: number): string | null {
  let i = at - 1;
  while (i >= floor && SPACE.has(content[i])) i--;
  if (i - 1 < floor || content[i] !== 0x3e || content[i - 1] !== 0x3e) return null;
  const limit = Math.max(floor, at - DICT_WINDOW_BYTES);
  let depth = 0;
  for (let j = i; j - 1 >= limit; j--) {
    if (content[j] === 0x3e && content[j - 1] === 0x3e) {
      depth++;
      j--;
    } else if (content[j] === 0x3c && content[j - 1] === 0x3c) {
      depth--;
      j--;
      if (depth === 0) return decodeNameEscapes(content.toString('latin1', j, i + 1));
    }
  }
  throw new UnverifiablePdf('diccionario de flujo sin cerrar');
}

/** Filtros del diccionario, en orden (`/Filter /X` o `/Filter [/X /Y]`). */
function filtersOf(dict: string): string[] {
  const match = /\/Filter\s*(\[[^\]]*\]|\/[A-Za-z0-9]+)/.exec(dict);
  if (!match) return [];
  return [...match[1].matchAll(/\/([A-Za-z0-9]+)/g)].map((m) => m[1]);
}

const numberIn = (dict: string, key: string, fallback: number): number => {
  const m = new RegExp(`/${key}\\s+(\\d+)`).exec(dict);
  return m ? Number(m[1]) : fallback;
};

/** Deshace un predictor PNG (10 a 15) fila por fila; el TIFF (2) no se admite. */
function undoPredictor(data: Buffer, dict: string): Buffer {
  const parms = /\/DecodeParms\s*(?:\[\s*)?<<([\s\S]*?)>>/.exec(dict)?.[1];
  if (!parms) return data;
  const predictor = numberIn(parms, 'Predictor', 1);
  if (predictor === 1) return data;
  if (predictor < 10) throw new UnverifiablePdf('predictor no admitido');
  const colors = numberIn(parms, 'Colors', 1);
  const bits = numberIn(parms, 'BitsPerComponent', 8);
  const columns = numberIn(parms, 'Columns', 1);
  const bpp = Math.max(1, Math.ceil((colors * bits) / 8));
  const rowBytes = Math.ceil((colors * bits * columns) / 8);
  if (rowBytes < 1 || rowBytes > 1 << 20) throw new UnverifiablePdf('predictor fuera de rango');
  const rows = Math.floor(data.length / (rowBytes + 1));
  const out = Buffer.alloc(rows * rowBytes);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (rowBytes + 1)];
    const src = r * (rowBytes + 1) + 1;
    const dst = r * rowBytes;
    for (let i = 0; i < rowBytes; i++) {
      const raw = data[src + i];
      const left = i >= bpp ? out[dst + i - bpp] : 0;
      const up = r > 0 ? out[dst - rowBytes + i] : 0;
      const upLeft = r > 0 && i >= bpp ? out[dst - rowBytes + i - bpp] : 0;
      let value: number;
      if (type === 0) value = raw;
      else if (type === 1) value = raw + left;
      else if (type === 2) value = raw + up;
      else if (type === 3) value = raw + Math.floor((left + up) / 2);
      else if (type === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        value = raw + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft);
      } else throw new UnverifiablePdf('fila de predictor inválida');
      out[dst + i] = value & 0xff;
    }
  }
  return out;
}

/**
 * Contenido descomprimido de los flujos `FlateDecode` (con o sin `/Type /ObjStm`: pdf.js no lo exige), en una sola
 * pasada. Las imágenes no se descomprimen (no pueden traer objetos) y los flujos con otros filtros quedan para la
 * revisión estructural. Un flujo que no se puede descomprimir, un predictor no admitido o pasar cualquier tope es
 * `UnverifiablePdf`.
 */
function inflatedStreams(content: Buffer): string[] {
  const out: string[] = [];
  let budget = MAX_TOTAL_INFLATED_BYTES;
  let streams = 0;
  let from = 0;
  let floor = 0;
  for (;;) {
    const at = content.indexOf('stream', from, 'latin1');
    if (at < 0) break;
    from = at + 6;
    if (at >= 3 && content[at - 3] === 0x65 && content[at - 2] === 0x6e && content[at - 1] === 0x64) continue;
    let start = at + 6;
    if (content[start] === 0x0d) {
      start++;
      if (content[start] === 0x0a) start++;
    } else if (content[start] === 0x0a) {
      start++;
    } else {
      continue;
    }
    if (++streams > MAX_PDF_STREAMS) throw new UnverifiablePdf('demasiados flujos');
    const dict = dictionaryBefore(content, at, floor);
    const end = content.indexOf('endstream', start, 'latin1');
    if (end < 0) throw new UnverifiablePdf('flujo sin cierre');
    from = end + 9;
    floor = from;
    if (dict === null || new RegExp(`/Subtype\\s*/Image${DELIMITER}`).test(dict)) continue;
    const filters = filtersOf(dict);
    if (filters.length !== 1 || (filters[0] !== 'FlateDecode' && filters[0] !== 'Fl')) continue;
    let inflated: Buffer;
    try {
      inflated = inflateSync(content.subarray(start, end), { maxOutputLength: Math.min(MAX_STREAM_INFLATED_BYTES, budget) });
    } catch {
      throw new UnverifiablePdf('flujo comprimido ilegible o fuera de tope');
    }
    budget -= inflated.length;
    out.push(decodeNameEscapes(undoPredictor(inflated, dict).toString('latin1')));
  }
  return out;
}

/**
 * Causa del primer nombre activo del PDF (en el texto de sus objetos o dentro de un flujo comprimido), o `null`.
 * Busca los nombres, que es lo que un lector necesita para ejecutar algo; un falso positivo (un texto literal que
 * escribe `/JavaScript`) rechaza un PDF legítimo y se prefiere a dejar pasar uno activo. Lanza `UnverifiablePdf`
 * si el archivo pasa algún tope.
 */
export function findPdfActiveContent(content: Buffer): PdfActiveCause | null {
  const direct = ACTIVE_PATTERN.exec(decodeNameEscapes(content.toString('latin1')));
  if (direct) return ACTIVE_NAMES[direct[1]];
  for (const inner of inflatedStreams(content)) {
    const found = ACTIVE_PATTERN.exec(inner);
    if (found) return ACTIVE_NAMES[found[1]];
  }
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

function reject(error: string, message: string): never {
  throw new BadRequestException({ error, message });
}

/**
 * Exige que el contenido sea de un tipo de la lista (por defecto, los cuatro) y lo devuelve. 400 con:
 * `EMPTY_FILE`, `FILE_TYPE_NOT_ALLOWED`, `HEIC_NOT_SUPPORTED`, `PDF_ENCRYPTED`, `PDF_ACTIVE_CONTENT` o
 * `PDF_UNVERIFIABLE`; los tres de PDF llevan `cause`. Los mensajes no repiten el nombre ni nada del contenido.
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
  if (kind === 'pdf') assertInertPdf(content, pdfRules);
  return sniffedInfo(kind);
}

function detectKind(content: Buffer): StoredFileKind | null {
  if (content.length >= PDF_MAGIC.length && content.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) return 'pdf';
  const detected = detectFileType(content);
  return detected === 'jpeg' || detected === 'png' || detected === 'webp' ? detected : null;
}

function assertInertPdf(content: Buffer, rules: PdfRules): void {
  if (rules.rejectEncrypted && ENCRYPT_PATTERN.test(decodeNameEscapes(content.toString('latin1')))) {
    throw new BadRequestException({
      error: 'PDF_ENCRYPTED',
      cause: 'encrypted',
      message: 'El PDF está protegido con contraseña o cifrado. Quitale la protección (o imprimilo como PDF) y volvé a subirlo.',
    });
  }
  if (!rules.rejectActive) return;
  let cause: PdfActiveCause | null;
  try {
    cause = findPdfActiveContent(content);
  } catch (err) {
    if (err instanceof UnverifiablePdf) throw pdfUnverifiableError();
    throw err;
  }
  if (cause) throw pdfActiveContentError(cause);
}
