import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { parentPort } from 'node:worker_threads';
import { definePDFJSModule, getDocumentProxy } from 'unpdf';
import { byCode } from '../compare';
import {
  analyzePdfStructure,
  compareWithReader,
  type ObjectDefinition,
  type PdfStructureCause,
  type PdfStructureRules,
  type PdfStructureSimulation,
  type ReaderObject,
} from './pdf-structure';

/**
 * Hilo de la revisión de un PDF (ADR-0024). Corre fuera del hilo de los pedidos:
 * 1. el análisis de la estructura (`pdf-structure.ts`, que decide);
 * 2. si pasa, pdf.js: lo que expone (guiones, adjuntos, XFA, enlaces) y la **comparación**: cada objeto que pdf.js
 *    leyó del documento (su tabla de referencias) tiene que haberlo leído también el analizador, del mismo lugar y con
 *    la misma forma; cualquier diferencia no se puede verificar.
 *
 * pdf.js no expone su tabla de referencias. El hilo carga el mismo `pdfjs.mjs` de `unpdf` con una sola línea más, en
 * el constructor de `XRef`, que le entrega la instancia (`globalThis.__realfyXRef`); si el texto donde va esa línea no
 * está exactamente una vez (otra versión de pdf.js), el hilo no arranca y la salud lo dice.
 *
 * En el build es su propio punto de entrada (`dist/pdf-inspector.worker.js`); en las pruebas, el mismo archivo con
 * ts-node. El hilo sirve muchas revisiones de a una; si una se pasa del tiempo máximo, el proceso principal lo termina.
 */
export interface InspectionRequest {
  id: number;
  bytes: Uint8Array;
  rules: PdfStructureRules;
  maxPages: number;
  maxAnnotations: number;
  /** Solo la opinión de pdf.js, sin el análisis de la estructura ni la comparación: para probar esa capa sola. */
  readerOnly?: boolean;
  /** Solo pruebas: el analizador lee como la versión de la tercera pasada (ver `PdfStructureSimulation`). */
  simulate?: PdfStructureSimulation;
}

export type InspectionResponse = { id: number; ok: true } | { id: number; ok: false; cause: PdfStructureCause; detail?: string };

const SAFE_URL = /^(https?:)/i;
const FILE_ATTACHMENT = 17;
/** Objetos de la tabla de pdf.js que se comparan como máximo; con más, el PDF no se puede verificar. */
const MAX_READER_OBJECTS = 100_000;
const XREF_ANCHOR = 'XRef=class{constructor(e,t){';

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
  getOutline(): Promise<OutlineItem[] | null>;
  getPage(n: number): Promise<{
    getJSActions(): Promise<unknown>;
    getAnnotations(): Promise<Array<{ annotationType?: number; attachment?: unknown; actions?: unknown; unsafeUrl?: string }>>;
    cleanup(): void;
  }>;
  /** Según la versión, el documento se libera con `destroy` o con `cleanup`. */
  destroy?: () => Promise<void>;
  cleanup?: () => Promise<void>;
};

/** Lo que se usa de la tabla de referencias de pdf.js (clases internas de su núcleo). */
interface ReaderXRef {
  entries: Array<{ offset: number; gen: number; free?: boolean; uncompressed?: boolean } | undefined>;
  trailer?: { getRaw(key: string): unknown };
  fetch(ref: unknown): unknown;
}

type Hooked = typeof globalThis & { __realfyXRef?: (xref: ReaderXRef) => void };

let readerLoaded: Promise<void> | null = null;

/** Carga pdf.js con el gancho de la tabla de referencias (una vez por hilo). */
export function loadReader(): Promise<void> {
  readerLoaded ??= (async () => {
    const resolveFrom = createRequire(__filename);
    const source = readFileSync(join(dirname(resolveFrom.resolve('unpdf')), 'pdfjs.mjs'), 'utf8');
    if (source.split(XREF_ANCHOR).length !== 2) throw new Error('pdf.js sin el punto de enganche de la tabla de referencias');
    const hooked = source.replace(XREF_ANCHOR, `${XREF_ANCHOR}globalThis.__realfyXRef?.(this);`);
    const url = `data:text/javascript;base64,${Buffer.from(hooked).toString('base64')}`;
    // Una importación dinámica nativa: el empaquetador no la toca y el módulo sale de la URL `data:`.
    const nativeImport = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<never>;
    await definePDFJSModule(() => nativeImport(url));
  })();
  return readerLoaded;
}

const readerName = (value: unknown): string => {
  if (value === undefined) return '';
  const name = (value as { name?: unknown } | null)?.name;
  return typeof name === 'string' && (value as object).constructor?.name === 'Name' ? name : '·';
};

/** Las claves cuyo diccionario entra en la forma, como en `pdf-structure.ts` (`NESTED_KEYS`, `NESTED_ITEMS`). */
const NESTED_KEYS = ['A', 'AA', 'Next', 'OpenAction', 'PA'];
const NESTED_ITEMS = 8;

type ReaderDict = { getKeys(): Iterable<string>; getRaw(key: string): unknown };
const isReaderDict = (v: unknown): v is ReaderDict =>
  !!v && typeof v === 'object' && typeof (v as ReaderDict).getKeys === 'function' && typeof (v as ReaderDict).getRaw === 'function';

/** La forma de un objeto según pdf.js, en el mismo formato que `fingerprint` de `pdf-structure.ts`. */
export function readerFingerprint(value: unknown, depth = 2, everyEntry = false): string {
  let v = value as Record<string, unknown> | null | undefined;
  const dict = v?.dict as { getKeys?: unknown } | undefined;
  if (v && typeof v === 'object' && typeof v.getBytes === 'function' && typeof dict?.getKeys === 'function') v = dict as Record<string, unknown>;
  if (isReaderDict(v)) {
    const keys = [...v.getKeys()].sort(byCode);
    let out = `d:${keys.join(',')}|S=${readerName(v.getRaw('S'))}|T=${readerName(v.getRaw('Type'))}`;
    if (depth === 0) return out;
    for (const key of everyEntry ? keys : NESTED_KEYS) {
      const nested = v.getRaw(key);
      if (isReaderDict(nested)) out += `|${key}=(${readerFingerprint(nested, depth - 1, key === 'AA')})`;
      else if (Array.isArray(nested) && key === 'Next') {
        out += `|${key}=[${nested
          .slice(0, NESTED_ITEMS)
          .map((item) => readerFingerprint(item, isReaderDict(item) ? depth - 1 : 0))
          .join(';')}]`;
      }
    }
    return out;
  }
  if (Array.isArray(v)) return 'a';
  if (typeof v === 'number') return 'v';
  if (typeof v === 'string') return 's';
  if (typeof v === 'boolean') return 'b';
  if (v === null || v === undefined) return 'z';
  if (typeof v.name === 'string') return `N:${v.name}`;
  if (typeof v.num === 'number' && typeof v.gen === 'number') return 'v';
  if (typeof v.cmd === 'string') return `c:${v.cmd}`;
  return '?';
}

/** Cada objeto de la tabla de pdf.js que pdf.js puede leer: de dónde y con qué forma. */
function readerObjects(xref: ReaderXRef): ReaderObject[] | string {
  if (xref.entries.length > MAX_READER_OBJECTS) return 'demasiados objetos para comparar';
  const root = xref.trailer?.getRaw('Root') as { constructor?: { get?: (num: number, gen: number) => unknown } } | undefined;
  const refClass = root?.constructor;
  const makeRef = refClass?.get;
  if (!refClass || typeof makeRef !== 'function') return 'tabla de pdf.js sin referencia al catálogo';
  const out: ReaderObject[] = [];
  xref.entries.forEach((entry, num) => {
    if (!entry || entry.free || num === 0) return;
    let object: unknown;
    try {
      object = xref.fetch(makeRef.call(refClass, num, entry.uncompressed ? entry.gen : 0));
    } catch {
      return; // un objeto que pdf.js no puede leer no llega a ningún lado
    }
    // Se lee después de pedirlo: pdf.js corrige el índice de un objeto comprimido según la cabecera del flujo.
    const where: ReaderObject['where'] = entry.uncompressed ? { kind: 'at', offset: entry.offset } : { kind: 'stm', stm: entry.offset, index: entry.gen };
    out.push({ num, where, fp: readerFingerprint(object) });
  });
  return out;
}

interface Opinion {
  cause: PdfStructureCause;
  detail?: string;
}

/**
 * Lo que ve pdf.js: guiones, adjuntos, XFA, campos con acciones, enlaces a programas u otros archivos; y, con
 * `definitions`, la comparación de su tabla de referencias con lo que leyó el analizador.
 */
export async function readerOpinion(
  bytes: Uint8Array,
  request: InspectionRequest,
  structure: { content: Buffer; definitions: ReadonlyMap<number, readonly ObjectDefinition[]> } | null = null,
): Promise<Opinion | null> {
  await loadReader();
  let xref: ReaderXRef | null = null;
  const hooked = globalThis as Hooked;
  hooked.__realfyXRef = (instance) => {
    xref = instance;
  };
  let pdf: PdfJsDocument;
  try {
    pdf = (await getDocumentProxy(bytes, {
      verbosity: 0,
      disableFontFace: true,
      useSystemFonts: false,
      enableXfa: false,
      stopAtErrors: false,
    })) as unknown as PdfJsDocument;
  } finally {
    hooked.__realfyXRef = undefined;
  }
  try {
    const exposed = await exposedContent(pdf, request);
    if (exposed) return exposed;
    if (!structure) return null;
    if (!xref) return { cause: 'unverifiable', detail: 'pdf.js no entregó su tabla de referencias' };
    const objects = readerObjects(xref);
    if (typeof objects === 'string') return { cause: 'unverifiable', detail: objects };
    const difference = compareWithReader(structure.content, structure.definitions, objects);
    return difference ? { cause: 'unverifiable', detail: difference } : null;
  } finally {
    if (typeof pdf.destroy === 'function') await pdf.destroy();
    else if (typeof pdf.cleanup === 'function') await pdf.cleanup();
  }
}

/** Un marcador tal como lo devuelve pdf.js (`getOutline()`). */
interface OutlineItem {
  unsafeUrl?: string;
  action?: string | null;
  attachment?: unknown;
  setOCGState?: unknown;
  items?: OutlineItem[];
}

/** Marcadores que se recorren como máximo; con más, el PDF no se puede verificar. */
const MAX_OUTLINE_ITEMS = 10_000;

/** Los marcadores (U2 de la cuarta pasada): un enlace que no es web, una acción con nombre, un adjunto. */
function outlineOpinion(items: OutlineItem[] | null, request: InspectionRequest): Opinion | null {
  const pending = [...(items ?? [])];
  let seen = 0;
  while (pending.length > 0) {
    const item = pending.pop() as OutlineItem;
    if (++seen > MAX_OUTLINE_ITEMS) return { cause: 'unverifiable', detail: 'demasiados marcadores' };
    if (item.unsafeUrl && (!request.rules.allowWebLinks || !SAFE_URL.test(item.unsafeUrl))) return { cause: 'actions', detail: 'marcador con un enlace que no es web' };
    if (item.action || item.setOCGState) return { cause: 'actions', detail: 'marcador con una acción' };
    if (sizeOf(item.attachment) > 0) return { cause: 'attachments', detail: 'marcador con un adjunto' };
    pending.push(...(item.items ?? []));
  }
  return null;
}

async function exposedContent(pdf: PdfJsDocument, request: InspectionRequest): Promise<Opinion | null> {
  if (pdf.numPages > request.maxPages) return { cause: 'unverifiable', detail: 'demasiadas páginas' };
  if (pdf.isPureXfa) return { cause: 'xfa' };
  const info = (await pdf.getMetadata())?.info ?? {};
  if (info.IsXFAPresent) return { cause: 'xfa' };
  if (info.IsCollectionPresent) return { cause: 'attachments' };
  if (sizeOf(await pdf.getJSActions()) > 0) return { cause: 'actions' };
  if (sizeOf(await pdf.getAttachments()) > 0) return { cause: 'attachments' };
  const fields = await pdf.getFieldObjects();
  for (const list of Object.values(fields ?? {})) {
    for (const field of list) if (sizeOf(field.actions) > 0) return { cause: 'actions' };
  }
  const outline = outlineOpinion(await pdf.getOutline(), request);
  if (outline) return outline;
  let annotations = 0;
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    if (sizeOf(await page.getJSActions()) > 0) return { cause: 'actions' };
    const list = await page.getAnnotations();
    annotations += list.length;
    if (annotations > request.maxAnnotations) return { cause: 'unverifiable', detail: 'demasiadas anotaciones' };
    for (const a of list) {
      if (a.annotationType === FILE_ATTACHMENT || sizeOf(a.attachment) > 0) return { cause: 'attachments' };
      if (sizeOf(a.actions) > 0) return { cause: 'actions' };
      if (a.unsafeUrl && (!request.rules.allowWebLinks || !SAFE_URL.test(a.unsafeUrl))) return { cause: 'actions' };
    }
    page.cleanup();
  }
  return null;
}

export async function inspect(request: InspectionRequest): Promise<InspectionResponse> {
  const content = Buffer.from(request.bytes.buffer, request.bytes.byteOffset, request.bytes.byteLength);
  let structure: { content: Buffer; definitions: ReadonlyMap<number, readonly ObjectDefinition[]> } | null = null;
  if (!request.readerOnly) {
    const analysis = analyzePdfStructure(content, request.rules, request.simulate ?? null);
    if (!analysis.verdict.ok) return { id: request.id, ok: false, cause: analysis.verdict.cause, detail: analysis.verdict.detail };
    structure = { content, definitions: analysis.definitions };
  }
  if (!request.rules.rejectActive) return { id: request.id, ok: true };
  try {
    // pdf.js puede quedarse con el arreglo: recibe una copia.
    const opinion = await readerOpinion(new Uint8Array(request.bytes), request, structure);
    return opinion ? { id: request.id, ok: false, cause: opinion.cause, detail: opinion.detail } : { id: request.id, ok: true };
  } catch (err) {
    return { id: request.id, ok: false, cause: 'unverifiable', detail: err instanceof Error ? err.name : typeof err };
  }
}

parentPort?.on('message', (request: InspectionRequest) => {
  void inspect(request).then((response) => parentPort?.postMessage(response));
});
