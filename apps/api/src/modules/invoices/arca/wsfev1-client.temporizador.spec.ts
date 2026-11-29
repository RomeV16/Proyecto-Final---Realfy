/**
 * CP-2784: el temporizador del plazo total de una llamada a ARCA se limpia SIEMPRE cuando la llamada termina, por cualquier
 * camino. Con un `https.request` simulado que contesta (o falla) en el mismo instante, antes de que `request` devuelva, el
 * temporizador no puede quedar armado después: dispararía más tarde, durante otra suite del mismo worker, sobre un `req`
 * simulado que no tiene `destroy` (TypeError: req.destroy is not a function).
 */
import { Wsfev1Client } from './wsfev1-client';

const OK = `<?xml version="1.0"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>
<FECompUltimoAutorizadoResponse xmlns="http://ar.gov.afip.dif.FEV1/"><FECompUltimoAutorizadoResult><PtoVta>1</PtoVta><CbteTipo>1</CbteTipo><CbteNro>7</CbteNro></FECompUltimoAutorizadoResult></FECompUltimoAutorizadoResponse>
</soap:Body></soap:Envelope>`;

let mode: 'ok' | 'error' = 'ok';
const destroy = jest.fn();

jest.mock('https', () => ({
  request: jest.fn((_options: unknown, cb: (res: unknown) => void) => {
    // Contesta (o falla) ANTES de que `request` devuelva el req, como hacen los dobles de las demás suites.
    if (mode === 'ok') {
      cb({
        statusCode: 200,
        on: (event: string, handler: (arg?: Buffer) => void) => {
          if (event === 'data') handler(Buffer.from(OK));
          if (event === 'end') handler();
        },
      });
    }
    return {
      on: (event: string, handler: (arg?: Error) => void) => {
        if (event === 'error' && mode === 'error') handler(new Error('conexión rechazada'));
      },
      write: jest.fn(),
      end: jest.fn(),
      destroy,
    };
  }),
}));
jest.mock('http', () => ({ request: jest.fn() }));

const TA = { token: 't', sign: 's', expirationTime: new Date(Date.now() + 3_600_000) };
const URL = 'https://wswhomo.afip.gov.ar/wsfev1/service.asmx';

describe('CP-2784: el plazo total de WSFEv1 no deja temporizadores vivos', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    destroy.mockClear();
  });
  afterEach(() => jest.useRealTimers());

  it('tras una llamada que termina bien no queda ningún temporizador y pasado el plazo no se llama a destroy', async () => {
    mode = 'ok';
    await new Wsfev1Client().getLastVoucher(URL, '30000000023', TA, 1, 1).catch(() => undefined);
    expect(jest.getTimerCount()).toBe(0);
    jest.advanceTimersByTime(60 * 60_000);
    expect(destroy).not.toHaveBeenCalled();
  });

  it('tras una llamada que falla no queda ningún temporizador y pasado el plazo no se llama a destroy', async () => {
    mode = 'error';
    await expect(new Wsfev1Client().getLastVoucher(URL, '30000000023', TA, 1, 1)).rejects.toThrow('conexión rechazada');
    expect(jest.getTimerCount()).toBe(0);
    jest.advanceTimersByTime(60 * 60_000);
    expect(destroy).not.toHaveBeenCalled();
  });
});
