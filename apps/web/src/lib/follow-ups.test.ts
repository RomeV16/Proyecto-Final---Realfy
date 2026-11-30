import { describe, expect, it } from 'vitest';
import {
  dayAfter,
  oralExtensionFormSchema,
  periodEnd,
  renewFormSchema,
  suggestedRenewalFee,
  type RenewFormValues,
} from './follow-ups';

const base: RenewFormValues = {
  start: '2027-01-01',
  end: '2028-12-31',
  rent: '200000',
  adjustmentType: '',
  adjustmentPeriod: 'Trimestral',
  customPct: '',
  guarantorPersonIds: [],
  feeAmount: '',
  feeCurrency: 'ARS',
  signedAt: '',
  notes: '',
};

describe('fechas de la renovación', () => {
  it('dayAfter pasa al día siguiente, también entre meses y años', () => {
    expect(dayAfter('2026-12-31T00:00:00.000Z')).toBe('2027-01-01');
    expect(dayAfter('2028-02-28')).toBe('2028-02-29');
  });

  it('periodEnd termina un día antes del mismo día N meses después', () => {
    expect(periodEnd('2027-01-01', 24)).toBe('2028-12-31');
    expect(periodEnd('2027-03-15', 12)).toBe('2028-03-14');
  });

  it('periodEnd corre un 31 al último día del mes más corto', () => {
    expect(periodEnd('2026-08-31', 6)).toBe('2027-02-27');
  });
});

describe('formulario de prórroga', () => {
  it('acepta fecha y nota, y devuelve el error en el campo que falla', () => {
    expect(oralExtensionFormSchema.safeParse({ until: '2027-03-31', note: ' Hablado ' })).toEqual({
      success: true,
      data: { until: '2027-03-31', note: 'Hablado' },
    });
    const bad = oralExtensionFormSchema.safeParse({ until: '', note: '' });
    expect(bad.success).toBe(false);
    if (!bad.success) {
      expect(bad.error.issues.map((i) => i.message).sort()).toEqual(['followUps.errors.note', 'followUps.errors.until']);
    }
  });
});

describe('formulario de renovación', () => {
  it('arma el cuerpo mínimo: fechas y alquiler', () => {
    expect(renewFormSchema.safeParse(base)).toEqual({
      success: true,
      data: { start: '2027-01-01', end: '2028-12-31', rent: '200000.00' },
    });
  });

  it('suma la regla, los garantes, los honorarios y las notas cuando se completan', () => {
    const result = renewFormSchema.safeParse({
      ...base,
      rent: '200.000,50',
      adjustmentType: 'FixedPercent',
      adjustmentPeriod: 'Semestral',
      customPct: '12',
      guarantorPersonIds: ['0d9bdf7e-8f4c-4a52-9d8e-5b3b4a6b3c11'],
      feeAmount: '96000',
      feeCurrency: 'USD',
      signedAt: '2026-12-20',
      notes: ' Dos años ',
    });
    expect(result).toEqual({
      success: true,
      data: {
        start: '2027-01-01',
        end: '2028-12-31',
        rent: '200000.50',
        adjustment: { adjustmentType: 'FixedPercent', adjustmentPeriod: 'Semestral', customPct: '12' },
        guarantorPersonIds: ['0d9bdf7e-8f4c-4a52-9d8e-5b3b4a6b3c11'],
        fee: { amount: '96000.00', currency: 'USD' },
        signedAt: '2026-12-20',
        notes: 'Dos años',
      },
    });
  });

  it('un tipo distinto del porcentaje fijo no manda el porcentaje', () => {
    const result = renewFormSchema.safeParse({ ...base, adjustmentType: 'IPC', customPct: '99' });
    expect(result).toMatchObject({ success: true, data: { adjustment: { adjustmentType: 'IPC', adjustmentPeriod: 'Trimestral' } } });
    if (result.success) expect((result.data.adjustment as Record<string, unknown>).customPct).toBeUndefined();
  });

  it('manda cada error al campo del formulario que corresponde', () => {
    const bad = renewFormSchema.safeParse({ ...base, rent: '', end: '2027-01-01', adjustmentType: 'FixedPercent', customPct: '' });
    expect(bad.success).toBe(false);
    if (!bad.success) {
      const keys = bad.error.issues.map((i) => i.message);
      expect(keys).toContain('followUps.errors.rent');
      expect(keys).toContain('followUps.errors.end');
      expect(keys.every((k) => k.startsWith('followUps.errors.'))).toBe(true);
    }
  });

  it('CP-2944 — un alquiler que no se lee en el idioma se explica y no se manda', () => {
    const ambiguous = renewFormSchema.safeParse({ ...base, rent: '65.5' }, { locale: 'es' });
    expect(ambiguous).toEqual({ success: false, error: { issues: [{ path: ['rent'], message: 'validation.numberSeparator' }] } });
    expect(renewFormSchema.safeParse({ ...base, rent: '1.500' }, { locale: 'es' })).toMatchObject({ success: true, data: { rent: '1500.00' } });
    expect(renewFormSchema.safeParse({ ...base, rent: '1,500' }, { locale: 'en' })).toMatchObject({ success: true, data: { rent: '1500.00' } });
  });
});

describe('suggestedRenewalFee', () => {
  it('es el porcentaje del alquiler por los meses del período, con dos decimales', () => {
    expect(suggestedRenewalFee('150000', '2027-01-01', '2028-12-31', 5, 'es')).toBe('180000.00');
    expect(suggestedRenewalFee('123.456,78', '2027-01-01', '2027-12-31', 5, 'es')).toBe('74074.07');
  });

  it('sin porcentaje, alquiler válido o fechas válidas no hay sugerencia', () => {
    expect(suggestedRenewalFee('150000', '2027-01-01', '2028-12-31', null, 'es')).toBeNull();
    expect(suggestedRenewalFee('150000', '2027-01-01', '2028-12-31', 0, 'es')).toBeNull();
    expect(suggestedRenewalFee('', '2027-01-01', '2028-12-31', 5, 'es')).toBeNull();
    expect(suggestedRenewalFee('150000', '', '2028-12-31', 5, 'es')).toBeNull();
    expect(suggestedRenewalFee('150000', '2027-01-01', 'x', 5, 'es')).toBeNull();
    expect(suggestedRenewalFee('150000', '2027-01-01', '2027-01-05', 5, 'es')).toBeNull();
  });
});
