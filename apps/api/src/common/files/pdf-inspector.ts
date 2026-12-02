import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import type { InspectionRequest, InspectionResponse } from './pdf-inspector.worker';
import type { PdfStructureCause, PdfStructureRules, PdfStructureSimulation } from './pdf-structure';
import { FilesBusyError } from './semaphore';

/**
 * Revisión de un PDF fuera del hilo de los pedidos (ADR-0024).
 *
 * Un grupo de hilos persistentes (`worker_threads`) corre `pdf-inspector.worker.ts`: el análisis de la estructura
 * (`pdf-structure.ts`, que decide), pdf.js (`unpdf`) y la comparación de lo que leyeron los dos. Cada hilo revisa de a
 * un PDF; los demás esperan en una cola con tope y espera máxima (al pasarlas, 503 `FILES_BUSY`, reintentable). Una
 * inmobiliaria no ocupa más que `poolSize - 1` hilos a la vez ni más de la mitad de la cola: las demás siempre tienen
 * lugar. Cada revisión tiene un tiempo máximo real: al vencer se termina el hilo (y se arranca otro para la siguiente)
 * y el PDF no se puede verificar. El hilo tiene tope de memoria; si se pasa, también termina. Lo que no se puede revisar
 * es un rechazo.
 *
 * El trabajador es su propio punto de entrada del build (`dist/pdf-inspector.worker.js`, ver `webpack.config.js`); en
 * las pruebas y en desarrollo sin build, el `.ts` con ts-node, nunca en producción. `check()` revisa un PDF mínimo: si
 * el hilo no arranca (falta el archivo del trabajador o `unpdf`, o pdf.js no es el esperado), la salud lo dice en lugar
 * de rechazar todos los PDF en silencio.
 */
export type PdfInspection = { ok: true } | { ok: false; cause: PdfStructureCause; detail?: string; transient?: true };
export type PdfInspectorState = 'ready' | 'unavailable';

export interface PdfInspectorOptions {
  /** Tiempo máximo de una revisión, desde que el hilo la recibe. */
  timeoutMs?: number;
  /** Hilos (revisiones a la vez). */
  poolSize?: number;
  /** Revisiones que pueden esperar a la vez. */
  maxQueue?: number;
  /** Espera máxima en la cola. */
  waitTimeoutMs?: number;
  /** Páginas y anotaciones que se recorren; un documento con más no se puede verificar. */
  maxPages?: number;
  maxAnnotations?: number;
  /** Archivo del trabajador (para probar uno que no existe). */
  workerFile?: string;
}

export interface InspectOptions {
  /** La inmobiliaria del pedido, para el cupo del grupo de hilos. */
  tenant?: string;
  /** Solo pdf.js, sin la estructura ni la comparación (pruebas). */
  readerOnly?: boolean;
  /** Solo pruebas: el analizador lee como la versión de la tercera pasada. */
  simulate?: PdfStructureSimulation;
  /** Devuelve también el motivo del rechazo (pruebas; en la API queda en el registro). */
  withDetail?: boolean;
}

export const PDF_INSPECTOR_OPTIONS = Symbol('PDF_INSPECTOR_OPTIONS');

/**
 * Valores medidos con el trabajador compilado (docs/despliegue.md): arrancar el hilo, 0,1 a 1,6 s; un escaneo de 30
 * páginas (12 MB), 40 ms; uno de 12 páginas a 300 ppp (17 MB), 45 ms; un documento de texto de 150 páginas, 1,3 s
 * (pdf.js tarda unos 9 ms por página). Con 200 páginas como tope, lo más lento legítimo queda cerca de 1,7 s: 5 s
 * dejan un margen de tres veces sin que un archivo armado retenga un hilo mucho tiempo.
 */
const DEFAULTS = { timeoutMs: 5_000, poolSize: 2, maxQueue: 8, waitTimeoutMs: 10_000, maxPages: 200, maxAnnotations: 2_000 };
const WORKER_MEMORY = { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 48 };
const NO_TENANT = '-';

/** Un PDF mínimo de una página, para comprobar que el hilo arranca. */
const PROBE = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 10 10] >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
  'latin1',
);
const PROBE_RULES: PdfStructureRules = { rejectEncrypted: true, rejectActive: true, allowWebLinks: false };

interface Job {
  request: Omit<InspectionRequest, 'id'>;
  tenant: string;
  withDetail: boolean;
  resolve: (result: PdfInspection) => void;
  reject: (err: Error) => void;
  waitTimer?: NodeJS.Timeout;
}

interface Slot {
  worker: Worker | null;
  job: Job | null;
  id: number;
  timer?: NodeJS.Timeout;
}

@Injectable()
export class PdfInspector implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PdfInspector.name);
  private readonly options: Required<Omit<PdfInspectorOptions, 'workerFile'>> & { workerFile?: string };
  private readonly slots: Slot[];
  private readonly queue: Job[] = [];
  private readonly running = new Map<string, number>();
  private readonly maxRunningPerTenant: number;
  private readonly maxQueuedPerTenant: number;
  private sequence = 0;
  private checking: Promise<PdfInspectorState> | null = null;

  constructor(@Optional() @Inject(PDF_INSPECTOR_OPTIONS) options: PdfInspectorOptions = {}) {
    this.options = { ...DEFAULTS, ...options };
    this.slots = Array.from({ length: this.options.poolSize }, () => ({ worker: null, job: null, id: 0 }));
    this.maxRunningPerTenant = Math.max(1, this.options.poolSize - 1);
    this.maxQueuedPerTenant = Math.max(1, Math.floor(this.options.maxQueue / 2));
  }

  onModuleInit(): void {
    // Se calienta un hilo y se sabe enseguida si la revisión anda; la salud espera el resultado.
    void this.check();
  }

  async onModuleDestroy(): Promise<void> {
    for (const job of this.queue.splice(0)) {
      clearTimeout(job.waitTimer);
      job.resolve({ ok: false, cause: 'unverifiable', transient: true });
    }
    await Promise.all(this.slots.map((slot) => this.retire(slot)));
  }

  /** Si el hilo arranca y revisa un PDF mínimo. Se calcula una vez; si falla, se vuelve a intentar en la próxima. */
  check(): Promise<PdfInspectorState> {
    this.checking ??= this.inspect(PROBE, PROBE_RULES)
      .then((result): PdfInspectorState => (result.ok ? 'ready' : 'unavailable'))
      .catch((): PdfInspectorState => 'unavailable')
      .then((state) => {
        if (state === 'unavailable') {
          this.logger.error('La revisión de PDF no está disponible (no arranca el hilo, falta unpdf o pdf.js no es el esperado): todo PDF se rechaza.');
          this.checking = null;
        }
        return state;
      });
    return this.checking;
  }

  /** Revisiones de la inmobiliaria en curso y en espera. */
  runningFor(tenant: string): number {
    return this.running.get(tenant) ?? 0;
  }

  queuedFor(tenant: string): number {
    return this.queue.filter((job) => job.tenant === tenant).length;
  }

  /** Revisa un PDF. Lanza `FilesBusyError` con la cola llena o la espera vencida; cualquier otro problema es «no verificable». */
  inspect(content: Buffer, rules: PdfStructureRules, options: InspectOptions = {}): Promise<PdfInspection> {
    return new Promise<PdfInspection>((resolve, reject) => {
      const job: Job = {
        request: {
          bytes: new Uint8Array(content),
          rules,
          maxPages: this.options.maxPages,
          maxAnnotations: this.options.maxAnnotations,
          readerOnly: options.readerOnly === true,
          simulate: options.simulate,
        },
        tenant: options.tenant ?? NO_TENANT,
        withDetail: options.withDetail === true,
        resolve,
        reject,
      };
      const free = this.slots.find((slot) => slot.job === null);
      if (free && this.runningFor(job.tenant) < this.maxRunningPerTenant) {
        this.dispatch(free, job);
        return;
      }
      if (this.queue.length >= this.options.maxQueue || this.queuedFor(job.tenant) >= this.maxQueuedPerTenant) {
        reject(this.busy());
        return;
      }
      job.waitTimer = setTimeout(() => {
        const index = this.queue.indexOf(job);
        if (index >= 0) this.queue.splice(index, 1);
        reject(this.busy());
      }, this.options.waitTimeoutMs);
      job.waitTimer.unref();
      this.queue.push(job);
    });
  }

  private busy(): FilesBusyError {
    return new FilesBusyError(Math.max(1, Math.ceil(this.options.waitTimeoutMs / 1000)));
  }

  private dispatch(slot: Slot, job: Job): void {
    slot.job = job;
    this.running.set(job.tenant, this.runningFor(job.tenant) + 1);
    if (!slot.worker) {
      try {
        slot.worker = this.spawn(slot);
      } catch (err) {
        this.logger.error(`No arranca el hilo de revisión de PDF: ${(err as Error).message}`);
        this.finish(slot, { ok: false, cause: 'unverifiable', detail: 'no arranca el hilo', transient: true });
        return;
      }
    }
    slot.id = ++this.sequence;
    slot.timer = setTimeout(() => {
      this.logger.warn(`PDF no verificable: más de ${this.options.timeoutMs} ms; se termina el hilo`);
      void this.retire(slot);
      this.finish(slot, { ok: false, cause: 'unverifiable', detail: 'tiempo máximo' });
    }, this.options.timeoutMs);
    slot.timer.unref();
    slot.worker.postMessage({ ...job.request, id: slot.id } satisfies InspectionRequest);
  }

  private finish(slot: Slot, result: PdfInspection): void {
    clearTimeout(slot.timer);
    const job = slot.job;
    slot.job = null;
    if (job) {
      const left = this.runningFor(job.tenant) - 1;
      if (left > 0) this.running.set(job.tenant, left);
      else this.running.delete(job.tenant);
      job.resolve(result.ok || job.withDetail ? result : { ok: false, cause: result.cause, ...(result.transient ? { transient: true as const } : {}) });
    }
    this.pump();
  }

  /** Reparte la cola en los hilos libres, en orden, salteando a quien ya ocupa su cupo. */
  private pump(): void {
    for (const slot of this.slots) {
      if (slot.job !== null) continue;
      const index = this.queue.findIndex((job) => this.runningFor(job.tenant) < this.maxRunningPerTenant);
      if (index < 0) return;
      const [next] = this.queue.splice(index, 1);
      clearTimeout(next.waitTimer);
      this.dispatch(slot, next);
    }
  }

  private async retire(slot: Slot): Promise<void> {
    const worker = slot.worker;
    slot.worker = null;
    if (worker) {
      worker.removeAllListeners();
      await worker.terminate();
    }
  }

  /** El trabajador compilado junto al build; si no está, el fuente con ts-node (pruebas y desarrollo, nunca producción). */
  private spawn(slot: Slot): Worker {
    const compiled = this.options.workerFile ?? join(__dirname, 'pdf-inspector.worker.js');
    const source = join(__dirname, 'pdf-inspector.worker.ts');
    let worker: Worker;
    if (existsSync(compiled)) {
      worker = new Worker(compiled, { resourceLimits: WORKER_MEMORY });
    } else if (!this.options.workerFile && process.env.NODE_ENV !== 'production' && existsSync(source)) {
      const bootstrap = `require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs' } }); require(${JSON.stringify(source)});`;
      worker = new Worker(bootstrap, { eval: true, resourceLimits: { ...WORKER_MEMORY, maxOldGenerationSizeMb: 512 } });
    } else {
      throw new Error('no está el archivo compilado del trabajador');
    }
    worker.unref();
    worker.on('message', (response: InspectionResponse) => {
      if (slot.worker !== worker || response.id !== slot.id) return;
      if (!response.ok && response.detail) this.logger.warn(`PDF rechazado (${response.cause}): ${response.detail}`);
      this.finish(slot, response.ok ? { ok: true } : { ok: false, cause: response.cause, detail: response.detail });
    });
    const failed = (reason: string) => {
      if (slot.worker !== worker) return;
      this.logger.warn(`El hilo de revisión de PDF terminó: ${reason}`);
      slot.worker = null;
      if (slot.job) this.finish(slot, { ok: false, cause: 'unverifiable', detail: 'el hilo terminó', transient: true });
    };
    worker.on('error', (err) => failed(err.name));
    worker.on('exit', (code) => failed(`código ${code}`));
    return worker;
  }
}
