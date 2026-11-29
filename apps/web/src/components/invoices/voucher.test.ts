import { describe, expect, it } from 'vitest';
import {
  formatDocNumber,
  isCreditNote,
  isInvoice,
  signedTotal,
  voucherCode,
  voucherLetter,
  voucherNumber,
  voucherState,
  fullyCredited,
} from './voucher';

describe('voucher', () => {
  it('distingue facturas de notas de crédito y saca la letra', () => {
    expect(isInvoice('FacturaC')).toBe(true);
    expect(isInvoice('NotaCreditoC')).toBe(false);
    expect(isCreditNote('NotaCreditoB')).toBe(true);
    expect(isCreditNote('NotaDebitoB')).toBe(false);
    expect(voucherLetter('FacturaC')).toBe('C');
    expect(voucherLetter('NotaCreditoA')).toBe('A');
  });

  it('arma el código de ARCA y el número con punto de venta', () => {
    expect(voucherCode(11)).toBe('011');
    expect(voucherCode(null)).toBeNull();
    expect(voucherNumber({ puntoDeVenta: 1, numero: 42 })).toBe('0001-00000042');
  });

  it('da formato de CUIT solo a documentos de once cifras', () => {
    expect(formatDocNumber('30000000015')).toBe('30-00000001-5');
    expect(formatDocNumber('20-32145678-3')).toBe('20-32145678-3');
    expect(formatDocNumber('00000001')).toBe('00000001');
    expect(formatDocNumber(null)).toBeNull();
  });

  it('el estado ante ARCA sale del CAE y de las notas de crédito', () => {
    expect(voucherState({ cae: null })).toBe('pending');
    expect(voucherState({ cae: '1', creditNotes: [] })).toBe('authorized');
    expect(voucherState({ cae: '1', creditNotes: [{ id: 'n', type: 'NotaCreditoC', puntoDeVenta: 1, numero: 1 }] })).toBe(
      'credited',
    );
  });

  it('CP-1941: una nota de crédito resta y un importe ilegible vale cero', () => {
    expect(signedTotal({ type: 'FacturaC', impTotal: '100.5' })).toBe('100.50');
    expect(signedTotal({ type: 'NotaCreditoC', impTotal: 30 })).toBe('-30.00');
    expect(signedTotal({ type: 'FacturaC', impTotal: 'x' })).toBe('0');
    expect(signedTotal({ type: 'FacturaC' })).toBe('0.00');
  });

  it('CP-1940: un comprobante está acreditado por completo cuando las notas suman su total, en decimales exactos', () => {
    const note = (impTotal: string) => ({ id: 'n', type: 'NotaCreditoC', puntoDeVenta: 1, numero: 1, impTotal });
    expect(fullyCredited({ impTotal: '1000', creditNotes: [] })).toBe(false);
    expect(fullyCredited({ impTotal: '1000', creditNotes: [note('999.99')] })).toBe(false);
    expect(fullyCredited({ impTotal: '1000', creditNotes: [note('600'), note('400.00')] })).toBe(true);
    // 0.1 + 0.2 en coma flotante no da 0.3
    expect(fullyCredited({ impTotal: '0.30', creditNotes: [note('0.1'), note('0.2')] })).toBe(true);
    expect(fullyCredited({ impTotal: '1000' })).toBe(false);
  });
});
