import { CreatePaymentSchema, PaymentFilterSchema, VoidPaymentSchema } from './liquidacion.schema';

describe('esquemas del cobro (DEF-251, DEF-256, DEF-270)', () => {
  const base = { amount: '100.10', method: 'Efectivo', paidAt: '2026-11-29T12:00:00.000Z' };

  it('el cobro acepta una clave de idempotencia uuid y rechaza otra cosa', () => {
    expect(CreatePaymentSchema.parse({ ...base, clientRequestId: '6f9619ff-8b86-4d01-b42d-00cf4fc964ff' }).clientRequestId).toBe(
      '6f9619ff-8b86-4d01-b42d-00cf4fc964ff',
    );
    expect(CreatePaymentSchema.safeParse({ ...base, clientRequestId: 'otra' }).success).toBe(false);
  });

  it('anular un cobro exige el motivo y no acepta otros campos', () => {
    expect(VoidPaymentSchema.parse({ reason: '  cheque rechazado ' }).reason).toBe('cheque rechazado');
    expect(VoidPaymentSchema.safeParse({}).success).toBe(false);
    expect(VoidPaymentSchema.safeParse({ reason: 'ok' }).success).toBe(false);
    expect(VoidPaymentSchema.safeParse({ reason: 'motivo válido', amount: '1' }).success).toBe(false);
  });

  it('el extracto se pide por mes YYYY-MM', () => {
    expect(PaymentFilterSchema.parse({ month: '2026-11', page: '2' })).toMatchObject({ month: '2026-11', page: '2' });
    expect(PaymentFilterSchema.parse({})).toEqual({});
    expect(PaymentFilterSchema.safeParse({ month: '2026-13' }).success).toBe(false);
    expect(PaymentFilterSchema.safeParse({ month: '11-2026' }).success).toBe(false);
  });
});
