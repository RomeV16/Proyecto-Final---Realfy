import { describe, expect, it } from 'vitest';
import { compensationFormSchema } from './cash';
import { renewFormSchema } from './follow-ups';
import { paymentFormSchema } from './ticket-repairs';

const UUID = '0d9bdf7e-8f4c-4a52-9d8e-5b3b4a6b3c11';
const OTHER = '1e9bdf7e-8f4c-4a52-9d8e-5b3b4a6b3c22';

/** Mensaje de error de un campo (o `null` si el esquema lo acepta). */
function errorOf(result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }, field: string): string | null {
  if (result.success) return null;
  return result.error?.issues.find((issue) => issue.path[0] === field)?.message ?? null;
}

describe('CP-3159 los formularios de liquidaciones, renovación y reparaciones pasan la moneda del campo', () => {
  const compensation = { fromLessorId: UUID, toLessorId: OTHER, amount: '', note: '' };
  const schema = compensationFormSchema(UUID, false);

  it('compensación: en pesos vale «$ 1.500,00» y «US$ 1.500,00» se rechaza con su motivo', () => {
    const ok = schema.safeParse({ ...compensation, amount: '$ 1.500,00' }, { locale: 'es', currency: 'ARS' });
    expect(ok.success).toBe(true);
    if (ok.success) expect(ok.data.amount).toBe('1500.00');
    const other = schema.safeParse({ ...compensation, amount: 'US$ 1.500,00' }, { locale: 'es', currency: 'ARS' });
    expect(errorOf(other, 'amount')).toBe('validation.numberCurrencyMismatch');
  });

  it('compensación: sin moneda conocida se rechaza todo símbolo («escribí solo el número»)', () => {
    const result = schema.safeParse({ ...compensation, amount: '$ 1.500,00' }, { locale: 'es' });
    expect(errorOf(result, 'amount')).toBe('validation.numberNoSymbol');
  });

  it('compensación: el importe en blanco no manda importe (compensa su parte)', () => {
    const result = schema.safeParse(compensation, { locale: 'es', currency: 'ARS' });
    expect(result.success).toBe(true);
    if (result.success) expect('amount' in result.data).toBe(false);
  });

  const pay = { accountId: UUID, amount: '', date: '2026-11-01', note: '' };

  it('pago de una reparación: «1.500,50» es 1500.50 y el símbolo de otra moneda se rechaza', () => {
    const ok = paymentFormSchema.safeParse({ ...pay, amount: '1.500,50' }, { locale: 'es', currency: 'ARS' });
    expect(ok.success).toBe(true);
    if (ok.success) expect(ok.data.amount).toBe('1500.50');
    expect(errorOf(paymentFormSchema.safeParse({ ...pay, amount: 'US$ 100' }, { locale: 'es', currency: 'ARS' }), 'amount')).toBe('validation.numberCurrencyMismatch');
    expect(errorOf(paymentFormSchema.safeParse({ ...pay, amount: '1.500,50' }, { locale: 'en', currency: 'ARS' }), 'amount')).toBe('validation.numberSeparator');
  });

  const renew = {
    start: '2026-12-01',
    end: '2028-11-30',
    rent: '',
    adjustmentType: '',
    adjustmentPeriod: 'Trimestral',
    customPct: '',
    guarantorPersonIds: [] as string[],
    feeAmount: '',
    feeCurrency: 'USD',
    rentCurrency: 'ARS',
    signedAt: '',
    notes: '',
  };

  it('renovación: el alquiler se escribe en la moneda del contrato y el honorario en la suya', () => {
    const context = { locale: 'es', currency: { rent: 'ARS', feeAmount: 'USD' } };
    const ok = renewFormSchema.safeParse({ ...renew, rent: '$ 450.000,00', feeAmount: 'US$ 500,00' }, context);
    expect(ok.success).toBe(true);
    if (ok.success) expect(ok.data).toMatchObject({ rent: '450000.00', fee: { amount: '500.00', currency: 'USD' } });
  });

  it('renovación: el símbolo del honorario no vale en el alquiler y al revés', () => {
    const context = { locale: 'es', currency: { rent: 'ARS', feeAmount: 'USD' } };
    const wrongRent = renewFormSchema.safeParse({ ...renew, rent: 'US$ 450.000,00' }, context);
    expect(errorOf(wrongRent, 'rent')).toBe('validation.numberCurrencyMismatch');
    const wrongFee = renewFormSchema.safeParse({ ...renew, rent: '450.000', feeAmount: '$ 500,00' }, context);
    expect(errorOf(wrongFee, 'feeAmount')).toBe('validation.numberCurrencyMismatch');
  });
});
