import { cuitLine, isPrintableCuit, printableCuit } from './tenant-cuit';

describe('CUIT imprimible de la inmobiliaria', () => {
  it('CP-2249 — solo se imprime uno con el formato y el dígito verificador correctos', () => {
    expect(printableCuit('30-71234567-4')).toBeNull(); // dígito verificador incorrecto
    expect(printableCuit('30-71234567-1')).toBe('30-71234567-1');
    expect(printableCuit(' 30-71234567-1 ')).toBe('30-71234567-1');
    for (const bad of [null, undefined, '', '   ', '00-12345678-0', '30712345671', '30-7123456-73', 'abc']) {
      expect(printableCuit(bad as string | null | undefined)).toBeNull();
      expect(isPrintableCuit(bad as string | null | undefined)).toBe(false);
    }
  });

  it('la línea del documento se omite si no hay un CUIT imprimible y nunca dice «null» ni queda vacía', () => {
    expect(cuitLine('30-71234567-1')).toBe('CUIT: 30-71234567-1');
    expect(cuitLine('30-71234567-4')).toBeNull();
    expect(cuitLine(null)).toBeNull();
    expect(cuitLine('')).toBeNull();
  });
});
