import { fullyCreditedVoucher, isCreditable, netInvoiced, pendingVouchersOfPayment, signedTotal } from './payment-fiscal-status';

const invoice = (over: Record<string, unknown> = {}) => ({
  id: 'fc-1',
  type: 'FacturaC',
  cbteTipo: 11,
  puntoDeVenta: 1,
  numero: 3,
  currency: 'ARS',
  environment: 'simulado',
  requiresCreditNote: false,
  impTotal: '10000.00',
  impNeto: '10000.00',
  impIva: '0.00',
  impTotConc: '0.00',
  impOpEx: '0.00',
  impTrib: '0.00',
  ivaArray: null,
  tributos: null,
  creditNotes: [] as unknown[],
  ...over,
});
const note = (amount: string) => ({ impTotal: amount, impNeto: amount, impIva: '0.00', impTotConc: '0.00', impOpEx: '0.00', impTrib: '0.00', ivaArray: null, tributos: null });

describe('payment-fiscal-status: la regla única de comprobante vigente', () => {
  it('CP-2891 — una factura acreditada en parte sigue vigente con lo pendiente; acreditada por completo, no; una nota de crédito nunca', async () => {
    const db = {
      comprobante: {
        findMany: jest.fn(async () => [
          invoice({ creditNotes: [note('3000.00')] }),
          invoice({ id: 'fc-2', numero: 4, creditNotes: [note('3000.00'), note('7000.00')] }),
          invoice({ id: 'nd-1', type: 'NotaDebitoC', cbteTipo: 12, numero: 1, impTotal: '2000.00', impNeto: '2000.00' }),
          invoice({ id: 'nc-1', type: 'NotaCreditoC', cbteTipo: 13, numero: 1 }),
        ]),
      },
    };
    const pending = await pendingVouchersOfPayment(db, 'pay-1', { environment: 'simulado' });
    expect(pending.map((p) => [p.id, p.total, p.credited, p.pending])).toEqual([
      ['fc-1', '10000.00', '3000.00', '7000.00'],
      ['nd-1', '2000.00', '0.00', '2000.00'],
    ]);
    expect(db.comprobante.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { paymentId: 'pay-1', status: 'Emitido', environment: 'simulado' } }),
    );
  });

  it('CP-2892 — el signo: la nota de crédito resta y la de débito suma; cada nota cuenta una sola vez', () => {
    expect(isCreditable(11)).toBe(true);
    expect(isCreditable(12)).toBe(true);
    expect(isCreditable(13)).toBe(false);
    expect(signedTotal({ cbteTipo: 13, impTotal: '500' }).toFixed(2)).toBe('-500.00');
    const net = netInvoiced([
      { id: 'fc', cbteTipo: 11, impTotal: '10000', creditNotes: [{ id: 'nc', cbteTipo: 13, impTotal: '10000' }] },
      { id: 'nc', cbteTipo: 13, impTotal: '10000' },
      { id: 'nd', cbteTipo: 12, impTotal: '2000', status: 'Emitido' },
      { id: 'otra', cbteTipo: 11, impTotal: '99', status: 'Anulado' },
    ]);
    expect(net.toFixed(2)).toBe('2000.00');
  });

  it('CP-2893 — «acreditado por completo» usa la cuenta del tope sobre las notas emitidas', async () => {
    const full = { comprobante: { findMany: jest.fn(async () => [note('4000.00'), note('6000.00')]) } };
    const partial = { comprobante: { findMany: jest.fn(async () => [note('4000.00')]) } };
    expect(await fullyCreditedVoucher(full, invoice())).toBe(true);
    expect(await fullyCreditedVoucher(partial, invoice())).toBe(false);
    expect(full.comprobante.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { originalComprobanteId: 'fc-1', status: 'Emitido' } }));
  });
});
