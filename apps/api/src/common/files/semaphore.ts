/**
 * Semáforo en memoria: a lo sumo `size` tareas a la vez, el resto espera en orden de llegada. Acota la memoria de
 * los descifrados (cada uno tiene el archivo entero en memoria; plan de documentos, §3.4).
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
