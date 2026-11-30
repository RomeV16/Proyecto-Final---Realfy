import { documentSearchConditions } from './document-search';

const cuits = (word: string) => documentSearchConditions(word).flatMap((c: any) => (c.cuit ? [c.cuit] : []));
const cuitFragments = (word: string): string[] => cuits(word).map((c: any) => c.contains);
const dnis = (word: string): string[] => documentSearchConditions(word).flatMap((c: any) => (c.dni ? [c.dni.contains] : []));

describe('documentSearchConditions (CP-3302)', () => {
  it('un CUIT completo se compara por igualdad con sus dos formas guardadas, como lo haya escrito la persona', () => {
    for (const word of ['20123456786', '20-12345678-6', '20.12345678.6']) {
      expect(cuits(word)).toEqual([{ in: ['20-12345678-6', '20123456786'] }]);
    }
  });

  it('un fragmento del CUIT se busca con cada forma en que puede aparecer dentro de la forma única, y solo con dígitos', () => {
    expect(cuitFragments('2012345')).toEqual(expect.arrayContaining(['2012345', '20-12345']));
    expect(cuitFragments('56786')).toEqual(expect.arrayContaining(['56786', '5678-6']));
    expect(cuitFragments('678-6')).toEqual(expect.arrayContaining(['6786', '678-6']));
    // Alguno de los fragmentos aparece dentro del CUIT guardado, y no hay repetidos.
    const stored = '20-12345678-6';
    for (const fragment of ['2012345', '12345678', '678-6', '0-1']) {
      const found = cuitFragments(fragment);
      expect(found.some((f) => stored.includes(f))).toBe(true);
      expect(new Set(found).size).toBe(found.length);
    }
  });

  it('un DNI se busca sin puntos y con los puntos de los miles de un DNI de 7 u 8 dígitos', () => {
    expect(dnis('28999888')).toEqual(expect.arrayContaining(['28999888', '28.999.888']));
    expect(dnis('28.999.888')).toEqual(expect.arrayContaining(['28999888', '28.999.888']));
    expect(dnis('1234567')).toEqual(expect.arrayContaining(['1234567', '1.234.567']));
    expect(dnis('999888')).toEqual(expect.arrayContaining(['999888', '999.888']));
    // Más largo que un DNI: solo el CUIT.
    expect(dnis('201234567')).toEqual([]);
    expect(dnis('20123456786')).toEqual([]);
  });

  it('lo que no es un número de documento no agrega condiciones', () => {
    for (const word of ['Pérez', 'juan@test.com', '-', '20-1234x', '']) {
      expect(documentSearchConditions(word)).toEqual([]);
    }
    // Más dígitos que un CUIT: nada que comparar.
    expect(documentSearchConditions('201234567861')).toEqual([]);
  });
});
