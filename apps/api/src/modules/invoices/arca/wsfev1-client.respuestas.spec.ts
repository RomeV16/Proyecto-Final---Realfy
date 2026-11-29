/**
 * Cómo se interpretan las respuestas de ARCA. Una respuesta que no tiene la forma esperada es SIEMPRE un resultado
 * desconocido (se reintenta y se concilia); "no existe" es únicamente el código 602 explícito; y un comprobante
 * recuperado trae todos los campos validados, con las fechas como fechas.
 */
import { Wsfev1Client } from './wsfev1-client';

let response = '';
let status = 200;

jest.mock('https', () => ({
  request: jest.fn((_options: unknown, cb: (res: unknown) => void) => {
    cb({
      statusCode: status,
      on: jest.fn().mockImplementation((event: string, handler: (arg?: Buffer) => void) => {
        if (event === 'data') handler(Buffer.from(response));
        if (event === 'end') handler();
      }),
    });
    return { on: jest.fn(), write: jest.fn(), end: jest.fn(), destroy: jest.fn() };
  }),
}));
jest.mock('http', () => ({ request: jest.fn() }));

const TA = { token: 't', sign: 's', expirationTime: new Date(Date.now() + 3_600_000) };
const URL_HOMO = 'https://wswhomo.afip.gov.ar/wsfev1/service.asmx';
const CUIT = '30000000023';

const envelope = (body: string) =>
  `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soap:Body>${body}</soap:Body></soap:Envelope>`;

/** `FECompConsultar` de un comprobante de servicios, con los elementos en el orden en que los devuelve ARCA: el vencimiento de pago va ANTES del del CAE. */
const consulta = (overrides: Record<string, string> = {}) => {
  const f = {
    Concepto: '2',
    DocTipo: '80',
    DocNro: '30000000015',
    CbteDesde: '7',
    CbteHasta: '7',
    CbteFch: '20261129',
    ImpTotal: '1210.00',
    ImpTotConc: '0.00',
    ImpNeto: '1000.00',
    ImpOpEx: '0.00',
    ImpTrib: '0.00',
    ImpIVA: '210.00',
    FchServDesde: '20261101',
    FchServHasta: '20261130',
    FchVtoPago: '20261130',
    MonId: 'PES',
    MonCotiz: '1.000000',
    Resultado: 'A',
    CodAutorizacion: '70000000000007',
    EmisionTipo: 'CAE',
    FchVto: '20261209',
    FchProceso: '20261129120000',
    PtoVta: '1',
    CbteTipo: '1',
    ...overrides,
  };
  const inner = Object.entries(f)
    .map(([k, v]) => (v === '' ? `<${k} />` : `<${k}>${v}</${k}>`))
    .join('');
  return envelope(`<FECompConsultarResponse xmlns="http://ar.gov.afip.dif.FEV1/"><FECompConsultarResult><ResultGet>${inner}</ResultGet></FECompConsultarResult></FECompConsultarResponse>`);
};

const errores = (code: string, msg = 'x') =>
  envelope(`<FECompConsultarResponse xmlns="http://ar.gov.afip.dif.FEV1/"><FECompConsultarResult><Errors><Err><Code>${code}</Code><Msg>${msg}</Msg></Err></Errors></FECompConsultarResult></FECompConsultarResponse>`);

describe('CP-2300: FECompConsultar: respuestas reales', () => {
  const client = new Wsfev1Client();
  const get = () => client.getVoucher(URL_HOMO, CUIT, TA, 1, 1, 7);
  beforeEach(() => {
    status = 200;
  });

  it('un comprobante de servicios: el vencimiento del CAE no se confunde con el de pago y todo viene validado', async () => {
    response = consulta();
    const found = await get();
    expect(found).toMatchObject({
      CAE: '70000000000007',
      CAEFchVto: '2026-12-09',
      CbteFch: '2026-11-29',
      CbteDesde: 7,
      PtoVta: 1,
      CbteTipo: 1,
      DocTipo: 80,
      DocNro: '30000000015',
      ImpTotal: '1210.00',
      MonId: 'PES',
    });
  });

  it('con el vencimiento de pago vacío tampoco se contamina el del CAE', async () => {
    response = consulta({ FchVtoPago: '' });
    expect((await get())?.CAEFchVto).toBe('2026-12-09');
  });

  it('un comprobante de productos (sin fechas de servicio) también se lee', async () => {
    response = consulta({ Concepto: '1', FchServDesde: '', FchServHasta: '', FchVtoPago: '' });
    expect((await get())?.CAEFchVto).toBe('2026-12-09');
  });

  it('solo el código 602 explícito es "no existe"', async () => {
    response = errores('602', 'No existen datos en nuestros registros');
    await expect(get()).resolves.toBeNull();
  });

  it.each([
    ['una página de mantenimiento con 200', '<html><body><h1>Servicio en mantenimiento</h1><br></body></html>'],
    ['un 200 vacío', ''],
    ['un sobre sin resultado', envelope('<FECompConsultarResponse xmlns="http://ar.gov.afip.dif.FEV1/" />')],
    ['un resultado sin comprobante ni errores', envelope('<FECompConsultarResponse><FECompConsultarResult /></FECompConsultarResponse>')],
    ['una fecha del CAE que no es fecha', consulta({ FchVto: '2026123x' })],
    ['una fecha del CAE inexistente', consulta({ FchVto: '20261340' })],
    ['un CAE que no son 14 dígitos', consulta({ CodAutorizacion: 'abc' })],
    ['otro número', consulta({ CbteDesde: '8' })],
    ['otro punto de venta', consulta({ PtoVta: '2' })],
    ['un importe que no es número', consulta({ ImpTotal: 'mucho' })],
    ['un comprobante no autorizado', consulta({ Resultado: 'R' })],
    ['un error interno de ARCA (500)', errores('500', 'Error interno de aplicación')],
    ['un error de base de datos de ARCA (501)', errores('501', 'Error interno de base de datos')],
    ['un SOAP Fault', envelope('<soap:Fault><faultcode>soap:Server</faultcode><faultstring>boom</faultstring></soap:Fault>')],
  ])('%s es un resultado desconocido y no "no existe"', async (_name, body) => {
    response = body;
    await expect(get()).rejects.toMatchObject({ arcaUnknown: true });
  });

  it('un HTTP 500 con SOAP Fault es un resultado desconocido', async () => {
    status = 500;
    response = envelope('<soap:Fault><faultcode>soap:Client</faultcode><faultstring>pedido mal armado</faultstring></soap:Fault>');
    await expect(get()).rejects.toMatchObject({ arcaUnknown: true });
  });

  it('otro error de ARCA (token) es un rechazo con su código y no un "no existe"', async () => {
    response = errores('600', 'Validación de token');
    await expect(get()).rejects.toMatchObject({ afipCode: '600', afipRejected: true });
  });
});

describe('CP-2520: B5 a B7 y alícuotas de la consulta', () => {
  const client = new Wsfev1Client();
  const get = () => client.getVoucher(URL_HOMO, CUIT, TA, 1, 1, 7);
  beforeEach(() => {
    status = 200;
  });
  const errs = (...codes: string[]) =>
    envelope(
      `<FECompConsultarResponse><FECompConsultarResult><Errors>${codes.map((c) => `<Err><Code>${c}</Code><Msg>x</Msg></Err>`).join('')}</Errors></FECompConsultarResult></FECompConsultarResponse>`,
    );

  it('B5: un 602 junto con otro error no es "no existe"', async () => {
    response = errs('602', '600');
    await expect(get()).rejects.toMatchObject({ arcaUnknown: true });
    response = errs('600', '602');
    await expect(get()).rejects.toMatchObject({ arcaUnknown: true });
    response = errs('602');
    await expect(get()).resolves.toBeNull();
  });

  it('B6: una respuesta con DOCTYPE o entidades se rechaza como desconocida y no fabrica un 602', async () => {
    response = `<?xml version="1.0"?><!DOCTYPE r [<!ENTITY x "602">]>${errs('&x;')}`;
    await expect(get()).rejects.toMatchObject({ arcaUnknown: true });
    response = `<!DOCTYPE lolz [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]>${errs('&b;')}`;
    await expect(get()).rejects.toMatchObject({ arcaUnknown: true });
  });

  const emit = () => client.createVoucher(URL_HOMO, CUIT, TA, { PtoVta: 1, CbteTipo: 1, Concepto: 1, DocTipo: 80, DocNro: 30000000015, CbteDesde: 7, CbteHasta: 7, CbteFch: 20261129, ImpTotal: 1210, ImpNeto: 1000, ImpIVA: 210, MonId: 'PES', MonCotiz: 1 });

  it('B7: un resultado aprobado con un bloque de errores adjunto es desconocido, no un rechazo', async () => {
    response = envelope(
      '<FECAESolicitarResponse><FECAESolicitarResult><FeDetResp><FECAEDetResponse><CbteDesde>7</CbteDesde><Resultado>A</Resultado><CAE>70000000000007</CAE><CAEFchVto>20261209</CAEFchVto></FECAEDetResponse></FeDetResp><Errors><Err><Code>10015</Code><Msg>x</Msg></Err></Errors></FECAESolicitarResult></FECAESolicitarResponse>',
    );
    const err = await emit().catch((e) => e);
    expect(err.arcaUnknown).toBe(true);
    expect(err.afipRejected).toBeUndefined();
  });

  it('M7: la consulta devuelve las alícuotas del comprobante cuando vienen', async () => {
    response = consulta().replace('</ResultGet>', '<Iva><AlicIva><Id>5</Id><BaseImp>1000.00</BaseImp><Importe>210.00</Importe></AlicIva></Iva></ResultGet>');
    expect((await get())?.Iva).toEqual([{ Id: 5, BaseImp: '1000.00', Importe: '210.00' }]);
    response = consulta();
    expect((await get())?.Iva).toBeUndefined();
    response = consulta().replace('</ResultGet>', '<Iva><AlicIva><Id>5</Id><BaseImp>mucho</BaseImp><Importe>210.00</Importe></AlicIva></Iva></ResultGet>');
    await expect(get()).rejects.toMatchObject({ arcaUnknown: true });
  });
});

describe('CP-2300: último número y CAE', () => {
  const client = new Wsfev1Client();
  beforeEach(() => {
    status = 200;
  });

  it('el último número es un entero; una página de mantenimiento no es "0"', async () => {
    response = envelope('<FECompUltimoAutorizadoResponse><FECompUltimoAutorizadoResult><PtoVta>1</PtoVta><CbteTipo>1</CbteTipo><CbteNro>41</CbteNro></FECompUltimoAutorizadoResult></FECompUltimoAutorizadoResponse>');
    await expect(client.getLastVoucher(URL_HOMO, CUIT, TA, 1, 1)).resolves.toBe(41);
    response = '<html><body>mantenimiento</body></html>';
    await expect(client.getLastVoucher(URL_HOMO, CUIT, TA, 1, 1)).rejects.toMatchObject({ arcaUnknown: true });
    response = envelope('<FECompUltimoAutorizadoResponse><FECompUltimoAutorizadoResult /></FECompUltimoAutorizadoResponse>');
    await expect(client.getLastVoucher(URL_HOMO, CUIT, TA, 1, 1)).rejects.toMatchObject({ arcaUnknown: true });
  });

  const emit = () => client.createVoucher(URL_HOMO, CUIT, TA, { PtoVta: 1, CbteTipo: 1, Concepto: 1, DocTipo: 80, DocNro: 30000000015, CbteDesde: 7, CbteHasta: 7, CbteFch: 20261129, ImpTotal: 1210, ImpNeto: 1000, ImpIVA: 210, MonId: 'PES', MonCotiz: 1 });
  const solicitud = (det: string) =>
    envelope(`<FECAESolicitarResponse><FECAESolicitarResult><FeCabResp><PtoVta>1</PtoVta><CbteTipo>1</CbteTipo></FeCabResp><FeDetResp><FECAEDetResponse>${det}</FECAEDetResponse></FeDetResp></FECAESolicitarResult></FECAESolicitarResponse>`);

  it('un CAE bien formado se devuelve con su vencimiento como fecha', async () => {
    response = solicitud('<CbteDesde>7</CbteDesde><CbteHasta>7</CbteHasta><Resultado>A</Resultado><CAE>70000000000007</CAE><CAEFchVto>20261209</CAEFchVto>');
    await expect(emit()).resolves.toEqual({ CAE: '70000000000007', CAEFchVto: '2026-12-09' });
  });

  it.each([
    ['sin CAE', '<Resultado>A</Resultado>'],
    ['con un vencimiento que no es fecha', '<Resultado>A</Resultado><CAE>70000000000007</CAE><CAEFchVto>mañana</CAEFchVto>'],
    ['con otro número', '<CbteDesde>9</CbteDesde><Resultado>A</Resultado><CAE>70000000000007</CAE><CAEFchVto>20261209</CAEFchVto>'],
  ])('una respuesta autorizada %s es un resultado desconocido', async (_name, det) => {
    response = solicitud(det);
    await expect(emit()).rejects.toMatchObject({ arcaUnknown: true });
  });

  it('una página de mantenimiento al emitir es un resultado desconocido', async () => {
    response = '<html>mantenimiento</html>';
    await expect(emit()).rejects.toMatchObject({ arcaUnknown: true });
  });

  it('un rechazo con observaciones es definitivo y un 10016 se marca como número ya usado', async () => {
    response = solicitud('<Resultado>R</Resultado><Observaciones><Obs><Code>10015</Code><Msg>x</Msg></Obs></Observaciones>');
    await expect(emit()).rejects.toMatchObject({ afipRejected: true, afipCode: '10015' });
    response = solicitud('<Resultado>R</Resultado><Observaciones><Obs><Code>10016</Code><Msg>x</Msg></Obs></Observaciones>');
    await expect(emit()).rejects.toMatchObject({ afipRejected: true, numberTaken: true });
    response = envelope('<FECAESolicitarResponse><FECAESolicitarResult><Errors><Err><Code>10016</Code><Msg>x</Msg></Err></Errors></FECAESolicitarResult></FECAESolicitarResponse>');
    await expect(emit()).rejects.toMatchObject({ numberTaken: true });
  });

  it('un error 500 o 501 de ARCA al emitir no es un rechazo: se desconoce cómo terminó', async () => {
    response = envelope('<FECAESolicitarResponse><FECAESolicitarResult><Errors><Err><Code>500</Code><Msg>interno</Msg></Err></Errors></FECAESolicitarResult></FECAESolicitarResponse>');
    const err = await emit().catch((e) => e);
    expect(err.arcaUnknown).toBe(true);
    expect(err.afipRejected).toBeUndefined();
  });
});
