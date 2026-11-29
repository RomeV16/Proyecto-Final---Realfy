/**
 * InvoicesService — casos de borde: el esquema compartido que valida el cuerpo, el desglose de IVA de las
 * anulaciones, las notas de crédito idempotentes y la cuota de honorario que se factura.
 */
import { BadRequestException } from '@nestjs/common';
import { EmitInvoiceDtoSchema, FiscalCondition, todayInAR } from '@realfy/shared';
import { ISSUER_ID, buildInvoicesHarness } from './invoices.testing';

/** Hoy en Buenos Aires: ARCA solo acepta fechas cercanas, así que los cuerpos de prueba usan la de hoy. */
const TODAY = todayInAR().toISOString().slice(0, 10);

const VALID_RECEPTOR = {
  docTipo: 80,
  docNro: '30000000015',
  businessName: 'Empresa SA',
  fiscalCondition: FiscalCondition.ResponsableInscripto,
  condicionIVAReceptorId: 1,
};

const VALID_EMIT_DTO = {
  issuerId: ISSUER_ID,
  ptoVta: 1,
  cbteTipo: 1,
  concepto: 1 as const,
  cbteFch: TODAY,
  receptor: VALID_RECEPTOR,
  impTotal: '1210.00',
  impNeto: '1000.00',
  impIVA: '210.00',
  impTotConc: '0',
  impOpEx: '0',
  impTrib: '0',
  iva: [{ id: 5, baseImp: '1000.00', importe: '210.00' }],
};

describe('InvoicesService — edge cases', () => {
  beforeEach(() => delete process.env['ARCA_MOCK']);

  describe('voidComprobante — desglose de IVA', () => {
    async function voidOf(overrides: Record<string, unknown> = {}) {
      const harness = await buildInvoicesHarness();
      const { comprobante } = await harness.service.emitFromDto(VALID_EMIT_DTO as any);
      Object.assign(harness.comprobantes()[0], overrides);
      const emit = jest.spyOn(harness.service, 'emitNotaCreditoFromDto').mockResolvedValue({ comprobante: { id: 'nc-1' } } as any);
      await harness.service.voidComprobante(comprobante.id);
      return emit.mock.calls[0][0] as any;
    }

    it('la nota de crédito de una factura con IVA lleva las mismas alícuotas', async () => {
      const dto = await voidOf();
      expect(dto.impIVA).toBe('210.00');
      expect(dto.iva).toEqual([{ id: 5, baseImp: '1000.00', importe: '210.00' }]);
      expect(dto.cbtesAsoc).toEqual([{ tipo: 1, ptoVta: 1, nro: 1 }]);
    });

    it('sin IVA en el original (factura C) no manda el arreglo', async () => {
      const dto = await voidOf({ cbteTipo: 11, impIva: '0', ivaArray: null });
      expect(dto).not.toHaveProperty('iva');
    });
  });

  describe('RG 5616/2024 — EmitInvoiceDtoSchema requires condicionIVAReceptorId', () => {
    it('rechaza un receptor sin condicionIVAReceptorId', () => {
      const dtoWithoutCondicion = {
        ...VALID_EMIT_DTO,
        receptor: { docTipo: 80, docNro: '30000000015', businessName: 'Empresa SA', fiscalCondition: FiscalCondition.ResponsableInscripto },
      };
      const result = EmitInvoiceDtoSchema.safeParse(dtoWithoutCondicion);
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.errors.map((e) => e.path.join('.')).some((p) => p.includes('condicionIVAReceptorId'))).toBe(true);
      }
    });

    it('acepta un receptor con condicionIVAReceptorId', () => {
      expect(EmitInvoiceDtoSchema.safeParse(VALID_EMIT_DTO).success).toBe(true);
    });

    it('rechaza condicionIVAReceptorId como texto', () => {
      const result = EmitInvoiceDtoSchema.safeParse({ ...VALID_EMIT_DTO, receptor: { ...VALID_RECEPTOR, condicionIVAReceptorId: '1' } });
      expect(result.success).toBe(false);
    });
  });

  describe('EmitInvoiceDtoSchema — suma de las partes', () => {
    it('rechaza cuando el total no es la suma de las partes', () => {
      const result = EmitInvoiceDtoSchema.safeParse({ ...VALID_EMIT_DTO, impTotal: '9999.00' });
      expect(result.success).toBe(false);
      if (!result.success) expect(result.error.errors[0].message).toMatch(/mismatch/i);
    });

    it('acepta cuando el total es exacto', () => {
      expect(EmitInvoiceDtoSchema.safeParse(VALID_EMIT_DTO).success).toBe(true);
    });

    it('rechaza una diferencia de un centavo: la suma es exacta', () => {
      expect(EmitInvoiceDtoSchema.safeParse({ ...VALID_EMIT_DTO, impTotal: '1210.05' }).success).toBe(false);
    });
  });

  describe('emitFromDto — claves de idempotencia en una nota de crédito', () => {
    it('el reintento de una nota con la misma clave devuelve la emitida', async () => {
      const harness = await buildInvoicesHarness();
      await harness.service.emitFromDto(VALID_EMIT_DTO as any);
      const credit = {
        ...VALID_EMIT_DTO,
        cbteTipo: 3,
        impTotal: '121.00',
        impNeto: '100.00',
        impIVA: '21.00',
        iva: [{ id: 5, baseImp: '100.00', importe: '21.00' }],
        cbtesAsoc: [{ tipo: 1, ptoVta: 1, nro: 1 }],
        clientRequestId: 'c9d7e6f0-6a52-4f0c-9d43-0c1f4f4f9a77',
      };
      const first = await harness.service.emitNotaCreditoFromDto(credit as any);
      const again = await harness.service.emitNotaCreditoFromDto(credit as any);
      expect(first.isIdempotentReplay).toBe(false);
      expect(again).toMatchObject({ isIdempotentReplay: true, comprobante: { id: first.comprobante.id } });
      expect(harness.arca.emitNotaCredito).toHaveBeenCalledTimes(2); // la factura y la nota, una vez cada una
    });
  });

  describe('resolveIssuerContext', () => {
    it('throws BadRequest when no issuerId provided and no self-issuer exists', async () => {
      const { service } = await buildInvoicesHarness();
      await expect(service.emitFromDto({ ...VALID_EMIT_DTO, issuerId: undefined } as any)).rejects.toThrow(BadRequestException);
    });
  });
});

describe('InvoicesService — cuota de honorario facturada', () => {
  beforeEach(() => delete process.env['ARCA_MOCK']);

  it('guarda la cuota que factura el comprobante', async () => {
    const harness = await buildInvoicesHarness();
    harness.fake.tables['feeInstallment'].push({ id: 'ccf2fa68-8d0b-4d6e-9d0a-0f8d3a2a9b11', tenantId: 'tenant-1' });
    const installmentId = 'ccf2fa68-8d0b-4d6e-9d0a-0f8d3a2a9b11';
    await harness.service.emitFromDto({ ...VALID_EMIT_DTO, feeInstallmentId: installmentId } as any);
    expect(harness.comprobantes()[0].feeInstallmentId).toBe(installmentId);
  });

  it('una cuota inexistente es 404 y no se emite', async () => {
    const harness = await buildInvoicesHarness();
    await expect(
      harness.service.emitFromDto({ ...VALID_EMIT_DTO, feeInstallmentId: 'ccf2fa68-8d0b-4d6e-9d0a-0f8d3a2a9b12' } as any),
    ).rejects.toMatchObject({ response: { error: 'FEE_INSTALLMENT_NOT_FOUND' } });
    expect(harness.arca.emit).not.toHaveBeenCalled();
  });
});
