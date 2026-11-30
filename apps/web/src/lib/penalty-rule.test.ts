import { describe, expect, it } from 'vitest';
import { formToRule, isPercentMode, ruleToForm, shiftDecimal } from './penalty-rule';

describe('penalty-rule', () => {
  it('CP-2941 — el valor y los multiplicadores se muestran y se leen según el idioma', () => {
    const rule = { mode: 'daily_percent' as const, value: '0.0035', graceDays: 3, maxMultiplier: '2.5' };
    expect(ruleToForm(rule, 'es')).toMatchObject({ value: '0,35', maxMultiplier: '2,5' });
    expect(ruleToForm(rule, 'en')).toMatchObject({ value: '0.35', maxMultiplier: '2.5' });
    const typedEs = { ...ruleToForm(rule, 'es'), value: '1,5', maxMultiplier: '1,5' };
    expect(formToRule(typedEs, 'es')).toMatchObject({ ok: true, value: { value: '0.015', maxMultiplier: '1.5' } });
    const ambiguous = formToRule({ ...ruleToForm(rule, 'es'), value: '1.5' }, 'es');
    expect(ambiguous.ok).toBe(false);
    // CP-3032: «1.000» de tasa diaria y «2.000» de tope no son 1000 % ni 2000 veces.
    expect(formToRule({ ...ruleToForm(rule, 'es'), value: '1.000' }, 'es').ok).toBe(false);
    expect(formToRule({ ...ruleToForm(rule, 'es'), maxMultiplier: '2.000' }, 'es').ok).toBe(false);
    expect(formToRule({ ...ruleToForm(rule, 'es'), value: '101' }, 'es').ok).toBe(false);
    expect(formToRule({ ...ruleToForm(rule, 'es'), maxMultiplier: '100' }, 'es').ok).toBe(false);
  });

  it('CP-2941 — correr la coma decimal es exacto, sin coma flotante', () => {
    expect(shiftDecimal('0.003', 2)).toBe('0.3');
    expect(shiftDecimal('0.3', -2)).toBe('0.003');
    expect(shiftDecimal('25', 2)).toBe('2500');
    expect(shiftDecimal('0.07', 2)).toBe('7');
    expect(shiftDecimal('1.1', 2)).toBe('110');
    expect(shiftDecimal('abc', 2)).toBe('abc');
  });

  it('los modos de porcentaje se cargan en % por día', () => {
    expect(isPercentMode('daily_fixed')).toBe(false);
    expect(isPercentMode('max_bna_or_daily')).toBe(true);
    const form = ruleToForm({ mode: 'daily_percent', value: '0.003', graceDays: 2, maxMultiplier: '2.0' }, 'en');
    expect(form).toMatchObject({ mode: 'daily_percent', value: '0.3', graceDays: '2', maxMultiplier: '2' });
  });

  it('el monto fijo no se escala y sin regla rige el modo de la tasa BNA', () => {
    expect(ruleToForm({ mode: 'daily_fixed', value: '25', graceDays: 0, maxMultiplier: '2' }, 'en').value).toBe('25');
    expect(ruleToForm(null, 'en')).toMatchObject({ mode: 'max_bna_or_daily', value: '0.3', bnaMultiplier: '2', yearDays: '365' });
    expect(
      ruleToForm({ mode: 'max_bna_or_daily', value: '0.003', graceDays: 0, maxMultiplier: '2', bnaMultiplier: '3', yearDays: 360 }, 'en'),
    ).toMatchObject({ bnaMultiplier: '3', yearDays: '360' });
  });

  it('convierte el formulario a la regla de la API', () => {
    const result = formToRule({ ...ruleToForm(null, 'en'), graceDays: '5' }, 'en');
    expect(result).toEqual({
      ok: true,
      value: {
        mode: 'max_bna_or_daily',
        value: '0.003',
        graceDays: 5,
        maxMultiplier: '2',
        bnaMultiplier: '2',
        yearDays: 365,
        partialPaymentAllocation: 'RentaPrimero',
        roundingMode: 'Total',
        capBase: 'SaldoInicioMora',
        bnaRateKind: 'Nominal',
        missingRateBehavior: 'AplicarPiso',
      },
    });
    const fixed = formToRule({ ...ruleToForm(null, 'en'), mode: 'daily_fixed', value: '25', graceDays: '0', bnaMultiplier: '', yearDays: '' }, 'en');
    // las opciones de la tasa BNA no viajan en los demás modos
    expect(fixed).toEqual({
      ok: true,
      value: { mode: 'daily_fixed', value: '25', graceDays: 0, maxMultiplier: '2', partialPaymentAllocation: 'RentaPrimero', roundingMode: 'Total', capBase: 'SaldoInicioMora' },
    });
  });

  it('marca los campos inválidos', () => {
    const result = formToRule({ ...ruleToForm(null, 'en'), value: 'abc', graceDays: '', yearDays: '12' }, 'en');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.errors).sort()).toEqual(['graceDays', 'value', 'yearDays']);
  });

  it('lleva las opciones elegidas de ida y vuelta', () => {
    const rule = {
      mode: 'max_bna_or_daily' as const,
      value: '0.003',
      graceDays: 1,
      maxMultiplier: '2',
      bnaMultiplier: '2',
      yearDays: 360 as const,
      bnaRateKind: 'Efectiva' as const,
      partialPaymentAllocation: 'PunitorioPrimero' as const,
      roundingMode: 'Diario' as const,
      capBase: 'TotalOriginal' as const,
      missingRateBehavior: 'Bloquear' as const,
    };
    expect(formToRule(ruleToForm(rule, 'en'), 'en')).toEqual({ ok: true, value: rule });
    expect(formToRule(ruleToForm(rule, 'es'), 'es')).toEqual({ ok: true, value: rule });
  });

  it('un valor que no es número se deja tal cual', () => {
    expect(ruleToForm({ mode: 'daily_percent', value: 'x', graceDays: 0, maxMultiplier: '2' }, 'en').value).toBe('x');
  });
});
