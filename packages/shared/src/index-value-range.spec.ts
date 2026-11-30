import { IndexType } from './enums';
import {
  INDEX_VARIATION_MAX,
  INDEX_VARIATION_MIN,
  indexValueOutOfRange,
  isMonthlyVariationIndex,
} from './index-value-range';

describe('rango razonable de un índice cargado a mano (CP-3471)', () => {
  it('IPC, CVS y CER son variaciones mensuales en %; ICL, UVA y la tasa del BNA no', () => {
    for (const type of [IndexType.IPC, IndexType.CVS, IndexType.CER]) expect(isMonthlyVariationIndex(type)).toBe(true);
    for (const type of [IndexType.ICL, IndexType.UVA, IndexType.TasaActivaBNA]) expect(isMonthlyVariationIndex(type)).toBe(false);
  });

  it('los niveles del índice cargados como si fueran la variación se rechazan (el caso de la demo)', () => {
    for (const nivel of ['117.44', '122.25', '127', '155.58', '100', '61']) {
      expect(indexValueOutOfRange(IndexType.IPC, nivel)).toBe(true);
    }
  });

  it('no rechaza ningún dato real: negativos chicos, los de las fuentes del repo y el máximo histórico del IPC (25,5 % en diciembre de 2023)', () => {
    for (const real of ['-2.5', '-0.2', '0', '1.5', '1.9', '2.7', '4.2', '8.831921', '12.8', '20.6', '25.5', '25.500000']) {
      expect(indexValueOutOfRange(IndexType.IPC, real)).toBe(false);
    }
    for (const type of [IndexType.CVS, IndexType.CER]) expect(indexValueOutOfRange(type, '3.4')).toBe(false);
  });

  it('los bordes valen: el mínimo y el máximo se aceptan y un paso más allá se rechaza, con decimales exactos', () => {
    expect(INDEX_VARIATION_MIN).toBe('-10');
    expect(INDEX_VARIATION_MAX).toBe('60');
    expect(indexValueOutOfRange(IndexType.IPC, '60')).toBe(false);
    expect(indexValueOutOfRange(IndexType.IPC, '60.000000')).toBe(false);
    expect(indexValueOutOfRange(IndexType.IPC, '60.000001')).toBe(true);
    expect(indexValueOutOfRange(IndexType.IPC, '-10')).toBe(false);
    expect(indexValueOutOfRange(IndexType.IPC, '-10.000001')).toBe(true);
    expect(indexValueOutOfRange(IndexType.IPC, '-100')).toBe(true);
  });

  it('los índices de nivel y la tasa del BNA no se limitan: un ICL de 1250 o una TNA de 140 son valores normales', () => {
    expect(indexValueOutOfRange(IndexType.ICL, '1250.5')).toBe(false);
    expect(indexValueOutOfRange(IndexType.UVA, '1881.02')).toBe(false);
    expect(indexValueOutOfRange(IndexType.TasaActivaBNA, '140')).toBe(false);
  });

  it('un texto que no es un decimal no se juzga: lo rechaza el formato, no el rango', () => {
    expect(indexValueOutOfRange(IndexType.IPC, 'abc')).toBe(false);
    expect(indexValueOutOfRange(IndexType.IPC, '')).toBe(false);
  });
});
