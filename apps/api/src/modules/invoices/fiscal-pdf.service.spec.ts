import { NotFoundException } from '@nestjs/common';
import { FiscalPdfService } from './fiscal-pdf.service';

const ISSUER = {
  businessName: 'Locador Delegante',
  cuit: '30-00000003-1',
  businessAddress: 'Calle Falsa 123',
  fiscalCondition: 'Monotributista',
};
const TENANT = { id: 'tenant-1', name: 'Inmobiliaria Demo', cuit: '30-00000001-5', address: 'Otra 456' };

function comprobante(overrides: Record<string, unknown> = {}) {
  return {
    id: 'c-1',
    cbteTipo: 11,
    puntoDeVenta: 1,
    numero: 5,
    environment: 'produccion',
    impTotal: '1000.00',
    impNeto: '1000.00',
    impIva: '0',
    impExento: '0',
    impTotConc: '0',
    impOpEx: '0',
    currency: 'ARS',
    monCotiz: '1',
    cae: '12345678901234',
    caeFchVto: new Date('2026-12-10'),
    emittedAt: new Date('2026-11-28T15:00:00Z'),
    cbteFch: new Date('2026-11-28T00:00:00Z'),
    docTipo: 99,
    docNro: '0',
    receptorName: 'Consumidor Final',
    receptorFiscalCondition: 'ConsumidorFinal',
    // Copia de los datos del emisor tal como estaban al emitir.
    issuerCuit: ISSUER.cuit,
    issuerName: ISSUER.businessName,
    issuerFiscalCondition: ISSUER.fiscalCondition,
    issuerAddress: ISSUER.businessAddress,
    issuerIibb: null,
    items: null,
    ivaArray: null,
    issuer: ISSUER,
    payment: null,
    ...overrides,
  };
}

function build(options: { row?: any } = {}) {
  const prisma = {
    client: {
      comprobante: { findFirst: jest.fn().mockResolvedValue(options.row === undefined ? comprobante() : options.row) },
      tenant: { findFirst: jest.fn().mockResolvedValue(TENANT) },
      // El PDF no consulta el certificado: el ambiente es el que quedó guardado en el comprobante.
      arcaCertificate: { findFirst: jest.fn() },
    },
  };
  const render = jest.fn().mockResolvedValue(Buffer.from('%PDF'));
  const service = new FiscalPdfService(prisma as any, { getTenantId: () => 'tenant-1' } as any, { render } as any);
  return { service, render, prisma };
}

const textsOf = (node: any): string[] =>
  Array.isArray(node)
    ? node.flatMap(textsOf)
    : node && typeof node === 'object'
      ? [typeof node.text === 'string' ? node.text : '', ...Object.values(node).flatMap(textsOf)]
      : [];

describe('CP-1942: FiscalPdfService: PDF del comprobante', () => {
  const previousMock = process.env['ARCA_MOCK'];
  afterEach(() => {
    if (previousMock === undefined) delete process.env['ARCA_MOCK'];
    else process.env['ARCA_MOCK'] = previousMock;
    jest.restoreAllMocks();
  });

  it('el membrete y el pie llevan al emisor del comprobante y no a la inmobiliaria', async () => {
    const { service, render } = build();
    await service.generatePdfForComprobante('c-1');
    const doc = render.mock.calls[0][0];
    const texts = textsOf(doc.content);
    expect(texts).toContain('Locador Delegante');
    expect(texts).toContain('CUIT: 30-00000003-1');
    expect(texts).toContain('Calle Falsa 123');
    expect(texts.join(' ')).not.toContain('Inmobiliaria Demo');
    expect(texts.join(' ')).not.toContain('30-00000001-5');
  });

  it('CP-1947: usa la copia del emisor guardada al emitir aunque después se edite el emisor', async () => {
    const edited = { ...ISSUER, businessName: 'Razón Social Nueva', cuit: '30-00000004-9', businessAddress: 'Otro domicilio 9' };
    const { service, render } = build({ row: comprobante({ issuer: edited }) });
    await service.generatePdfForComprobante('c-1');
    const texts = textsOf(render.mock.calls[0][0].content).join(' ');
    expect(texts).toContain('Locador Delegante');
    expect(texts).toContain('30-00000003-1');
    expect(texts).not.toContain('Razón Social Nueva');
    expect(texts).not.toContain('Otro domicilio 9');
  });

  it('CP-1947: sin CUIT en la inmobiliaria el PDF sigue saliendo con los datos guardados del comprobante', async () => {
    const { service, render } = build({ row: comprobante({ issuer: null }) });
    await service.generatePdfForComprobante('c-1');
    expect(textsOf(render.mock.calls[0][0].content)).toContain('CUIT: 30-00000003-1');
  });

  it('el nombre del archivo es fijo: tipo, letra y número', async () => {
    const { service } = build();
    await expect(service.generatePdfForComprobante('c-1')).resolves.toMatchObject({ filename: 'factura-C-0001-00000005.pdf' });
  });

  it('un comprobante de producción sale sin marca de prueba', async () => {
    const { service, render } = build();
    await service.generatePdfForComprobante('c-1');
    const doc = render.mock.calls[0][0];
    expect(doc.watermark).toBeUndefined();
    expect(textsOf(doc.content).join(' ')).not.toContain('SIN VALIDEZ FISCAL');
  });

  it.each(['simulado', 'homologacion'])('CP-1946: un comprobante %s sale marcado como de prueba', async (environment) => {
    const { service, render } = build({ row: comprobante({ environment }) });
    await service.generatePdfForComprobante('c-1');
    const doc = render.mock.calls[0][0];
    expect(doc.watermark).toMatchObject({ text: 'PRUEBA' });
    expect(textsOf(doc.content)[0]).toContain('SIN VALIDEZ FISCAL');
  });

  it('CP-1946: el ambiente es el guardado: ni el modo simulado de hoy ni el certificado actual lo cambian', async () => {
    process.env['ARCA_MOCK'] = '1';
    const production = build();
    await production.service.generatePdfForComprobante('c-1');
    expect(production.render.mock.calls[0][0].watermark).toBeUndefined();
    expect(production.prisma.client.arcaCertificate.findFirst).not.toHaveBeenCalled();

    delete process.env['ARCA_MOCK'];
    const test = build({ row: comprobante({ environment: 'simulado' }) });
    await test.service.generatePdfForComprobante('c-1');
    expect(test.render.mock.calls[0][0].watermark).toMatchObject({ text: 'PRUEBA' });
  });

  it('CP-1948: no manda ningún dato del comprobante a un servicio de terceros', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.reject(new Error('no debería llamarse')));
    const { service, render } = build();
    await service.generatePdfForComprobante('c-1');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('CP-1944: imprime la fecha del comprobante informada a ARCA y no la de emisión', async () => {
    // Emitido de madrugada (hora de Buenos Aires) con fecha del día anterior.
    const row = comprobante({ emittedAt: new Date('2026-11-29T04:00:00Z'), cbteFch: new Date('2026-11-27T00:00:00Z') });
    const { service, render } = build({ row });
    await service.generatePdfForComprobante('c-1');
    expect(textsOf(render.mock.calls[0][0].content)).toContain('Fecha: 27/11/2026');
  });

  it('el QR de un comprobante en dólares lleva la cotización, el CUIT del emisor y la fecha del comprobante', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const QRCode = require('qrcode');
    const toDataURL = jest.spyOn(QRCode, 'toDataURL');
    const { service, render } = build({
      row: comprobante({ currency: 'USD', monCotiz: '1050.5', emittedAt: new Date('2026-11-29T04:00:00Z'), cbteFch: new Date('2026-11-27T00:00:00Z') }),
    });
    await service.generatePdfForComprobante('c-1');
    const url = String(toDataURL.mock.calls[0][0]);
    const payload = JSON.parse(Buffer.from(url.split('?p=')[1], 'base64').toString('utf8'));
    expect(payload).toMatchObject({ moneda: 'DOL', ctz: 1050.5, cuit: 30000000031, ptoVta: 1, nroCmp: 5, fecha: '2026-11-27' });
    const qr = render.mock.calls[0][0].content.flatMap((n: any) => n.columns ?? []).find((c: any) => c.image);
    expect(qr.image.startsWith('data:image/png;base64,')).toBe(true);
    toDataURL.mockRestore();
  });

  it('CP-1949: imprime los renglones cargados y un IVA por cada alícuota', async () => {
    const row = comprobante({
      cbteTipo: 1,
      impNeto: '1100.00',
      impIva: '152.50',
      impTotal: '1252.50',
      items: [
        { descripcion: 'Honorarios', cantidad: '1', precioUnitario: '1000.00', alicuotaId: 5 },
        { descripcion: 'Gastos', cantidad: '2', precioUnitario: '50.00', alicuotaId: 4 },
      ],
      ivaArray: [
        { Id: 5, BaseImp: 1000, Importe: 210 },
        { Id: 4, BaseImp: 100, Importe: 10.5 },
      ],
    });
    const { service, render } = build({ row });
    await service.generatePdfForComprobante('c-1');
    const texts = textsOf(render.mock.calls[0][0].content);
    expect(texts).toContain('Honorarios');
    expect(texts).toContain('Gastos');
    expect(texts).toContain('IVA 21%:');
    expect(texts).toContain('IVA 10.5%:');
  });

  it('CP-2350: en la factura B los renglones llevan el precio final y suman el total, con los tributos aparte', async () => {
    const row = comprobante({
      cbteTipo: 6,
      impNeto: '1100.00',
      impIva: '210.00',
      impTrib: '10.00',
      impTotal: '1320.00',
      items: [
        { descripcion: 'Honorarios', cantidad: '1', precioUnitario: '1000.00', alicuotaId: 5 },
        { descripcion: 'Gastos', cantidad: '1', precioUnitario: '100.00', alicuotaId: 3 },
      ],
      ivaArray: [
        { Id: 5, BaseImp: 1000, Importe: 210 },
        { Id: 3, BaseImp: 100, Importe: 0 },
      ],
    });
    const { service, render } = build({ row });
    await service.generatePdfForComprobante('c-1');
    const texts = textsOf(render.mock.calls[0][0].content);
    // Precio final: 1000 + 21 % = 1210; sin IVA: 100; tributos aparte: 10. Suman el total de 1320.
    expect(texts).toContain('$ 1.210,00');
    expect(texts).toContain('$ 100,00');
    expect(texts).toContain('Otros tributos');
    expect(texts).toContain('$ 10,00');
    expect(texts).toContain('$ 1.320,00');
    expect(texts.join(' ')).toContain('(IVA incluido)');
  });

  it('CP-2350: con servicios imprime el período facturado y el vencimiento del pago', async () => {
    const row = comprobante({
      concepto: 2,
      fchServDesde: new Date('2026-11-01T00:00:00Z'),
      fchServHasta: new Date('2026-11-30T00:00:00Z'),
      fchVtoPago: new Date('2026-12-10T00:00:00Z'),
    });
    const { service, render } = build({ row });
    await service.generatePdfForComprobante('c-1');
    expect(textsOf(render.mock.calls[0][0].content)).toContain('Período facturado: 01/11/2026 al 30/11/2026   ·   Vto. de pago: 10/12/2026');
    // Con productos no se imprime.
    const products = build({ row: comprobante({ concepto: 1 }) });
    await products.service.generatePdfForComprobante('c-1');
    expect(textsOf(products.render.mock.calls[0][0].content).join(' ')).not.toContain('Período facturado');
  });

  it('CP-2531 (M10): la factura B a consumidor final lleva la leyenda del régimen de transparencia fiscal con el IVA contenido', async () => {
    const row = comprobante({
      cbteTipo: 6,
      impNeto: '1000.00',
      impIva: '210.00',
      impTotal: '1210.00',
      items: [{ descripcion: 'Honorarios', cantidad: '1', precioUnitario: '1000.00', alicuotaId: 5 }],
      ivaArray: [{ Id: 5, BaseImp: 1000, Importe: 210 }],
    });
    const { service, render } = build({ row });
    await service.generatePdfForComprobante('c-1');
    const texts = textsOf(render.mock.calls[0][0].content);
    expect(texts).toContain('Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)');
    expect(texts).toContain('IVA contenido: $ 210,00');
    // A un responsable inscripto (factura A) o a quien no es consumidor final no se le imprime.
    const other = build({ row: comprobante({ cbteTipo: 6, impIva: '210.00', impTotal: '1210.00', receptorFiscalCondition: 'ResponsableInscripto', docTipo: 80, docNro: '30000000015', ivaArray: [{ Id: 5, BaseImp: 1000, Importe: 210 }] }) });
    await other.service.generatePdfForComprobante('c-1');
    expect(textsOf(other.render.mock.calls[0][0].content)).not.toContain('Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)');
  });

  it('CP-2526 (M5): un comprobante emitido fuera del sistema no se imprime como propio (409)', async () => {
    const { service, render } = build({ row: comprobante({ origin: 'externo', receptorName: null, receptorFiscalCondition: null }) });
    await expect(service.generatePdfForComprobante('c-1')).rejects.toMatchObject({ status: 409, response: { error: 'EXTERNAL_VOUCHER_NOT_PRINTABLE' } });
    expect(render).not.toHaveBeenCalled();
  });

  it('un comprobante inexistente es un 404', async () => {
    const { service } = build({ row: null });
    await expect(service.generatePdfForComprobante('nope')).rejects.toBeInstanceOf(NotFoundException);
  });
});
