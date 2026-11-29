/**
 * CP-2641: plazo TOTAL de la llamada a ARCA. Un servidor que acepta la conexión y no contesta (o gotea bytes sin terminar)
 * no deja la llamada abierta para siempre: pasado el plazo se corta y el resultado es desconocido (se concilia).
 */
import { Wsfev1Client } from './wsfev1-client';

const handlers: Record<string, (arg?: unknown) => void> = {};
let destroyed: Error | undefined;

jest.mock('https', () => ({
  request: jest.fn(() => ({
    on: (event: string, handler: (arg?: unknown) => void) => {
      handlers[event] = handler;
    },
    write: jest.fn(),
    end: jest.fn(),
    destroy: (err: Error) => {
      destroyed = err;
      handlers['error']?.(err);
    },
  })),
}));
jest.mock('http', () => ({ request: jest.fn() }));

const TA = { token: 't', sign: 's', expirationTime: new Date(Date.now() + 3_600_000) };

describe('CP-2641: plazo total de la llamada a WSFEv1', () => {
  const previous = process.env['ARCA_HTTP_TOTAL_MS'];
  afterEach(() => {
    if (previous === undefined) delete process.env['ARCA_HTTP_TOTAL_MS'];
    else process.env['ARCA_HTTP_TOTAL_MS'] = previous;
    destroyed = undefined;
  });

  it('una llamada que nunca responde se corta en el plazo total y no queda abierta', async () => {
    process.env['ARCA_HTTP_TOTAL_MS'] = '50';
    const started = Date.now();
    await expect(new Wsfev1Client().getLastVoucher('https://wswhomo.afip.gov.ar/wsfev1/service.asmx', '30000000023', TA, 1, 1)).rejects.toThrow(
      /total deadline exceeded/,
    );
    expect(Date.now() - started).toBeLessThan(2000);
    expect(destroyed?.message).toMatch(/WSFEv1 total deadline/);
  });
});
