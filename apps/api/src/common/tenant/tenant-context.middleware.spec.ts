import type { Request, Response } from 'express';
import { TenantContextMiddleware } from './tenant-context.middleware';
import type { TenantContextService } from './tenant-context.service';

/**
 * M3 de la revisión del PR #284: la IP que va a la auditoría y al registro de accesos es la de confianza (`req.ip`,
 * que con `trust proxy` en 1 respeta solo el salto del proxy de la plataforma, el mismo criterio del limitador), nunca
 * el primer valor de `X-Forwarded-For`, que escribe el cliente. Validada como IP y con largo acotado.
 */
describe('CP-3401 — IP de confianza en el contexto del pedido', () => {
  const ipOf = (req: Partial<Request>): string | undefined => {
    let stored: string | undefined;
    const context = { setIpAddress: (ip: string) => (stored = ip) } as unknown as TenantContextService;
    new TenantContextMiddleware(context).use(req as Request, {} as Response, () => undefined);
    return stored;
  };

  it('usa req.ip e ignora el primer valor de X-Forwarded-For que manda el cliente', () => {
    expect(ipOf({ ip: '203.0.113.7', headers: { 'x-forwarded-for': '10.0.0.1, 203.0.113.7' } })).toBe('203.0.113.7');
    expect(ipOf({ ip: '::ffff:127.0.0.1', headers: {} })).toBe('::ffff:127.0.0.1');
  });

  it('lo que no es una IP o es demasiado largo no se guarda tal cual', () => {
    expect(ipOf({ ip: 'x'.repeat(5000), headers: { 'x-forwarded-for': 'x'.repeat(5000) } })).toBe('unknown');
    expect(ipOf({ ip: undefined, headers: { 'x-forwarded-for': '1.2.3.4' }, socket: { remoteAddress: '198.51.100.2' } as never })).toBe(
      '198.51.100.2',
    );
    expect(ipOf({ ip: 'no-es-ip', headers: {}, socket: {} as never })).toBe('unknown');
  });
});
