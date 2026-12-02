import { HttpStatus } from '@nestjs/common';
import { PdfUploadLimiter, UploadRateLimitedError, limitsFromEnv } from './upload-limiter';

const MINUTE = 60_000;

describe('CP-3411 — límite de PDF por minuto, por usuario y por inmobiliaria (N4)', () => {
  it('un usuario pasa su tope en la ventana: 429 reintentable con los segundos que faltan; al pasar la ventana, vuelve a poder', () => {
    const limiter = new PdfUploadLimiter({ perActor: 3, perTenant: 100, windowMs: MINUTE });
    const t0 = 1_000_000;
    for (let i = 0; i < 3; i++) limiter.take('t1', 'u1', t0 + i * 1000);
    let error: unknown;
    try {
      limiter.take('t1', 'u1', t0 + 10_000);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(UploadRateLimitedError);
    expect((error as UploadRateLimitedError).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect((error as UploadRateLimitedError).getResponse()).toMatchObject({ error: 'PDF_UPLOAD_RATE_LIMITED', retryAfterSeconds: 50 });
    expect(() => limiter.take('t1', 'u1', t0 + MINUTE + 1)).not.toThrow();
  });

  it('otro usuario de la misma inmobiliaria tiene su propio tope, pero la inmobiliaria entera tiene uno común', () => {
    const limiter = new PdfUploadLimiter({ perActor: 2, perTenant: 3, windowMs: MINUTE });
    limiter.take('t1', 'u1', 0);
    limiter.take('t1', 'u1', 1);
    expect(() => limiter.take('t1', 'u1', 2)).toThrow(UploadRateLimitedError);
    limiter.take('t1', 'u2', 3);
    expect(() => limiter.take('t1', 'u3', 4)).toThrow(UploadRateLimitedError);
    // Otra inmobiliaria no se ve afectada.
    expect(() => limiter.take('t2', 'u1', 5)).not.toThrow();
  });

  it('un pedido rechazado no consume cupo', () => {
    const limiter = new PdfUploadLimiter({ perActor: 1, perTenant: 1, windowMs: MINUTE });
    limiter.take('t1', 'u1', 0);
    for (let i = 1; i < 50; i++) expect(() => limiter.take('t1', 'u1', i)).toThrow(UploadRateLimitedError);
    expect(() => limiter.take('t1', 'u1', MINUTE)).not.toThrow();
  });

  it('la memoria es acotada: las claves vivas son los usuarios del último minuto y las vencidas se descartan', () => {
    const limiter = new PdfUploadLimiter({ perActor: 5, perTenant: 1_000_000, windowMs: MINUTE, maxKeys: 100 });
    for (let i = 0; i < 1000; i++) limiter.take('t1', `u${i}`, i);
    expect(limiter.size).toBe(1001);
    for (let i = 0; i < 10; i++) limiter.take('t1', `v${i}`, 10 * MINUTE + i);
    expect(limiter.size).toBe(11);
  });

  it('desactivado (desarrollo y pruebas con RATE_LIMIT_DISABLED=1), no limita', () => {
    const limiter = new PdfUploadLimiter({ perActor: 1, perTenant: 1, windowMs: MINUTE, disabled: true });
    for (let i = 0; i < 10; i++) limiter.take('t1', 'u1', i);
    expect(limitsFromEnv({ RATE_LIMIT_DISABLED: '1' })).toMatchObject({ disabled: true, perActor: 20, perTenant: 60 });
    expect(limitsFromEnv({}).disabled).toBe(false);
  });
});

describe('CP-4004 — el cupo de PDF del correo externo es aparte del del personal (H2)', () => {
  it('el correo agotado no descuenta del personal ni al revés, y tiene su propio tope por inmobiliaria', () => {
    const limiter = new PdfUploadLimiter({ perActor: 2, perTenant: 2, perMail: 3, windowMs: MINUTE });
    for (let i = 0; i < 3; i++) limiter.take('t1', 'mail', i);
    expect(() => limiter.take('t1', 'mail', 4)).toThrow(UploadRateLimitedError);
    // El personal de la misma inmobiliaria sigue subiendo.
    expect(() => limiter.take('t1', 'staff:u1', 5)).not.toThrow();
    expect(() => limiter.take('t1', 'staff:u2', 6)).not.toThrow();
    expect(() => limiter.take('t1', 'staff:u3', 7)).toThrow(UploadRateLimitedError);
    // Otra inmobiliaria tiene su propio cupo de correo.
    expect(() => limiter.take('t2', 'mail', 8)).not.toThrow();
    // Y las subidas del personal al tope tampoco bloquean el correo.
    const other = new PdfUploadLimiter({ perActor: 1, perTenant: 1, perMail: 3, windowMs: MINUTE });
    other.take('t1', 'staff:u1', 0);
    expect(() => other.take('t1', 'mail', 1)).not.toThrow();
  });
});
