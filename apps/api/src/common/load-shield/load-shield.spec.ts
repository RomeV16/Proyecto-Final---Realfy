import express from 'express';
import request from 'supertest';
import { LOAD_SHIELD_DEFAULTS, LoadShieldConfig, loadShieldConfig } from './load-shield.config';
import { LoadShield, LoadShieldMiddleware } from './load-shield';

const config = (over: Partial<LoadShieldConfig> = {}): LoadShieldConfig => ({
  ...LOAD_SHIELD_DEFAULTS,
  ...over,
});

/** Aplicación mínima: `/api/lento` espera a que la prueba lo libere, `/api/health` y `/api/rapido` responden al instante. */
function buildApp(shield: LoadShield) {
  const app = express();
  const gates: Array<() => void> = [];
  const late: Array<() => void> = [];
  const middleware = new LoadShieldMiddleware(shield);
  app.use((req, res, next) => middleware.use(req, res, next));
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.get('/api/rapido', (_req, res) => res.json({ ok: true }));
  app.get('/api/lento', (_req, res) => {
    gates.push(() => res.json({ ok: true }));
  });
  app.post('/api/escritura', (_req, res) => {
    gates.push(() => res.status(201).json({ saved: true }));
  });
  app.get('/api/tarde', (_req, res) => {
    // Escribe después del corte: no debe romper el proceso.
    late.push(() => {
      res.json({ late: true });
    });
  });
  return { app, gates, late };
}

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('loadShieldConfig (CP-4110)', () => {
  it('sin variables usa los valores por defecto', () => {
    expect(loadShieldConfig({})).toEqual(LOAD_SHIELD_DEFAULTS);
  });

  it('lee cada variable y acepta 0 para apagar', () => {
    expect(
      loadShieldConfig({
        MAX_CONCURRENT_REQUESTS: '10',
        MAX_QUEUED_REQUESTS: '0',
        QUEUE_WAIT_MS: '1500',
        REQUEST_TIMEOUT_MS: '0',
        RETRY_AFTER_SECONDS: '9',
      }),
    ).toEqual({ maxConcurrent: 10, maxQueued: 0, queueWaitMs: 1500, requestTimeoutMs: 0, retryAfterSeconds: 9 });
  });

  it.each(['abc', '-1', '1.5', '10s'])('un valor inválido (%s) no arranca la API', (raw) => {
    expect(() => loadShieldConfig({ REQUEST_TIMEOUT_MS: raw })).toThrow('REQUEST_TIMEOUT_MS');
  });
});

describe('LoadShield: concurrencia y cola', () => {
  it('CP-4111 — da lugar hasta el máximo, encola hasta el tope y rechaza el resto', async () => {
    const shield = new LoadShield(config({ maxConcurrent: 2, maxQueued: 1, queueWaitMs: 5_000 }));
    const a = await shield.acquire();
    const b = await shield.acquire();
    expect(shield.inFlight).toBe(2);
    const queued = shield.acquire();
    expect(shield.queued).toBe(1);
    expect(await shield.acquire()).toBeNull();
    a!();
    const c = await queued;
    expect(c).not.toBeNull();
    expect(shield.queued).toBe(0);
    expect(shield.inFlight).toBe(2);
    b!();
    c!();
    expect(shield.inFlight).toBe(0);
  });

  it('CP-4112 — la espera en la cola vence y el pedido se rechaza sin ocupar lugar', async () => {
    const shield = new LoadShield(config({ maxConcurrent: 1, maxQueued: 5, queueWaitMs: 20 }));
    const a = await shield.acquire();
    expect(await shield.acquire()).toBeNull();
    expect(shield.queued).toBe(0);
    a!();
    expect(shield.inFlight).toBe(0);
  });

  it('CP-4113 — devolver un lugar dos veces no cuenta dos veces', async () => {
    const shield = new LoadShield(config({ maxConcurrent: 1 }));
    const a = await shield.acquire();
    a!();
    a!();
    expect(shield.inFlight).toBe(0);
    expect(await shield.acquire()).not.toBeNull();
  });

  it('con maxConcurrent 0 no hay límite', async () => {
    const shield = new LoadShield(config({ maxConcurrent: 0 }));
    for (let i = 0; i < 100; i++) expect(await shield.acquire()).not.toBeNull();
    expect(shield.inFlight).toBe(0);
  });
});

describe('LoadShieldMiddleware (HTTP)', () => {
  it('CP-4114 — con la cola llena responde 503 SERVER_BUSY con Retry-After y el envoltorio de error', async () => {
    const shield = new LoadShield(config({ maxConcurrent: 1, maxQueued: 0, retryAfterSeconds: 7 }));
    const { app, gates } = buildApp(shield);
    const first = request(app).get('/api/lento').then((r) => r);
    await tick(30);
    const res = await request(app).get('/api/rapido');
    expect(res.status).toBe(503);
    expect(res.headers['retry-after']).toBe('7');
    expect(res.body).toMatchObject({ statusCode: 503, error: 'SERVER_BUSY', errorCode: 'SERVER_BUSY', retryAfterSeconds: 7 });
    expect(typeof res.body.correlationId).toBe('string');
    gates.shift()!();
    expect((await first).status).toBe(200);
    expect((await request(app).get('/api/rapido')).status).toBe(200);
  });

  it('CP-4115 — un pedido en cola entra cuando se libera un lugar', async () => {
    const shield = new LoadShield(config({ maxConcurrent: 1, maxQueued: 2, queueWaitMs: 5_000 }));
    const { app, gates } = buildApp(shield);
    const first = request(app).get('/api/lento').then((r) => r);
    await tick(30);
    const second = request(app).get('/api/rapido').then((r) => r);
    await tick(30);
    expect(shield.queued).toBe(1);
    gates.shift()!();
    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);
    expect(shield.inFlight).toBe(0);
  });

  it('CP-4116 — la salud pasa siempre, aun con todo ocupado y la cola llena', async () => {
    const shield = new LoadShield(config({ maxConcurrent: 1, maxQueued: 0 }));
    const { app, gates } = buildApp(shield);
    const first = request(app).get('/api/lento').then((r) => r);
    await tick(30);
    expect((await request(app).get('/api/rapido')).status).toBe(503);
    for (const url of ['/api/health', '/api/health?x=1']) expect((await request(app).get(url)).status).toBe(200);
    gates.shift()!();
    await first;
  });

  it('CP-4117 — un cliente que corta mientras esperaba devuelve su lugar', async () => {
    const shield = new LoadShield(config({ maxConcurrent: 1, maxQueued: 2, queueWaitMs: 5_000 }));
    const { app, gates } = buildApp(shield);
    const first = request(app).get('/api/lento').then((r) => r);
    await tick(30);
    const abandoned = request(app).get('/api/rapido');
    abandoned.end(() => undefined);
    await tick(30);
    abandoned.abort();
    await tick(30);
    gates.shift()!();
    await first;
    await tick(30);
    expect(shield.inFlight).toBe(0);
    expect(shield.queued).toBe(0);
  });
});

describe('LoadShieldMiddleware: tiempo máximo', () => {
  it('CP-4118 — una lectura lenta responde 503 REQUEST_TIMEOUT con Retry-After', async () => {
    const shield = new LoadShield(config({ requestTimeoutMs: 40, retryAfterSeconds: 3 }));
    const { app, gates } = buildApp(shield);
    const res = await request(app).get('/api/lento');
    expect(res.status).toBe(503);
    expect(res.headers['retry-after']).toBe('3');
    expect(res.body).toMatchObject({ error: 'REQUEST_TIMEOUT', errorCode: 'REQUEST_TIMEOUT' });
    gates.shift()!();
  });

  it('CP-4119 — lo que el trabajo escribe después del corte se ignora y no rompe nada', async () => {
    const shield = new LoadShield(config({ requestTimeoutMs: 30 }));
    const { app, late } = buildApp(shield);
    const res = await request(app).get('/api/tarde');
    expect(res.status).toBe(503);
    expect(() => late.shift()!()).not.toThrow();
    expect(shield.inFlight).toBe(0);
  });

  it('CP-4120 — una escritura no se corta: termina y responde lo que confirmó', async () => {
    const shield = new LoadShield(config({ requestTimeoutMs: 30 }));
    const { app, gates } = buildApp(shield);
    const pending = request(app).post('/api/escritura').then((r) => r);
    await tick(120);
    gates.shift()!();
    const res = await pending;
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ saved: true });
  });

  it('CP-4121 — una lectura rápida no recibe el corte, y la salud tampoco tiene tope', async () => {
    const shield = new LoadShield(config({ requestTimeoutMs: 200 }));
    const { app } = buildApp(shield);
    expect((await request(app).get('/api/rapido')).status).toBe(200);
    await tick(250);
    expect(shield.inFlight).toBe(0);
  });
});
