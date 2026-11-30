import { parentPort } from 'node:worker_threads';
import { getDocumentProxy } from 'unpdf';
import { explainPdfStructure, type PdfStructureCause, type PdfStructureRules } from './pdf-structure';

/**
 * Hilo de la revisión de un PDF (ADR-0024). Corre fuera del hilo de los pedidos: el análisis de la estructura
 * (`pdf-structure.ts`, que decide) y, si pasa, pdf.js como segunda opinión. En el build es su propio punto de entrada
 * (`dist/pdf-inspector.worker.js`); en las pruebas, el mismo archivo con ts-node. El hilo sirve muchas revisiones de a
 * una; si una se pasa del tiempo máximo, el proceso principal lo termina y arranca otro.
 */
export interface InspectionRequest {
  id: number;
  bytes: Uint8Array;
  rules: PdfStructureRules;
  maxPages: number;
  maxAnnotations: number;
  /** Solo la opinión de pdf.js, sin el análisis de la estructura: para probar esa capa sola. */
  readerOnly?: boolean;
}

export type InspectionResponse = { id: number; ok: true } | { id: number; ok: false; cause: PdfStructureCause; detail?: string };

const SAFE_URL = /^(https?:)/i;
const FILE_ATTACHMENT = 17;

/** Cuántos elementos tiene lo que devuelve pdf.js: según el método y la versión es un `Map`, un arreglo o un objeto. */
export function sizeOf(value: unknown): number {
  if (value === null || value === undefined) return 0;
  if (value instanceof Map || value instanceof Set) return value.size;
  if (Array.isArray(value)) return value.length;
  if (typeof value === 'object') return Object.keys(value).length;
  return 0;
}

type PdfJsDocument = {
  numPages: number;
  isPureXfa: boolean;
  getMetadata(): Promise<{ info?: Record<string, unknown> }>;
  getJSActions(): Promise<unknown>;
  getAttachments(): Promise<unknown>;
  getFieldObjects(): Promise<Record<string, Array<{ actions?: unknown }>> | null>;
  getPage(n: number): Promise<{
    getJSActions(): Promise<unknown>;
    getAnnotations(): Promise<Array<{ annotationType?: number; attachment?: unknown; actions?: unknown; unsafeUrl?: string }>>;
    cleanup(): void;
  }>;
  /** Según la versión, el documento se libera con `destroy` o con `cleanup`. */
  destroy?: () => Promise<void>;
  cleanup?: () => Promise<void>;
};

/** Lo que ve pdf.js: guiones, adjuntos, XFA, campos con acciones, enlaces a programas u otros archivos. */
export async function readerOpinion(bytes: Uint8Array, request: InspectionRequest): Promise<PdfStructureCause | null> {
  const pdf = (await getDocumentProxy(bytes, {
    verbosity: 0,
    disableFontFace: true,
    useSystemFonts: false,
    enableXfa: false,
    stopAtErrors: false,
  })) as unknown as PdfJsDocument;
  try {
    if (pdf.numPages > request.maxPages) return 'unverifiable';
    if (pdf.isPureXfa) return 'xfa';
    const info = (await pdf.getMetadata())?.info ?? {};
    if (info.IsXFAPresent) return 'xfa';
    if (info.IsCollectionPresent) return 'attachments';
    if (sizeOf(await pdf.getJSActions()) > 0) return 'actions';
    if (sizeOf(await pdf.getAttachments()) > 0) return 'attachments';
    const fields = await pdf.getFieldObjects();
    for (const list of Object.values(fields ?? {})) {
      for (const field of list) if (sizeOf(field.actions) > 0) return 'actions';
    }
    let annotations = 0;
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      if (sizeOf(await page.getJSActions()) > 0) return 'actions';
      const list = await page.getAnnotations();
      annotations += list.length;
      if (annotations > request.maxAnnotations) return 'unverifiable';
      for (const a of list) {
        if (a.annotationType === FILE_ATTACHMENT || sizeOf(a.attachment) > 0) return 'attachments';
        if (sizeOf(a.actions) > 0) return 'actions';
        if (a.unsafeUrl && (!request.rules.allowWebLinks || !SAFE_URL.test(a.unsafeUrl))) return 'actions';
      }
      page.cleanup();
    }
    return null;
  } finally {
    if (typeof pdf.destroy === 'function') await pdf.destroy();
    else if (typeof pdf.cleanup === 'function') await pdf.cleanup();
  }
}

export async function inspect(request: InspectionRequest): Promise<InspectionResponse> {
  const content = Buffer.from(request.bytes.buffer, request.bytes.byteOffset, request.bytes.byteLength);
  if (!request.readerOnly) {
    const structure = explainPdfStructure(content, request.rules);
    if (!structure.ok) return { id: request.id, ok: false, cause: structure.cause, detail: structure.detail };
  }
  if (!request.rules.rejectActive) return { id: request.id, ok: true };
  try {
    // pdf.js puede quedarse con el arreglo: recibe una copia.
    const cause = await readerOpinion(new Uint8Array(request.bytes), request);
    return cause ? { id: request.id, ok: false, cause } : { id: request.id, ok: true };
  } catch (err) {
    return { id: request.id, ok: false, cause: 'unverifiable', detail: err instanceof Error ? err.name : typeof err };
  }
}

parentPort?.on('message', (request: InspectionRequest) => {
  void inspect(request).then((response) => parentPort?.postMessage(response));
});
