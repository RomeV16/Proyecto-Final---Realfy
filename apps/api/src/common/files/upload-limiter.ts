import { HttpException, HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';

/**
 * Límite de PDF que se pueden guardar por minuto (ADR-0024; N4 de la segunda pasada del revisor del PR #284). Cada PDF
 * ocupa un hilo de revisión hasta 5 s; sin un límite, un solo usuario puede tener los hilos ocupados y dejar a toda la
 * plataforma recibiendo 503. Se cuenta por usuario (o persona del portal) y por inmobiliaria, en una ventana deslizante
 * en memoria: el límite es por proceso, que alcanza con una sola réplica de la API.
 *
 * Un pedido rechazado no consume cupo. Las claves vencidas se descartan para que la memoria no crezca.
 */
export interface UploadLimits {
  perActor: number;
  perTenant: number;
  /** PDF por minuto y por inmobiliaria que llegan por correo de remitentes externos: cupo aparte del personal. */
  perMail?: number;
  windowMs: number;
  /** Claves que se guardan antes de barrer las vencidas. */
  maxKeys?: number;
  /** Solo desarrollo y pruebas (`RATE_LIMIT_DISABLED=1`, como el limitador de pedidos). */
  disabled?: boolean;
}

/** Clave del remitente externo del correo. */
export const MAIL_ACTOR = 'mail';

export const UPLOAD_LIMITS = Symbol('UPLOAD_LIMITS');

const DEFAULT_LIMITS: UploadLimits = { perActor: 20, perTenant: 60, perMail: 20, windowMs: 60_000, maxKeys: 10_000 };

export const limitsFromEnv = (env: Record<string, string | undefined>): UploadLimits => ({
  ...DEFAULT_LIMITS,
  disabled: env.RATE_LIMIT_DISABLED === '1',
});

export class UploadRateLimitedError extends HttpException {
  constructor(readonly retryAfterSeconds: number) {
    super(
      {
        error: 'PDF_UPLOAD_RATE_LIMITED', params: { seconds: retryAfterSeconds },
        retryAfterSeconds,
        message: `Se subieron demasiados PDF en poco tiempo. Probá de nuevo en ${retryAfterSeconds} s.`,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
    this.name = 'UploadRateLimitedError';
  }
}

@Injectable()
export class PdfUploadLimiter {
  private readonly limits: Required<UploadLimits>;
  private readonly windows = new Map<string, number[]>();
  private lastSweep = Number.NEGATIVE_INFINITY;

  constructor(@Optional() @Inject(UPLOAD_LIMITS) limits: UploadLimits = limitsFromEnv(process.env)) {
    this.limits = { maxKeys: 10_000, disabled: false, perMail: 20, ...limits } as Required<UploadLimits>;
  }

  get size(): number {
    return this.windows.size;
  }

  /** Cuenta un PDF de `actor` en la inmobiliaria; lanza `UploadRateLimitedError` (429) si pasa algún tope. */
  take(tenantId: string, actor: string, now: number = Date.now()): void {
    if (this.limits.disabled) return;
    // El remitente externo del correo no tiene usuario: tiene un cupo propio por inmobiliaria y no descuenta del personal.
    const keys: Array<[string, number]> =
      actor === MAIL_ACTOR
        ? [[`m:${tenantId}`, this.limits.perMail ?? DEFAULT_LIMITS.perMail!]]
        : [
            [`a:${tenantId}:${actor}`, this.limits.perActor],
            [`t:${tenantId}`, this.limits.perTenant],
          ];
    const since = now - this.limits.windowMs;
    let wait = 0;
    for (const [key, limit] of keys) {
      const recent = this.recent(key, since);
      if (recent.length >= limit) wait = Math.max(wait, recent[0] + this.limits.windowMs - now);
    }
    if (wait > 0) throw new UploadRateLimitedError(Math.max(1, Math.ceil(wait / 1000)));
    // Pasado el umbral, se barren las vencidas, a lo sumo una vez por ventana (las vivas son los usuarios del minuto).
    if (this.windows.size + keys.length > this.limits.maxKeys && now - this.lastSweep >= this.limits.windowMs) {
      this.lastSweep = now;
      this.sweep(since);
    }
    for (const [key] of keys) {
      const list = this.windows.get(key) ?? [];
      list.push(now);
      this.windows.set(key, list);
    }
  }

  /** Las marcas dentro de la ventana; las viejas se descartan (cada lista tiene a lo sumo el tope). */
  private recent(key: string, since: number): number[] {
    const list = this.windows.get(key);
    if (!list) return [];
    let drop = 0;
    while (drop < list.length && list[drop] <= since) drop++;
    if (drop > 0) list.splice(0, drop);
    if (list.length === 0) this.windows.delete(key);
    return list;
  }

  private sweep(since: number): void {
    for (const [key, list] of this.windows) if (list.length === 0 || list[list.length - 1] <= since) this.windows.delete(key);
  }
}
