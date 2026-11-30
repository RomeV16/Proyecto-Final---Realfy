import { describe, expect, it, vi } from 'vitest';
import { InvalidAmountError, isPositiveAmount, newRequestId, subtractAmounts, sumAmounts } from './money';
import { today } from './today';

describe('importes exactos en la pantalla (DEF-254, CP-1840)', () => {
  it('250000.30 - 100000.10 da 150000.20, no 150000.19999999998', () => {
    expect(250000.3 - 100000.1).not.toBe(150000.2);
    expect(subtractAmounts('250000.30', '100000.10')).toBe('150000.20');
    expect(subtractAmounts(250000.3, 100000.1)).toBe('150000.20');
  });

  it('suma sin residuos; un vacío es cero y un texto que no es número es un error visible (DEF-278)', () => {
    expect(sumAmounts(['0.1', '0.2'])).toBe('0.30');
    expect(sumAmounts([null, undefined, '', '5'])).toBe('5.00');
    expect(sumAmounts([])).toBe('0.00');
    expect(() => sumAmounts(['x', '5'])).toThrow(InvalidAmountError);
    expect(() => subtractAmounts('1.234,56', 0)).toThrow('Importe inválido: 1.234,56');
    expect(() => isPositiveAmount(Number.NaN)).toThrow(InvalidAmountError);
  });

  it('un saldo de un centésimo de centavo de residuo no es saldo: se compara exacto', () => {
    expect(isPositiveAmount(subtractAmounts('100.00', '100.00'))).toBe(false);
    expect(isPositiveAmount('0.01')).toBe(true);
    expect(isPositiveAmount('-1')).toBe(false);
  });

  it('una clave de idempotencia por envío, con forma de uuid', () => {
    const a = newRequestId();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(newRequestId()).not.toBe(a);
  });

  it('CP-2928: sin crypto.randomUUID (contexto no seguro) arma el uuid v4 con getRandomValues', () => {
    vi.stubGlobal('crypto', { getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto) });
    try {
      const a = newRequestId();
      expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(newRequestId()).not.toBe(a);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('"hoy" de los formularios (DEF-261, CP-1841)', () => {
  it('a las 22 de Buenos Aires sigue siendo hoy (la fecha UTC ya es mañana)', () => {
    const night = new Date('2026-11-30T01:30:00.000Z'); // 29/11 22:30 en Buenos Aires
    expect(night.toISOString().slice(0, 10)).toBe('2026-11-30');
    expect(today(night)).toBe('2026-11-29');
  });

  it('a la mañana coincide con la fecha UTC', () => {
    expect(today(new Date('2026-11-29T12:00:00.000Z'))).toBe('2026-11-29');
  });
});
