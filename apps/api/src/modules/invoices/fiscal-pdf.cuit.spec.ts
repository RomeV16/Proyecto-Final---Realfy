import { FiscalPdfService } from './fiscal-pdf.service';

const VALID = '30-71234567-1';

function build(comprobante: Record<string, any>, tenant: Record<string, any>) {
  const service = Object.create(FiscalPdfService.prototype) as any;
  Object.assign(service, {
    logger: { error: jest.fn(), warn: jest.fn() },
    tenantContext: { getTenantId: () => 't-1' },
    configService: { get: () => undefined }, // sin ARCA_ACCESS_TOKEN: siempre el comprobante de respaldo
    prisma: {
      client: {
        comprobante: { findFirst: jest.fn().mockResolvedValue(comprobante) },
        tenant: { findFirst: jest.fn().mockResolvedValue(tenant) },
      },
    },
    generateInvoicePdf: jest.fn().mockResolvedValue(Buffer.from('%PDF')),
  });
  return service as { generatePdfForComprobante(id: string): Promise<{ filename: string }>; generateInvoicePdf: jest.Mock };
}

const comprobante = (issuer: Record<string, any> | null) => ({
  id: 'c-1',
  cbteTipo: 11,
  puntoDeVenta: 3,
  numero: 45,
  currency: 'ARS',
  issuer,
});

describe('PDF fiscal de respaldo: CUIT del emisor', () => {
  it('CP-2252 — sin un CUIT válido (ni del emisor ni de la inmobiliaria) responde un error claro y no imprime uno vacío', async () => {
    for (const [issuer, tenantCuit] of [
      [null, null],
      [null, '30-71234567-4'],
      [{ cuit: '20-00000000-2', fiscalCondition: 'Monotributista' }, null],
    ] as const) {
      const service = build(comprobante(issuer as any), { name: 'Inmobiliaria Demo', cuit: tenantCuit });
      await expect(service.generatePdfForComprobante('c-1')).rejects.toMatchObject({
        response: expect.objectContaining({ error: 'FISCAL_ISSUER_CUIT_INVALID' }),
      });
      expect(service.generateInvoicePdf).not.toHaveBeenCalled();
    }
  });

  it('encabezado, pie y QR llevan el CUIT del emisor del comprobante; sin emisor propio, el de la inmobiliaria', async () => {
    const withIssuer = build(comprobante({ cuit: '30712345671', fiscalCondition: 'ResponsableInscripto' }), { name: 'Inmobiliaria Demo', cuit: null });
    await withIssuer.generatePdfForComprobante('c-1');
    expect(withIssuer.generateInvoicePdf.mock.calls[0][1].cuit).toBe(VALID);

    const own = build(comprobante(null), { name: 'Inmobiliaria Demo', cuit: VALID });
    await own.generatePdfForComprobante('c-1');
    expect(own.generateInvoicePdf.mock.calls[0][1].cuit).toBe(VALID);

    // El del emisor manda aunque la inmobiliaria tenga otro.
    const both = build(comprobante({ cuit: '20-12345678-6', fiscalCondition: 'Monotributista' }), { name: 'Inmobiliaria Demo', cuit: VALID });
    await both.generatePdfForComprobante('c-1');
    expect(both.generateInvoicePdf.mock.calls[0][1].cuit).toBe('20-12345678-6');
  });
});
