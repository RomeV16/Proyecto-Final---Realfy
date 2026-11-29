/**
 * Orden de los elementos del XML de WSFEv1. El servicio valida la secuencia del esquema: un elemento fuera de lugar
 * se rechaza aunque su valor sea correcto. Las listas de esta prueba están tomadas del WSDL de homologación
 * (https://wswhomo.afip.gov.ar/wsfev1/service.asmx?WSDL, tipos FEDetRequest, AlicIva, Tributo, CbteAsoc, Opcional
 * y Periodo) y del manual del desarrollador RG 4291, versión 4.0 (revisión del 17/03/2025).
 */
import { buildDetRequestFields, FE_DET_REQUEST_ORDER, Wsfev1Client } from './wsfev1-client';

/** FEDetRequest en el WSDL, en el orden en que aparece. */
const WSDL_FE_DET_REQUEST = [
  'Concepto',
  'DocTipo',
  'DocNro',
  'CbteDesde',
  'CbteHasta',
  'CbteFch',
  'ImpTotal',
  'ImpTotConc',
  'ImpNeto',
  'ImpOpEx',
  'ImpTrib',
  'ImpIVA',
  'FchServDesde',
  'FchServHasta',
  'FchVtoPago',
  'MonId',
  'MonCotiz',
  'CanMisMonExt',
  'CondicionIVAReceptorId',
  'CbtesAsoc',
  'Tributos',
  'Iva',
  'Opcionales',
  'Compradores',
  'PeriodoAsoc',
  'Actividades',
];
const WSDL_CBTE_ASOC = ['Tipo', 'PtoVta', 'Nro', 'Cuit', 'CbteFch'];
const WSDL_TRIBUTO = ['Id', 'Desc', 'BaseImp', 'Alic', 'Importe'];
const WSDL_ALIC_IVA = ['Id', 'BaseImp', 'Importe'];
const WSDL_OPCIONAL = ['Id', 'Valor'];
const WSDL_PERIODO = ['FchDesde', 'FchHasta'];

/** Los nombres de los hijos directos de un elemento, en orden. */
function childNames(xml: string): string[] {
  const names: string[] = [];
  let depth = 0;
  for (const match of xml.matchAll(/<(\/?)ar:(\w+)>/g)) {
    if (match[1] === '/') {
      depth--;
    } else {
      if (depth === 0) names.push(match[2]);
      depth++;
    }
  }
  return names;
}

const inner = (xml: string, tag: string) => xml.match(new RegExp(`<ar:${tag}>([\\s\\S]*)</ar:${tag}>`))?.[1] ?? '';

const FULL = {
  PtoVta: 1,
  CbteTipo: 3,
  Concepto: 3,
  DocTipo: 80,
  DocNro: 30000000015,
  CbteDesde: 7,
  CbteHasta: 7,
  CbteFch: 20261129,
  ImpTotal: 1210,
  ImpTotConc: 0,
  ImpNeto: 1000,
  ImpOpEx: 0,
  ImpTrib: 10,
  ImpIVA: 210,
  FchServDesde: 20261101,
  FchServHasta: 20261130,
  FchVtoPago: 20261130,
  MonId: 'DOL',
  MonCotiz: 1050.5,
  CanMisMonExt: 'N',
  CondicionIVAReceptorId: 1,
  CbtesAsoc: [{ Tipo: 1, PtoVta: 1, Nro: 3, Cuit: '30000000023', CbteFch: 20261120 }],
  Tributos: [{ Id: 2, Desc: 'IIBB', BaseImp: 1000, Alic: 1, Importe: 10 }],
  Iva: [{ Id: 5, BaseImp: 1000, Importe: 210 }],
  Opcionales: [{ Id: '2101', Valor: 'x' }],
  PeriodoAsoc: { FchDesde: 20261101, FchHasta: 20261130 },
};

describe('CP-1965: XML de WSFEv1 en el orden del WSDL', () => {
  it('la lista de elementos del cliente es la del WSDL', () => {
    expect([...FE_DET_REQUEST_ORDER]).toEqual(WSDL_FE_DET_REQUEST);
  });

  it('un comprobante completo sale con sus elementos en el orden del WSDL', () => {
    const names = buildDetRequestFields(FULL).map((field) => childNames(field)[0]);
    // Compradores y Actividades no se informan: el resto respeta el orden del WSDL.
    expect(names).toEqual(WSDL_FE_DET_REQUEST.filter((name) => !['Compradores', 'Actividades'].includes(name)));
  });

  it('el orden no depende del orden en que vengan los datos', () => {
    const shuffled = Object.fromEntries(Object.entries(FULL).reverse());
    expect(buildDetRequestFields(shuffled)).toEqual(buildDetRequestFields(FULL));
  });

  it('los elementos anidados siguen el orden de su tipo en el WSDL', () => {
    const fields = Object.fromEntries(buildDetRequestFields(FULL).map((f) => [childNames(f)[0], f]));
    expect(childNames(inner(fields['CbtesAsoc'], 'CbtesAsoc'))).toEqual(['CbteAsoc']);
    expect(childNames(inner(inner(fields['CbtesAsoc'], 'CbtesAsoc'), 'CbteAsoc'))).toEqual(WSDL_CBTE_ASOC);
    expect(childNames(inner(inner(fields['Tributos'], 'Tributos'), 'Tributo'))).toEqual(WSDL_TRIBUTO);
    expect(childNames(inner(inner(fields['Iva'], 'Iva'), 'AlicIva'))).toEqual(WSDL_ALIC_IVA);
    expect(childNames(inner(inner(fields['Opcionales'], 'Opcionales'), 'Opcional'))).toEqual(WSDL_OPCIONAL);
    expect(childNames(inner(fields['PeriodoAsoc'], 'PeriodoAsoc'))).toEqual(WSDL_PERIODO);
  });

  it('el comprobante asociado lleva el CUIT del emisor y la fecha del original', () => {
    const asoc = buildDetRequestFields(FULL).find((f) => f.startsWith('<ar:CbtesAsoc>')) as string;
    expect(asoc).toContain('<ar:Cuit>30000000023</ar:Cuit>');
    expect(asoc).toContain('<ar:CbteFch>20261120</ar:CbteFch>');
  });

  it('en pesos no se informa CanMisMonExt (observación 10241); en moneda extranjera sí, S o N', () => {
    const pesos = buildDetRequestFields({ ...FULL, MonId: 'PES', MonCotiz: 1, CanMisMonExt: 'N' }).join('');
    expect(pesos).not.toContain('CanMisMonExt');
    const dollars = buildDetRequestFields({ ...FULL, CanMisMonExt: undefined }).join('');
    expect(dollars).toContain('<ar:CanMisMonExt>N</ar:CanMisMonExt>');
    expect(buildDetRequestFields({ ...FULL, CanMisMonExt: 'S' }).join('')).toContain('<ar:CanMisMonExt>S</ar:CanMisMonExt>');
  });

  it('un comprobante mínimo no manda los bloques vacíos', () => {
    const minimal = buildDetRequestFields({
      Concepto: 1, DocTipo: 99, DocNro: 0, CbteDesde: 1, CbteHasta: 1, CbteFch: 20261129,
      ImpTotal: 1, ImpNeto: 1, MonId: 'PES', MonCotiz: 1,
    });
    expect(minimal.map((f) => childNames(f)[0])).toEqual([
      'Concepto', 'DocTipo', 'DocNro', 'CbteDesde', 'CbteHasta', 'CbteFch', 'ImpTotal', 'ImpTotConc', 'ImpNeto',
      'ImpOpEx', 'ImpTrib', 'ImpIVA', 'MonId', 'MonCotiz',
    ]);
  });
});

// ─── Lo que viaja de verdad por la red ────────────────────────────────────────

let sent = '';
let response = '';

jest.mock('https', () => ({
  request: jest.fn((_options: unknown, cb: (res: unknown) => void) => {
    cb({
      statusCode: 200,
      on: jest.fn().mockImplementation((event: string, handler: (arg?: Buffer) => void) => {
        if (event === 'data') handler(Buffer.from(response));
        if (event === 'end') handler();
      }),
    });
    return {
      on: jest.fn(),
      write: jest.fn((body: Buffer) => {
        sent = body.toString('utf8');
      }),
      end: jest.fn(),
      destroy: jest.fn(),
    };
  }),
}));
jest.mock('http', () => ({ request: jest.fn() }));

const TA = { token: 't', sign: 's', expirationTime: new Date(Date.now() + 3_600_000) };

describe('CP-1965: pedidos que salen a ARCA', () => {
  const client = new Wsfev1Client();
  const URL_HOMO = 'https://wswhomo.afip.gov.ar/wsfev1/service.asmx';

  it('FECAESolicitar manda la cabecera y el detalle en orden dentro de un solo sobre', async () => {
    response = `<r><FECAESolicitarResult><FeDetResp><FECAEDetResponse><Resultado>A</Resultado><CAE>12345678901234</CAE><CAEFchVto>20261231</CAEFchVto></FECAEDetResponse></FeDetResp></FECAESolicitarResult></r>`;
    await client.createVoucher(URL_HOMO, '30000000023', TA, FULL);
    const detail = inner(sent, 'FECAEDetRequest');
    expect(childNames(detail)).toEqual(WSDL_FE_DET_REQUEST.filter((n) => !['Compradores', 'Actividades'].includes(n)));
    expect(childNames(inner(sent, 'FeCabReq'))).toEqual(['CantReg', 'PtoVta', 'CbteTipo']);
  });

  it('CP-1957: FECompConsultar pide el comprobante por tipo, número y punto de venta y lo devuelve si está', async () => {
    response = `<r><FECompConsultarResult><ResultGet><Concepto>1</Concepto><DocTipo>80</DocTipo><DocNro>30000000015</DocNro><CbteDesde>7</CbteDesde><CbteFch>20261129</CbteFch><ImpTotal>1210.00</ImpTotal><ImpTotConc>0.00</ImpTotConc><ImpNeto>1000.00</ImpNeto><ImpOpEx>0.00</ImpOpEx><ImpTrib>0.00</ImpTrib><ImpIVA>210.00</ImpIVA><MonId>PES</MonId><MonCotiz>1.000000</MonCotiz><Resultado>A</Resultado><CodAutorizacion>99999999999999</CodAutorizacion><FchVto>20261231</FchVto><PtoVta>1</PtoVta><CbteTipo>3</CbteTipo></ResultGet></FECompConsultarResult></r>`;
    const found = await client.getVoucher(URL_HOMO, '30000000023', TA, 1, 3, 7);
    expect(childNames(inner(sent, 'FeCompConsReq'))).toEqual(['CbteTipo', 'CbteNro', 'PtoVta']);
    expect(sent).toContain('<ar:CbteNro>7</ar:CbteNro>');
    expect(found).toMatchObject({ CAE: '99999999999999', CAEFchVto: '2026-12-31', CbteDesde: 7 });
  });

  it('CP-1957: si ARCA no lo tiene (error 602) devuelve null y no es un error', async () => {
    response = `<r><FECompConsultarResult><Errors><Err><Code>602</Code><Msg>No existen datos en nuestros registros</Msg></Err></Errors></FECompConsultarResult></r>`;
    await expect(client.getVoucher(URL_HOMO, '30000000023', TA, 1, 3, 8)).resolves.toBeNull();
  });

  it('otro error de FECompConsultar sí se propaga', async () => {
    response = `<r><FECompConsultarResult><Errors><Err><Code>600</Code><Msg>Validación de token</Msg></Err></Errors></FECompConsultarResult></r>`;
    await expect(client.getVoucher(URL_HOMO, '30000000023', TA, 1, 3, 8)).rejects.toMatchObject({ afipCode: '600' });
  });

  it('un rechazo de ARCA lleva la marca de rechazo definitivo y una respuesta sin CAE no', async () => {
    response = `<r><FECAESolicitarResult><FeDetResp><FECAEDetResponse><Resultado>R</Resultado><Observaciones><Obs><Code>10016</Code><Msg>x</Msg></Obs></Observaciones></FECAEDetResponse></FeDetResp></FECAESolicitarResult></r>`;
    await expect(client.createVoucher(URL_HOMO, '30000000023', TA, FULL)).rejects.toMatchObject({ afipRejected: true });
    response = `<r><FECAESolicitarResult><FeDetResp><FECAEDetResponse></FECAEDetResponse></FeDetResp></FECAESolicitarResult></r>`;
    const noCae = await client.createVoucher(URL_HOMO, '30000000023', TA, FULL).catch((e) => e);
    expect(noCae.afipRejected).toBeUndefined();
  });
});
