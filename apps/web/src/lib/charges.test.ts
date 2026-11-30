import { describe, expect, it } from 'vitest';
import { chargeActions, chargeAmountIssue, chargeBody, chargeFormSchema, chargeMonth, readChargeAmount, cancelNeedsReason, isOldRentCharge } from './charges';

describe('readChargeAmount', () => {
  it('lee como se escribe en el idioma, con signo y hasta 2 decimales', () => {
    expect(readChargeAmount('8000,50', 'es')).toBe('8000.50');
    expect(readChargeAmount('8.000,50', 'es')).toBe('8000.50');
    expect(readChargeAmount('-3000', 'es')).toBe('-3000.00');
    expect(readChargeAmount('1.500', 'es')).toBe('1500.00');
    expect(readChargeAmount('8,000.50', 'en')).toBe('8000.50');
    expect(readChargeAmount('-1,500', 'en')).toBe('-1500.00');
  });

  it('rechaza cero, vacío, más de 2 decimales, el punto ambiguo y texto', () => {
    expect(readChargeAmount('0', 'es')).toBeNull();
    expect(readChargeAmount('0,00', 'es')).toBeNull();
    expect(readChargeAmount('', 'es')).toBeNull();
    expect(readChargeAmount('1,234', 'es')).toBeNull();
    expect(readChargeAmount('65.5', 'es')).toBeNull();
    expect(readChargeAmount('65,5', 'en')).toBeNull();
    expect(readChargeAmount('mucho', 'es')).toBeNull();
  });

  it('con la moneda del campo, solo vale su símbolo', () => {
    expect(readChargeAmount('$ 1.500,00', 'es', 'ARS')).toBe('1500.00');
    expect(readChargeAmount('US$ 1.500,00', 'es', 'ARS')).toBeNull();
    expect(readChargeAmount('$ 1.500,00', 'es')).toBeNull();
  });

  it('el mensaje dice por qué: formato, cero o moneda', () => {
    expect(chargeAmountIssue('65.5', 'es')).toBe('validation.numberSeparator');
    expect(chargeAmountIssue('0,00', 'es')).toBe('charges.bulk.validation.amount');
    expect(chargeAmountIssue('US$ 100', 'es', 'ARS')).toBe('validation.numberCurrencyMismatch');
    expect(chargeAmountIssue('', 'es')).toBeNull();
    expect(chargeAmountIssue('1.500,00', 'es')).toBeNull();
  });
});

describe('chargeBody', () => {
  it('arma el cuerpo de la API desde los valores del formulario', () => {
    const body = chargeBody({
      contractId: 'c1',
      propertyId: '',
      chargedTo: 'Inquilino',
      lessorPersonId: 'les-1',
      kind: 'Reparacion',
      description: ' Canilla ',
      amount: '8000,50',
      currency: 'ARS',
      beneficiary: 'Locador',
      incurredAt: '20/10/2026',
      targetPeriod: '2026-11',
      installments: '3',
      notes: '',
    }, 'es');
    expect(body).toEqual({
      contractId: 'c1',
      propertyId: undefined,
      chargedTo: 'Inquilino',
      lessorPersonId: null,
      kind: 'Reparacion',
      description: 'Canilla',
      amount: '8000.50',
      currency: 'ARS',
      beneficiary: 'Locador',
      incurredAt: '2026-10-20',
      targetPeriod: '2026-11',
      installments: 3,
      notes: null,
    });
  });

  it('el locador solo viaja en un gasto al locador', () => {
    const base = { description: 'x', amount: '1', incurredAt: '2026-10-20', kind: 'Otro', lessorPersonId: 'les-1' };
    expect(chargeBody({ ...base, chargedTo: 'Locador' }, 'es').lessorPersonId).toBe('les-1');
    expect(chargeBody({ ...base, chargedTo: 'Locador', lessorPersonId: '' }, 'es').lessorPersonId).toBeNull();
  });

  it('lo vacío queda sin valor para que mande el esquema', () => {
    const body = chargeBody({ chargedTo: 'Locador', kind: 'Otro', description: 'x', amount: '1', incurredAt: '2026-10-20' }, 'es');
    expect(body).toMatchObject({ contractId: null, propertyId: undefined, currency: undefined, installments: undefined, targetPeriod: null });
  });
});

describe('chargeFormSchema', () => {
  const valid = {
    contractId: '11111111-1111-4111-8111-111111111111',
    propertyId: '',
    chargedTo: 'Inquilino',
    lessorPersonId: '',
    kind: 'Reparacion',
    description: 'Canilla',
    amount: '8000,50',
    currency: 'ARS',
    beneficiary: 'Locador',
    incurredAt: '2026-10-20',
    targetPeriod: '',
    installments: '1',
    notes: '',
  };

  it('acepta un cargo completo', () => {
    const result = chargeFormSchema.safeParse(valid);
    expect(result.success).toBe(true);
  });

  it('marca cada campo inválido con su clave de mensaje', () => {
    const result = chargeFormSchema.safeParse({ ...valid, contractId: '', amount: '', description: '', incurredAt: 'ayer' });
    expect(result.success).toBe(false);
    if (result.success) return;
    const messages = Object.fromEntries(result.error.issues.map((i) => [String(i.path[0]), i.message]));
    expect(messages).toMatchObject({
      contractId: 'charges.errors.contractId',
      amount: 'charges.errors.amount',
      description: 'charges.errors.description',
      incurredAt: 'charges.errors.incurredAt',
    });
  });

  it('sin contrato ni propiedad pide elegir uno', () => {
    const result = chargeFormSchema.safeParse({ ...valid, chargedTo: 'Locador', contractId: '' });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues[0].message).toBe('charges.errors.propertyId');
  });
});

describe('chargeActions', () => {
  it('un cargo al inquilino que pide anticipo se puede forzar o marcar cobrado', () => {
    expect(chargeActions({ status: 'Pendiente', chargedTo: 'Inquilino', requiresUpfront: true })).toEqual([
      'forceImpute',
      'markPaidUpfront',
      'cancel',
    ]);
    expect(chargeActions({ status: 'Pendiente', chargedTo: 'Inquilino', requiresUpfront: false })).toEqual([
      'markPaidUpfront',
      'cancel',
    ]);
  });

  it('un cargo al locador solo se anula; uno imputado se libera; el resto no tiene acciones', () => {
    expect(chargeActions({ status: 'Pendiente', chargedTo: 'Locador', requiresUpfront: false })).toEqual(['cancel']);
    expect(chargeActions({ status: 'Imputado', chargedTo: 'Inmobiliaria', requiresUpfront: false })).toEqual(['release']);
    expect(chargeActions({ status: 'Imputado', chargedTo: 'Inquilino', requiresUpfront: false })).toEqual(['release']);
    expect(chargeActions({ status: 'Anulado', chargedTo: 'Inquilino', requiresUpfront: false })).toEqual([]);
    expect(chargeActions({ status: 'CobradoAnticipado', chargedTo: 'Inquilino', requiresUpfront: false })).toEqual([]);
  });
});

describe('chargeActions: gasto de la inmobiliaria', () => {
  it('un cargo pendiente a la inmobiliaria se registra como gasto o se anula', () => {
    expect(chargeActions({ status: 'Pendiente', chargedTo: 'Inmobiliaria', requiresUpfront: false })).toEqual([
      'agencyExpense',
      'cancel',
    ]);
  });
});

describe('cargos del mecanismo anterior (CP-3233)', () => {
  const old = { kind: 'AjusteRetroactivo', sourceType: 'ContractAdjustment', forPeriod: null, contractId: 'c1' };
  it('un ajuste retroactivo del sistema sin mes es del mecanismo anterior y su anulación pide motivo', () => {
    expect(isOldRentCharge(old)).toBe(true);
    expect(cancelNeedsReason(old)).toBe(true);
    expect(isOldRentCharge({ ...old, forPeriod: '2026-12-01T00:00:00.000Z' })).toBe(false);
    expect(isOldRentCharge({ ...old, contractId: null })).toBe(false);
    expect(cancelNeedsReason({ kind: 'Reparacion', sourceType: null, forPeriod: null, contractId: 'c1' })).toBe(false);
  });
  it('sin Admin o Gerente no se ofrece anularlo', () => {
    const row = { status: 'Pendiente', chargedTo: 'Inquilino', requiresUpfront: false, ...old } as const;
    expect(chargeActions(row, false)).toEqual(['markPaidUpfront']);
    expect(chargeActions(row, true)).toEqual(['markPaidUpfront', 'cancel']);
  });
});

describe('chargeMonth', () => {
  it('muestra el mes de imputación o, sin él, el del gasto', () => {
    expect(chargeMonth({ targetPeriod: '2026-12-01T00:00:00.000Z', incurredAt: '2026-10-20T00:00:00.000Z' })).toBe('2026-12');
    expect(chargeMonth({ targetPeriod: null, incurredAt: '2026-10-20T00:00:00.000Z' })).toBe('2026-10');
  });
});
