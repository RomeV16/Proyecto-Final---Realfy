import { paymentDayOf, paymentRequestHash } from './liquidaciones.service';

/** DEF-278 (CP-1867, CP-1880): el día de un cobro y la huella de su pedido. */
describe('día del cobro', () => {
  it('una fecha sola o con la hora 00:00 escrita en UTC es ese día', () => {
    expect(paymentDayOf('2026-01-07')).toBe('2026-01-07T00:00:00.000Z');
    expect(paymentDayOf('2026-01-07T00:00:00.000Z')).toBe('2026-01-07T00:00:00.000Z');
    expect(paymentDayOf('2026-01-07T00:00:00+00:00')).toBe('2026-01-07T00:00:00.000Z');
    expect(paymentDayOf(new Date('2026-01-07T00:00:00.000Z'))).toBe('2026-01-07T00:00:00.000Z');
  });

  it('cualquier otra hora es el día de Argentina, aunque caiga en la medianoche UTC', () => {
    expect(paymentDayOf('2026-01-07T21:00:00-03:00')).toBe('2026-01-07T00:00:00.000Z');
    expect(paymentDayOf('2026-01-08T01:30:00.000Z')).toBe('2026-01-07T00:00:00.000Z');
    expect(paymentDayOf(new Date('2026-01-08T01:30:00.000Z'))).toBe('2026-01-07T00:00:00.000Z');
  });
});

describe('huella del pedido de un cobro', () => {
  const base = { amount: '1000', method: 'Efectivo', paidAt: '2026-01-08', settlePenalties: true, clientRequestId: 'k' };

  it('el mismo pedido da la misma huella, escrito de otra forma también', () => {
    expect(paymentRequestHash(base)).toBe(paymentRequestHash({ ...base, amount: '1000.00', paidAt: '2026-01-08T00:00:00.000Z' }));
    expect(paymentRequestHash(base)).toBe(paymentRequestHash({ ...base, clientRequestId: 'otra' }));
  });

  it('cualquier campo distinto cambia la huella', () => {
    const changes = [
      { amount: '1000.01' },
      { method: 'Transferencia' },
      { paidAt: '2026-01-09' },
      { reference: 'x' },
      { notes: 'x' },
      { settlePenalties: false },
      { receivedBy: 'Locador' },
      { accountId: 'a' },
      { inCustody: true },
      { receivedByUserId: 'u' },
      { externalRef: 'r' },
    ];
    for (const change of changes) expect(paymentRequestHash({ ...base, ...change })).not.toBe(paymentRequestHash(base));
  });
});
