import { computeInvoiceAmounts, parseDecimal } from './invoice-amounts';
import {
  IVA_EXEMPT_ID,
  IVA_NOT_TAXED_ID,
  receptorConditionIdsForLetra,
  requiresAssociatedVoucher,
  voucherTypeInfo,
  voucherTypesForIssuer,
} from './voucher-types';
import { FiscalCondition } from '../enums';

describe('CP-1907: computeInvoiceAmounts', () => {
  it('suma en decimales exactos, sin los residuos de la coma flotante', () => {
    // 0.1 + 0.2 y 1.1 * 3 en coma flotante dan 0.30000000000000004 y 3.3000000000000003.
    const amounts = computeInvoiceAmounts(
      [
        { quantity: '3', unitPrice: '1.10', alicuotaId: 3 },
        { quantity: '1', unitPrice: '0.20', alicuotaId: 3 },
      ],
      'B',
    );
    expect(amounts).toMatchObject({ impNeto: '3.50', impIVA: '0.00', impTotal: '3.50' });
  });

  it('calcula el IVA por alícuota sobre la base de todos sus renglones', () => {
    const amounts = computeInvoiceAmounts(
      [
        { quantity: '2', unitPrice: '1000.00', alicuotaId: 5 },
        { quantity: '1', unitPrice: '500.00', alicuotaId: 4 },
        { quantity: '1', unitPrice: '0.10', alicuotaId: 5 },
      ],
      'A',
    );
    expect(amounts.iva).toEqual([
      { id: 4, baseImp: '500.00', importe: '52.50' },
      { id: 5, baseImp: '2000.10', importe: '420.02' },
    ]);
    expect(amounts.impIVA).toBe('472.52');
    expect(amounts.impTotal).toBe('2972.62');
  });

  it('redondea cada renglón al centavo, mitad hacia arriba', () => {
    expect(computeInvoiceAmounts([{ quantity: '1.5', unitPrice: '666.67', alicuotaId: 3 }], 'B').impNeto).toBe('1000.01');
    expect(computeInvoiceAmounts([{ quantity: '3', unitPrice: '0.335', alicuotaId: 3 }], 'B').impNeto).toBe('1.01');
  });

  it('manda el no gravado y el exento a sus importes y no a una alícuota', () => {
    const amounts = computeInvoiceAmounts(
      [
        { quantity: '1', unitPrice: '100.00', alicuotaId: 5 },
        { quantity: '1', unitPrice: '40.00', alicuotaId: IVA_NOT_TAXED_ID },
        { quantity: '1', unitPrice: '10.00', alicuotaId: IVA_EXEMPT_ID },
      ],
      'A',
    );
    expect(amounts).toMatchObject({ impNeto: '100.00', impIVA: '21.00', impTotConc: '40.00', impOpEx: '10.00', impTotal: '171.00' });
    expect(amounts.iva).toEqual([{ id: 5, baseImp: '100.00', importe: '21.00' }]);
  });

  it('una factura C no discrimina IVA aunque el renglón traiga alícuota', () => {
    const amounts = computeInvoiceAmounts([{ quantity: '1', unitPrice: '1000.00', alicuotaId: 5 }], 'C', { impTrib: '30.00' });
    expect(amounts).toEqual({
      impNeto: '1000.00',
      impIVA: '0.00',
      impTotConc: '0.00',
      impOpEx: '0.00',
      impTotal: '1030.00',
      iva: [],
    });
  });

  it('un texto que no es un importe vale cero y no rompe', () => {
    expect(computeInvoiceAmounts([{ quantity: 'abc', unitPrice: '10', alicuotaId: 5 }], 'B').impTotal).toBe('0.00');
    expect(parseDecimal('1,5')?.toString()).toBe('1.5');
    expect(parseDecimal('-1')).toBeNull();
    expect(parseDecimal('')).toBeNull();
  });
});

describe('CP-1905: tipos de comprobante', () => {
  it('cada emisor emite las facturas y notas de su letra', () => {
    expect(voucherTypesForIssuer(FiscalCondition.ResponsableInscripto)).toEqual([1, 2, 3, 6, 7, 8]);
    expect(voucherTypesForIssuer(FiscalCondition.Monotributista)).toEqual([11, 12, 13]);
    expect(voucherTypesForIssuer(FiscalCondition.Exento)).toEqual([11, 12, 13]);
    expect(voucherTypesForIssuer(FiscalCondition.ConsumidorFinal)).toEqual([]);
  });

  it('las notas de débito y de crédito necesitan un comprobante asociado', () => {
    expect([1, 6, 11].map(requiresAssociatedVoucher)).toEqual([false, false, false]);
    expect([2, 3, 7, 8, 12, 13].every(requiresAssociatedVoucher)).toBe(true);
    expect(voucherTypeInfo(3)).toEqual({ cbteTipo: 3, letra: 'A', kind: 'credito' });
    expect(voucherTypeInfo(4)).toBeUndefined();
  });

  it('una factura A solo se emite a responsables inscriptos y monotributistas', () => {
    expect(receptorConditionIdsForLetra('A')).toEqual([1, 6, 13, 16]);
    expect(receptorConditionIdsForLetra('B')).toEqual([4, 5, 7, 8, 9, 10, 15]);
  });
});
