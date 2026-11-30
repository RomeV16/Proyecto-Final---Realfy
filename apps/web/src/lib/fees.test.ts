import { describe, expect, it } from 'vitest';
import { PaymentMethod } from '@realfy/shared';
import {
  PAYMENT_METHODS,
  canCancelFee,
  canPayInstallment,
  canSettleToLessor,
  checkDraft,
  draftEstimate,
  draftFromPreview,
  feeBody,
  feePlace,
  installmentReceipt,
  isAdjusted,
  isRentalKind,
  newRowKey,
  paidInstallments,
  payCommissionFormSchema,
  payInstallmentFormSchema,
  type Fee,
  type FeeDraft,
  type FeeInstallment,
  type FeePreview,
} from './fees';

const CONTRACT = '11111111-1111-4111-8111-111111111111';
const TENANT = '22222222-2222-4222-8222-222222222222';
const LESSOR = '33333333-3333-4333-8333-333333333333';
const USER = '44444444-4444-4444-8444-444444444444';
const ACCOUNT = '55555555-5555-4555-8555-555555555555';

const preview = (o: Partial<FeePreview> = {}): FeePreview => ({
  kind: 'AltaAlquiler',
  basis: 'TotalContrato',
  baseAmount: '1200000.00',
  pct: '5',
  currency: 'ARS',
  payerMode: 'Reparto',
  payerChoice: 'Inquilino',
  payers: [{ role: 'Inquilino', personId: TENANT, name: 'Ana Inquilina', sharePct: '100' }],
  firstDueDate: '2026-11-01',
  installments: 2,
  adjustInstallments: true,
  vatMode: 'NoAplica',
  vatPct: '21',
  staffCommissionPct: '10',
  staffCommissionBase: 'Neto',
  contractId: CONTRACT,
  contractPeriodId: null,
  estimate: ['60000.00'],
  ...o,
});

const installment = (o: Partial<FeeInstallment> = {}): FeeInstallment => ({
  id: 'i1',
  n: 1,
  dueDate: '2026-11-01T00:00:00.000Z',
  amount: '30000',
  adjustedAmount: null,
  status: 'Pendiente',
  paidAt: null,
  paidAmount: null,
  settlement: null,
  receiptId: null,
  receipt: null,
  dueAmount: '30000.00',
  ...o,
});

describe('lectura', () => {
  it('distingue los honorarios de alquiler', () => {
    expect(isRentalKind('AltaAlquiler')).toBe(true);
    expect(isRentalKind('Renovacion')).toBe(true);
    expect(isRentalKind('Venta')).toBe(false);
  });

  it('la propiedad sale del contrato o de la operación', () => {
    expect(feePlace({ contract: { property: { title: 'Depto' } }, property: null })).toBe('Depto');
    expect(feePlace({ contract: null, property: { title: 'Lote' } })).toBe('Lote');
    expect(feePlace({})).toBe('');
  });

  it('cuenta las cuotas cobradas y marca la ajustada', () => {
    expect(paidInstallments({ installmentRows: [installment({ status: 'Pagada' }), installment()] })).toBe(1);
    expect(isAdjusted(installment())).toBe(false);
    expect(isAdjusted(installment({ dueAmount: '33000.00' }))).toBe(true);
  });

  it('solo se cobra una cuota pendiente de un honorario vigente; solo el locador descuenta de su cuenta', () => {
    expect(canPayInstallment(installment(), { status: 'Pendiente' })).toBe(true);
    expect(canPayInstallment(installment({ status: 'Pagada' }), { status: 'Parcial' })).toBe(false);
    expect(canPayInstallment(installment(), { status: 'Anulado' })).toBe(false);
    expect(canSettleToLessor('Locador')).toBe(true);
    expect(canSettleToLessor('Inquilino')).toBe(false);
  });

  it('se anula sin cobros ni comisiones pagadas', () => {
    const base = { status: 'Pendiente', installmentRows: [installment()], staffCommissions: [] as Fee['staffCommissions'] };
    expect(canCancelFee(base)).toBe(true);
    expect(canCancelFee({ ...base, status: 'Anulado' })).toBe(false);
    expect(canCancelFee({ ...base, installmentRows: [installment({ status: 'Pagada' })] })).toBe(false);
    expect(
      canCancelFee({
        ...base,
        staffCommissions: [
          { id: 'c', userId: USER, personId: null, pct: '10', baseAmount: '1', amount: '1', currency: 'ARS', paidAt: '2026-11-02', beneficiaryName: 'X' },
        ],
      }),
    ).toBe(false);
  });

  it('número del recibo de una cuota cobrada a la caja', () => {
    const rows = [installment({ n: 1, receipt: { id: 'r', series: 'RECIBO_COBRO', number: 42 } }), installment({ n: 2 })];
    expect(installmentReceipt({ installmentRows: rows }, 1)).toBe('00000042');
    expect(installmentReceipt({ installmentRows: rows }, 2)).toBeNull();
    const labelled = [installment({ n: 1, receipt: { id: 'r', series: 'RECIBO_COBRO_USD', number: 7, label: 'USD-00000007' } })];
    expect(installmentReceipt({ installmentRows: labelled }, 1)).toBe('USD-00000007');
  });
});

describe('alta', () => {
  const draft = (o: Partial<FeeDraft> = {}): FeeDraft => ({ ...draftFromPreview(preview(), 'es'), ...o });

  it('arma el formulario con la propuesta y conserva lo indicado', () => {
    const d = draftFromPreview(preview(), 'es', { notes: 'Pactado' });
    expect(d).toMatchObject({
      kind: 'AltaAlquiler',
      contractId: CONTRACT,
      contractPeriodId: '',
      propertyId: '',
      pct: '5',
      installments: '2',
      staffCommissionPct: '10',
      shares: [],
      staff: [],
      notes: 'Pactado',
    });
    expect(draftFromPreview(preview({ pct: null, basis: 'MontoFijo' }), 'es').pct).toBe('');
    expect(newRowKey()).not.toBe(newRowKey());
  });

  it('cuerpo de POST /fees: reparto con partes, coma decimal y filas de coorretaje y personal', () => {
    const body = feeBody(
      draft({
        payers: [
          { role: 'Inquilino', personId: TENANT, name: 'Ana', sharePct: '60' },
          { role: 'Locador', personId: LESSOR, name: 'Luis', sharePct: '40' },
        ],
        baseAmount: '1200000,50',
        shares: [{ key: 'a', counterparty: '  Otra Inmobiliaria ', pct: '20' }],
        staff: [{ key: 'b', userId: USER, pct: '10,5' }],
        notes: '  ',
      }),
      'es',
    );
    expect(body).toMatchObject({
      contractId: CONTRACT,
      contractPeriodId: null,
      propertyId: null,
      baseAmount: '1200000.50',
      pct: '5',
      vatPct: '0',
      installments: 2,
      adjustInstallments: true,
      payers: [
        { role: 'Inquilino', personId: TENANT, sharePct: '60' },
        { role: 'Locador', personId: LESSOR, sharePct: '40' },
      ],
      shares: [{ counterparty: 'Otra Inmobiliaria', pct: '20' }],
      staff: [{ userId: USER, pct: '10.5' }],
      notes: null,
    });
    expect(checkDraft(draft(), 'es').ok).toBe(true);
  });

  it('monto fijo sin porcentaje; una venta no ajusta cuotas; cada parte no lleva su parte', () => {
    const body = feeBody(
      draft({
        kind: 'Venta',
        contractId: '',
        basis: 'MontoFijo',
        pct: '3',
        payerMode: 'CadaParte',
        vatMode: 'Adicional',
        vatPct: '21',
        payers: [
          { role: 'Comprador', personId: TENANT, name: 'C', sharePct: '' },
          { role: 'Vendedor', personId: LESSOR, name: 'V', sharePct: '' },
        ],
      }),
      'es',
    );
    expect(body).toMatchObject({ pct: null, adjustInstallments: false, vatPct: '21', contractId: null });
    expect((body.payers as object[])[0]).toEqual({ role: 'Comprador', personId: TENANT });
  });

  it('valida con el esquema compartido y devuelve el primer campo con error', () => {
    expect(checkDraft(draft({ payers: [] }), 'es')).toEqual({ ok: false, field: 'payers' });
    expect(checkDraft(draft({ installments: '0' }), 'es')).toEqual({ ok: false, field: 'installments' });
    expect(checkDraft(draft({ baseAmount: 'abc' }), 'es')).toEqual({ ok: false, field: 'baseAmount', message: 'validation.numberFormat' });
  });

  it('CP-2952 — los importes y porcentajes del honorario se leen según el idioma', () => {
    // Lo que propone la API (`1200000.00`) se muestra en el idioma y vuelve igual.
    const es = draftFromPreview(preview({ baseAmount: '1200000.00', pct: '5.50', vatPct: '10.5', vatMode: 'Adicional' }), 'es');
    expect(es).toMatchObject({ baseAmount: '1200000', pct: '5,5', vatPct: '10,5' });
    const en = draftFromPreview(preview({ baseAmount: '1200000.00', pct: '5.50', vatPct: '10.5', vatMode: 'Adicional' }), 'en');
    expect(en).toMatchObject({ baseAmount: '1200000', pct: '5.5', vatPct: '10.5' });
    expect(feeBody(es, 'es')).toMatchObject({ baseAmount: '1200000.00', pct: '5.5', vatPct: '10.5' });
    expect(feeBody(en, 'en')).toMatchObject({ baseAmount: '1200000.00', pct: '5.5', vatPct: '10.5' });
    // «1.500» son mil quinientos en español; «65.5» es ambiguo y no se envía.
    expect(feeBody(draft({ baseAmount: '1.500' }), 'es')).toMatchObject({ baseAmount: '1500.00' });
    expect(feeBody(draft({ baseAmount: '1,500' }), 'en')).toMatchObject({ baseAmount: '1500.00' });
    expect(checkDraft(draft({ pct: '65.5' }), 'es')).toEqual({ ok: false, field: 'pct', message: 'validation.numberSeparator' });
    expect(checkDraft(draft({ pct: '65.5' }), 'en').ok).toBe(true);
    expect(checkDraft(draft({ pct: '65,5' }), 'en')).toEqual({ ok: false, field: 'pct', message: 'validation.numberSeparator' });
  });

  it('estima lo que paga cada uno, las cuotas, el coorretaje y la comisión del personal', () => {
    const estimate = draftEstimate(
      draft({
        payers: [
          { role: 'Inquilino', personId: TENANT, name: 'Ana', sharePct: '50' },
          { role: 'Locador', personId: LESSOR, name: 'Luis', sharePct: '50' },
        ],
        vatMode: 'Adicional',
        vatPct: '21',
        shares: [{ key: 'a', counterparty: 'Otra', pct: '20' }],
        staff: [{ key: 'b', userId: USER, pct: '10' }],
      }),
      'es',
    );
    // 5 % de 1.200.000 = 60.000, mitad cada uno, más 21 % de IVA.
    expect(estimate).toEqual({
      payers: [
        { total: '36300.00', installment: '18150.00' },
        { total: '36300.00', installment: '18150.00' },
      ],
      net: '60000.00',
      shares: ['12000.00'],
      staff: ['4800.00'],
    });
  });

  it('cada parte paga el porcentaje completo; monto fijo sin porcentaje', () => {
    const sale = draftEstimate(
      draft({
        payerMode: 'CadaParte',
        payers: [
          { role: 'Comprador', personId: TENANT, name: 'C', sharePct: '' },
          { role: 'Vendedor', personId: LESSOR, name: 'V', sharePct: '' },
        ],
        installments: '1',
      }),
      'es',
    );
    expect(sale?.payers).toEqual([
      { total: '60000.00', installment: '60000.00' },
      { total: '60000.00', installment: '60000.00' },
    ]);
    expect(draftEstimate(draft({ basis: 'MontoFijo', baseAmount: '100', pct: '', payers: [] }), 'es')?.payers).toEqual([
      { total: '100.00', installment: '50.00' },
    ]);
  });

  it('sin estimación mientras falte un número o no cierre el reparto', () => {
    expect(draftEstimate(draft({ baseAmount: '' }), 'es')).toBeNull();
    expect(draftEstimate(draft({ pct: 'x' }), 'es')).toBeNull();
    expect(draftEstimate(draft({ installments: '61' }), 'es')).toBeNull();
    expect(
      draftEstimate(
        draft({
          payers: [
            { role: 'Inquilino', personId: TENANT, name: 'Ana', sharePct: '50' },
            { role: 'Locador', personId: LESSOR, name: 'Luis', sharePct: '10' },
          ],
        }),
        'es',
      ),
    ).toBeNull();
  });
});

describe('cobro y pago', () => {
  it('cobro a la caja con cuenta e importe; a la cuenta del locador no manda cuenta', () => {
    const cash = payInstallmentFormSchema.safeParse({
      settlement: 'Caja',
      accountId: ACCOUNT,
      method: 'Transferencia',
      date: '2026-11-02',
      amount: '30.000,5',
      note: '',
    }, { locale: 'es' });
    expect(cash).toEqual({
      success: true,
      data: { settlement: 'Caja', accountId: ACCOUNT, method: 'Transferencia', date: '2026-11-02', amount: '30000.50', note: null },
    });
    const lessor = payInstallmentFormSchema.safeParse({
      settlement: 'CuentaLocador',
      accountId: ACCOUNT,
      method: 'Efectivo',
      date: '2026-11-02',
      amount: '',
      note: 'x',
    }, { locale: 'es' });
    expect(lessor.success && lessor.data).toMatchObject({ settlement: 'CuentaLocador', accountId: null, note: 'x' });
    expect(lessor.success && 'amount' in lessor.data).toBe(false);
  });

  it('un importe inválido o una comisión sin cuenta quedan marcados en su campo', () => {
    const bad = payInstallmentFormSchema.safeParse({ settlement: 'Caja', accountId: '', method: 'Efectivo', date: '2026-11-02', amount: '-3', note: '' }, { locale: 'es' });
    expect(bad.success).toBe(false);
    expect(!bad.success && bad.error.issues[0]).toEqual({ path: ['amount'], message: 'validation.numberNegative' });
    const ambiguous = payInstallmentFormSchema.safeParse({ settlement: 'Caja', accountId: '', method: 'Efectivo', date: '2026-11-02', amount: '65.5', note: '' }, { locale: 'es' });
    expect(!ambiguous.success && ambiguous.error.issues[0]).toEqual({ path: ['amount'], message: 'validation.numberSeparator' });
    const commission = payCommissionFormSchema.safeParse({ accountId: '', date: '2026-11-02', note: '' });
    expect(!commission.success && commission.error.issues[0].path).toEqual(['accountId']);
    expect(payCommissionFormSchema.safeParse({ accountId: ACCOUNT, date: '2026-11-02', note: ' ok ' })).toEqual({
      success: true,
      data: { accountId: ACCOUNT, date: '2026-11-02', note: 'ok' },
    });
  });
});

describe('medios de pago', () => {
  it('no ofrece el depósito aplicado, que lo registra el sistema', () => {
    expect(PAYMENT_METHODS).toContain(PaymentMethod.Transferencia);
    expect(PAYMENT_METHODS).not.toContain(PaymentMethod.AplicacionDeposito);
  });
});
