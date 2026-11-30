import { FilesBusyError, Semaphore, WeightedSemaphore } from './semaphore';

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('CP-3379 — semáforo de tareas', () => {
  it('no deja pasar más de N a la vez y atiende en orden; un error libera su lugar', async () => {
    const semaphore = new Semaphore(2);
    let running = 0;
    let peak = 0;
    const order: number[] = [];
    const task = (n: number, fail = false) =>
      semaphore.run(async () => {
        running++;
        peak = Math.max(peak, running);
        await tick();
        running--;
        order.push(n);
        if (fail) throw new Error(`falla ${n}`);
        return n;
      });
    const results = await Promise.allSettled([task(1), task(2, true), task(3), task(4), task(5)]);
    expect(peak).toBe(2);
    expect(order).toEqual([1, 2, 3, 4, 5]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled', 'fulfilled', 'fulfilled']);
    expect(semaphore.pending).toBe(0);
  });

  it('rechaza un tamaño inválido', () => {
    expect(() => new Semaphore(0)).toThrow();
  });
});

/** M1 de la revisión del PR #284: lo que acota la memoria es el peso (bytes) en vuelo, hasta que la respuesta termina. */
describe('CP-3387 — semáforo por bytes en vuelo, con cola acotada y espera máxima', () => {
  it('lo tomado nunca pasa la capacidad; un pedido más grande que toda la capacidad pasa solo', async () => {
    const lane = new WeightedSemaphore(100, { maxQueue: 10, waitTimeoutMs: 1000 });
    const a = await lane.acquire(60);
    const b = lane.acquire(50);
    await tick();
    expect(lane.inFlight).toBe(60);
    a.release();
    const leaseB = await b;
    expect(lane.inFlight).toBe(50);
    leaseB.release();
    const huge = await lane.acquire(500);
    expect(lane.inFlight).toBe(100);
    huge.release();
    expect(lane.inFlight).toBe(0);
  });

  it('atiende en orden de llegada: uno chico no se cuela delante de uno grande que espera', async () => {
    const lane = new WeightedSemaphore(100, { maxQueue: 10, waitTimeoutMs: 1000 });
    const first = await lane.acquire(90);
    const order: string[] = [];
    const big = lane.acquire(80).then((l) => (order.push('grande'), l));
    const small = lane.acquire(5).then((l) => (order.push('chico'), l));
    await tick();
    expect(order).toEqual([]);
    first.release();
    const [leaseBig, leaseSmall] = await Promise.all([big, small]);
    expect(order).toEqual(['grande', 'chico']);
    leaseBig.release();
    leaseSmall.release();
    expect(lane.inFlight).toBe(0);
  });

  it('liberar dos veces no devuelve dos veces', async () => {
    const lane = new WeightedSemaphore(100, { maxQueue: 10, waitTimeoutMs: 1000 });
    const lease = await lane.acquire(40);
    lease.release();
    lease.release();
    expect(lane.inFlight).toBe(0);
    const again = await lane.acquire(100);
    expect(lane.inFlight).toBe(100);
    again.release();
  });

  it('con la cola llena responde enseguida FilesBusyError (503 con Retry-After)', async () => {
    const lane = new WeightedSemaphore(10, { maxQueue: 1, waitTimeoutMs: 1000 });
    const held = await lane.acquire(10);
    const queued = lane.acquire(10);
    const err = await lane.acquire(10).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FilesBusyError);
    expect((err as FilesBusyError).getStatus()).toBe(503);
    expect((err as FilesBusyError).retryAfterSeconds).toBeGreaterThan(0);
    expect((err as FilesBusyError).getResponse()).toMatchObject({ error: 'FILES_BUSY' });
    held.release();
    (await queued).release();
    expect(lane.inFlight).toBe(0);
  });

  it('esperar más que el máximo es FilesBusyError, y quien se fue de la cola no recibe lugar después', async () => {
    const lane = new WeightedSemaphore(10, { maxQueue: 5, waitTimeoutMs: 20 });
    const held = await lane.acquire(10);
    await expect(lane.acquire(5)).rejects.toBeInstanceOf(FilesBusyError);
    expect(lane.pending).toBe(0);
    held.release();
    expect(lane.inFlight).toBe(0);
  });

  it('rechaza una capacidad o un peso inválidos', async () => {
    expect(() => new WeightedSemaphore(0, { maxQueue: 1, waitTimeoutMs: 1 })).toThrow();
    const lane = new WeightedSemaphore(10, { maxQueue: 1, waitTimeoutMs: 10 });
    await expect(lane.acquire(-1)).rejects.toThrow();
  });
});
