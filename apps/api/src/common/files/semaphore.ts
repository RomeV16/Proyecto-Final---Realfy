import { ServiceUnavailableException } from '@nestjs/common';

/**
 * Semáforo en memoria: a lo sumo `size` tareas a la vez, el resto espera en orden de llegada. Lo usa la revisión
 * estructural de los PDF (a lo sumo dos hilos a la vez).
 */
export class Semaphore {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly size: number) {
    if (!Number.isInteger(size) || size < 1) throw new Error('el semáforo necesita al menos un lugar');
  }

  /** Tareas esperando lugar. */
  get pending(): number {
    return this.queue.length;
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.size) await new Promise<void>((resolve) => this.queue.push(resolve));
    else this.active++;
    try {
      return await task();
    } finally {
      const next = this.queue.shift();
      // El lugar pasa directo al siguiente: `active` no baja, así nadie se cuela entre medio.
      if (next) next();
      else this.active--;
    }
  }
}

/** Demasiados archivos en vuelo: 503 `FILES_BUSY`, con los segundos sugeridos para `Retry-After`. */
export class FilesBusyError extends ServiceUnavailableException {
  constructor(readonly retryAfterSeconds: number) {
    super({ error: 'FILES_BUSY', message: 'Hay muchos archivos descargándose: probá de nuevo en unos segundos.' });
    this.name = 'FilesBusyError';
  }
}

/** Lo tomado de un `WeightedSemaphore`; `release` se puede llamar más de una vez y devuelve una sola. */
export interface Lease {
  release(): void;
}

export interface WeightedSemaphoreOptions {
  /** Pedidos que pueden esperar a la vez; con la cola llena, `FilesBusyError` enseguida. */
  maxQueue: number;
  /** Espera máxima de un pedido en la cola; al vencer, `FilesBusyError`. */
  waitTimeoutMs: number;
}

interface Waiter {
  weight: number;
  grant: (lease: Lease) => void;
}

/**
 * Semáforo por peso (bytes en vuelo, ADR-0024): la suma de lo tomado no pasa la capacidad, salvo un pedido más grande
 * que toda la capacidad, que pasa solo. Atiende en orden estricto de llegada (uno chico no se cuela delante de uno
 * grande que espera). La cola tiene tope y la espera, tiempo máximo; los temporizadores se limpian y no retienen el
 * proceso.
 */
export class WeightedSemaphore {
  private used = 0;
  private readonly queue: Waiter[] = [];

  constructor(
    private readonly capacity: number,
    private readonly options: WeightedSemaphoreOptions,
  ) {
    if (!Number.isFinite(capacity) || capacity <= 0) throw new Error('el semáforo necesita capacidad');
  }

  get inFlight(): number {
    return this.used;
  }

  get pending(): number {
    return this.queue.length;
  }

  acquire(weight: number): Promise<Lease> {
    if (!Number.isFinite(weight) || weight < 0) return Promise.reject(new Error('peso inválido'));
    const effective = Math.min(weight, this.capacity);
    if (this.queue.length === 0 && this.used + effective <= this.capacity) return Promise.resolve(this.take(effective));
    if (this.queue.length >= this.options.maxQueue) return Promise.reject(this.busy());
    return new Promise<Lease>((resolve, reject) => {
      const waiter: Waiter = {
        weight: effective,
        grant: (lease) => {
          clearTimeout(timer);
          resolve(lease);
        },
      };
      const timer = setTimeout(() => {
        const index = this.queue.indexOf(waiter);
        if (index >= 0) this.queue.splice(index, 1);
        reject(this.busy());
        // Quien se fue pudo estar trabando a los de atrás.
        this.drain();
      }, this.options.waitTimeoutMs);
      timer.unref();
      this.queue.push(waiter);
    });
  }

  private busy(): FilesBusyError {
    return new FilesBusyError(Math.max(1, Math.ceil(this.options.waitTimeoutMs / 1000)));
  }

  private take(weight: number): Lease {
    this.used += weight;
    let released = false;
    return {
      release: () => {
        if (released) return;
        released = true;
        this.used -= weight;
        this.drain();
      },
    };
  }

  private drain(): void {
    while (this.queue.length > 0 && this.used + this.queue[0].weight <= this.capacity) {
      const next = this.queue.shift()!;
      next.grant(this.take(next.weight));
    }
  }
}
