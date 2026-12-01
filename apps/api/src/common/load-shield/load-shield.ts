import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { LoadShieldConfig } from './load-shield.config';

/** La salud nunca se rechaza ni se corta: es lo que mira la plataforma para decidir si reinicia la réplica. */
const HEALTH_PATH = /^\/api\/health(?:\/|$)/;
const SAFE_METHODS = new Set(['GET', 'HEAD']);

type Rejection = 'SERVER_BUSY' | 'REQUEST_TIMEOUT';

const MESSAGES: Record<Rejection, string> = {
  SERVER_BUSY: 'El servidor está atendiendo muchos pedidos. Esperá unos segundos y volvé a intentar.',
  REQUEST_TIMEOUT: 'El pedido tardó demasiado en responder. Volvé a intentar en unos segundos.',
};

type Release = () => void;

interface Waiter {
  grant: () => void;
  reject: () => void;
  timer: NodeJS.Timeout;
}

/**
 * Límite de concurrencia con cola acotada y tiempo máximo por lectura.
 *
 * - Hasta `maxConcurrent` pedidos corren a la vez; los demás esperan en una cola de `maxQueued` lugares, como mucho
 *   `queueWaitMs`. Con la cola llena o la espera vencida el pedido ni empieza: 503 `SERVER_BUSY` con `Retry-After`.
 *   Rechazar antes de empezar es seguro también para las escrituras.
 * - Una lectura (GET/HEAD) que no respondió a los `requestTimeoutMs` recibe 503 `REQUEST_TIMEOUT`. El corte es sobre
 *   la respuesta: el trabajo no se mata, así que ninguna transacción queda a medias. Por eso las escrituras
 *   (cobros, caja, comprobantes) no se cortan nunca: un 503 sobre algo que después se confirma engañaría al cliente.
 */
export class LoadShield {
  private readonly logger = new Logger(LoadShield.name);
  private active = 0;
  private readonly queue: Waiter[] = [];
  readonly config: LoadShieldConfig;

  constructor(config: LoadShieldConfig) {
    this.config = config;
  }

  get inFlight(): number {
    return this.active;
  }

  get queued(): number {
    return this.queue.length;
  }

  /** Pide un lugar. Resuelve con la función que lo devuelve, o con `null` si hay que rechazar el pedido. */
  acquire(): Promise<Release | null> {
    const { maxConcurrent, maxQueued, queueWaitMs } = this.config;
    if (maxConcurrent === 0) return Promise.resolve(() => undefined);
    if (this.active < maxConcurrent) return Promise.resolve(this.take());
    if (this.queue.length >= maxQueued) return Promise.resolve(null);
    return new Promise((resolve) => {
      const waiter: Waiter = {
        grant: () => {
          clearTimeout(waiter.timer);
          resolve(this.take());
        },
        reject: () => {
          this.remove(waiter);
          resolve(null);
        },
        timer: setTimeout(() => waiter.reject(), queueWaitMs),
      };
      waiter.timer.unref();
      this.queue.push(waiter);
    });
  }

  private take(): Release {
    this.active += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active -= 1;
      this.queue.shift()?.grant();
    };
  }

  private remove(waiter: Waiter): void {
    const at = this.queue.indexOf(waiter);
    if (at >= 0) this.queue.splice(at, 1);
  }

  /** Responde el rechazo con el mismo envoltorio que el filtro global de errores. */
  respond(req: Request, res: Response, code: Rejection): void {
    if (res.headersSent || res.writableEnded) return;
    const incoming = res.getHeader('x-request-id');
    res.setHeader('Retry-After', String(this.config.retryAfterSeconds));
    res.status(503).json({
      statusCode: 503,
      message: MESSAGES[code],
      error: code,
      errorCode: code,
      correlationId: typeof incoming === 'string' ? incoming : randomUUID(),
      timestamp: new Date().toISOString(),
      retryAfterSeconds: this.config.retryAfterSeconds,
    });
    this.logger.warn(`${code} ${req.method} ${req.originalUrl.split('?')[0]} (en curso ${this.active}, en cola ${this.queue.length})`);
  }
}

/** Después de cortar, lo que el trabajo siga escribiendo en la respuesta se ignora en lugar de romper con un error. */
function silence(res: Response): void {
  const noop = () => res;
  for (const method of ['json', 'send', 'end', 'status', 'setHeader', 'set', 'header', 'write', 'redirect', 'sendFile', 'download'] as const) {
    (res as unknown as Record<string, unknown>)[method] = noop;
  }
}

@Injectable()
export class LoadShieldMiddleware implements NestMiddleware {
  constructor(private readonly shield: LoadShield) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const path = req.originalUrl.split('?')[0];
    if (HEALTH_PATH.test(path)) return next();

    const pending = this.shield.acquire();
    let release: Release | null = null;
    let closed = false;
    // El cliente cortó: si todavía esperaba, el lugar se devuelve apenas llegue.
    res.once('close', () => {
      closed = true;
      if (release) release();
      else void pending.then((fn) => fn?.());
    });

    void pending.then((fn) => {
      if (closed) return;
      if (!fn) return this.shield.respond(req, res, 'SERVER_BUSY');
      release = fn;
      this.armTimeout(req, res);
      next();
    });
  }

  private armTimeout(req: Request, res: Response): void {
    const { requestTimeoutMs } = this.shield.config;
    if (requestTimeoutMs === 0 || !SAFE_METHODS.has(req.method)) return;
    const timer = setTimeout(() => {
      if (res.headersSent || res.writableEnded) return;
      this.shield.respond(req, res, 'REQUEST_TIMEOUT');
      silence(res);
    }, requestTimeoutMs);
    timer.unref();
    res.once('close', () => clearTimeout(timer));
  }
}
