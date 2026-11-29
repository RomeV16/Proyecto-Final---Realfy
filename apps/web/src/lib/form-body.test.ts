import { describe, expect, it } from 'vitest';
import { optionalCoordinate, optionalList, optionalNumber, optionalText, withoutUndefined } from './form-body';

describe('form-body', () => {
  it('CP-2150 — un texto vacío se omite al crear y es null al editar', () => {
    expect(optionalText('  ', 'create')).toBeUndefined();
    expect(optionalText('', 'edit')).toBeNull();
    expect(optionalText(undefined, 'edit')).toBeNull();
    expect(optionalText(' Belgrano ', 'edit')).toBe('Belgrano');
  });

  it('CP-2150 — un número vacío se omite al crear y es null al editar; el cero se conserva', () => {
    expect(optionalNumber('', 'create', 'es')).toBeUndefined();
    expect(optionalNumber('', 'edit', 'es')).toBeNull();
    expect(optionalNumber('0', 'edit', 'es')).toBe(0);
    expect(optionalNumber('65,5', 'edit', 'es')).toBe(65.5);
    expect(optionalNumber('1.500', 'edit', 'es')).toBe(1500);
    expect(optionalNumber(' 1.500,25 ', 'create', 'es')).toBe(1500.25);
    expect(optionalNumber('65.5', 'edit', 'en')).toBe(65.5);
    expect(optionalNumber('1,500', 'edit', 'en')).toBe(1500);
  });

  it('CP-2166 — un número que no se puede interpretar nunca se manda como null', () => {
    for (const text of ['abc', '1e3', '65.5', '1,500.25', '65,5m2']) {
      expect(() => optionalNumber(text, 'edit', 'es')).toThrow();
    }
    expect(() => optionalNumber('65,5', 'edit', 'en')).toThrow();
    expect(() => optionalNumber('2,5', 'edit', 'es', { integer: true })).toThrow();
    expect(() => optionalNumber('0', 'edit', 'es', { positive: true })).toThrow();
  });

  it('CP-2451 — latitud y longitud: punto siempre y sin tope de decimales', () => {
    expect(optionalCoordinate('-34.60371234567', 'edit', 90)).toBe(-34.60371234567);
    expect(optionalCoordinate('', 'edit', 90)).toBeNull();
    expect(() => optionalCoordinate('-34,6', 'edit', 90)).toThrow();
  });

  it('CP-2150 — una lista vacía se omite al crear y es [] al editar', () => {
    expect(optionalList([], 'create')).toBeUndefined();
    expect(optionalList([], 'edit')).toEqual([]);
    expect(optionalList(['a'], 'edit')).toEqual(['a']);
  });

  it('CP-2150 — withoutUndefined conserva los null', () => {
    expect(withoutUndefined({ a: undefined, b: null, c: 0, d: '' })).toEqual({ b: null, c: 0, d: '' });
  });
});
