import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { PdfActiveCause } from './sniff';
import { Semaphore } from './semaphore';

/**
 * Segunda capa de la revisión de un PDF (ADR-0024; H2 de la revisión del PR #284): pdf.js (el de `unpdf`, la misma
 * biblioteca que ya lee las boletas) abre el documento como lo haría un lector y se rechaza lo que vería como acción,
 * adjunto o formulario XFA. Complementa el escaneo de bytes de `sniff.ts`, que no interpreta el archivo.
 *
 * pdf.js corre síncrono por tramos y no tiene un tiempo máximo propio: un archivo armado podría tenerlo ocupado
 * mucho tiempo. Por eso corre en un **hilo aparte** (`worker_threads`), con tiempo máximo real (al vencer se termina
 * el hilo), tope de memoria del hilo y a lo sumo dos revisiones a la vez. Sin ejecutar guiones (`isEvalSupported`
 * apagado), sin fuentes del sistema ni de la web, sin red (el contenido llega en memoria) y sin XFA. Todo lo que no
 * se puede abrir dentro de esos topes es «no verificable», y eso es un rechazo.
 *
 * Qué mira:
 * - `getJSActions()` del documento y de cada página (incluye `/OpenAction` y `/AA` con JavaScript);
 * - `getFieldObjects()`: acciones de los campos de formulario;
 * - `getAttachments()` y las anotaciones de archivo adjunto;
 * - en cada anotación: acciones de guion y destinos que no son una dirección web o de correo (`Launch` y `GoToR`
 *   aparecen como `unsafeUrl` con un archivo o un programa);
 * - `IsXFAPresent` y `isPureXfa`.
 *
 * No ve lo que pdf.js no expone (por ejemplo, una acción `Launch` en el `/OpenAction` del catálogo, que sí busca el
 * escaneo de bytes) y no garantiza lo que hará un lector propietario, que puede interpretar distinto.
 */
export type PdfInspection = { ok: true } | { ok: false; cause: PdfActiveCause | 'unverifiable' };

export interface PdfInspectorOptions {
  /** Tiempo máximo de una revisión, desde que el hilo arranca. */
  timeoutMs?: number;
  /** Páginas que se recorren; un documento con más no se puede verificar. */
  maxPages?: number;
}

export const PDF_INSPECTOR_OPTIONS = Symbol('PDF_INSPECTOR_OPTIONS');

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_PAGES = 300;
const CONCURRENCY = 2;

/** El código del hilo: CommonJS evaluado, carga `unpdf` por su ruta resuelta en el hilo principal. */
const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads');
const SAFE_URL = /^(https?:|mailto:)/i;
const FILE_ATTACHMENT = 17;
(async () => {
  const { getDocumentProxy } = require(workerData.unpdf);
  const pdf = await getDocumentProxy(new Uint8Array(workerData.bytes), {
    verbosity: 0,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    enableXfa: false,
    stopAtErrors: false,
  });
  if (pdf.numPages > workerData.maxPages) return { cause: 'unverifiable' };
  if (pdf.isPureXfa) return { cause: 'xfa' };
  const meta = await pdf.getMetadata();
  if (meta && meta.info && meta.info.IsXFAPresent) return { cause: 'xfa' };
  const js = await pdf.getJSActions();
  if (js && Object.keys(js).length) return { cause: 'actions' };
  const attachments = await pdf.getAttachments();
  if (attachments && Object.keys(attachments).length) return { cause: 'attachments' };
  const fields = await pdf.getFieldObjects();
  if (fields) {
    for (const list of Object.values(fields)) {
      for (const field of list) if (field.actions && Object.keys(field.actions).length) return { cause: 'actions' };
    }
  }
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const pageJs = await page.getJSActions();
    if (pageJs && Object.keys(pageJs).length) return { cause: 'actions' };
    for (const a of await page.getAnnotations()) {
      if (a.annotationType === FILE_ATTACHMENT || a.attachment) return { cause: 'attachments' };
      if (a.actions && Object.keys(a.actions).length) return { cause: 'actions' };
      if (a.unsafeUrl && !SAFE_URL.test(a.unsafeUrl)) return { cause: 'actions' };
    }
    page.cleanup();
  }
  return { ok: true };
})().then(
  (result) => parentPort.postMessage(result),
  (err) => parentPort.postMessage({ cause: 'unverifiable', error: err && err.name }),
);
`;

@Injectable()
export class PdfInspector {
  private readonly logger = new Logger(PdfInspector.name);
  private readonly slots = new Semaphore(CONCURRENCY);
  private readonly timeoutMs: number;
  private readonly maxPages: number;
  private unpdfPath: string | null = null;

  constructor(@Optional() @Inject(PDF_INSPECTOR_OPTIONS) options: PdfInspectorOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
  }

  /** Nunca lanza: cualquier problema (también no poder arrancar el hilo) es «no verificable». */
  inspect(content: Buffer): Promise<PdfInspection> {
    return this.slots.run(() => this.inspectInWorker(content));
  }

  private resolveUnpdf(): string {
    // Se resuelve desde este archivo (o desde dist/main.js en el empaquetado), no desde el directorio de trabajo.
    this.unpdfPath ??= createRequire(__filename).resolve('unpdf');
    return this.unpdfPath;
  }

  private inspectInWorker(content: Buffer): Promise<PdfInspection> {
    return new Promise<PdfInspection>((resolve) => {
      let worker: Worker;
      try {
        worker = new Worker(WORKER_SOURCE, {
          eval: true,
          workerData: { unpdf: this.resolveUnpdf(), bytes: new Uint8Array(content), maxPages: this.maxPages },
          resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 48 },
          stdout: true,
          stderr: true,
        });
      } catch (err) {
        this.logger.error(`No se pudo arrancar la revisión de un PDF: ${(err as Error).name}`);
        resolve({ ok: false, cause: 'unverifiable' });
        return;
      }
      let settled = false;
      const finish = (result: PdfInspection, reason?: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (reason) this.logger.warn(`PDF no verificable: ${reason}`);
        void worker.terminate();
        resolve(result);
      };
      const timer = setTimeout(() => finish({ ok: false, cause: 'unverifiable' }, `más de ${this.timeoutMs} ms`), this.timeoutMs);
      timer.unref();
      worker.once('message', (message: { ok?: boolean; cause?: PdfActiveCause | 'unverifiable'; error?: string }) => {
        if (message.ok) finish({ ok: true });
        else finish({ ok: false, cause: message.cause ?? 'unverifiable' }, message.error);
      });
      worker.once('error', (err) => finish({ ok: false, cause: 'unverifiable' }, err.name));
      worker.once('exit', () => finish({ ok: false, cause: 'unverifiable' }, 'el hilo terminó sin respuesta'));
    });
  }
}
