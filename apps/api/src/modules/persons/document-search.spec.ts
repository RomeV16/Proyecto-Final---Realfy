import { piiKeyRegistry } from '../../common/pii/pii-key-registry';
import { fakeIndexDb, testIndex, testKeyring } from '../../common/pii/pii.testing';
import { documentSearchConditions, documentSearchKeys } from './document-search';

beforeAll(() => piiKeyRegistry.load(testKeyring()));
afterAll(() => piiKeyRegistry.clear());

const T = 't1';
const conditions = (...words: string[]) => documentSearchConditions(fakeIndexDb(), T, ...words);
const dni = (key: string) => testIndex(T, 'dni', key);
const cuit = (key: string) => testIndex(T, 'cuit', key);

describe('documentSearchKeys (CP-3302)', () => {
  it('un DNI de 7 u 8 dígitos se normaliza sin puntos, espacios ni ceros a la izquierda', () => {
    for (const word of ['12345678', '12.345.678', '12 345 678', '012345678']) expect(documentSearchKeys(word)).toEqual({ cuit: [], dni: ['12345678'] });
    expect(documentSearchKeys('1.234.567')).toEqual({ cuit: [], dni: ['1234567'] });
  });

  it('un CUIT o CUIL de 11 dígitos busca por CUIT y, si es de una persona física, por el DNI que trae', () => {
    for (const word of ['20123456786', '20-12345678-6', '20.12345678.6']) {
      expect(documentSearchKeys(word)).toEqual({ cuit: ['20123456786'], dni: ['12345678'] });
    }
    // Una persona jurídica (30-) no trae DNI.
    expect(documentSearchKeys('30-71234567-1')).toEqual({ cuit: ['30712345671'], dni: [] });
  });

  it('un documento con letras se busca completo (clave `T:`) y con al menos 6 caracteres', () => {
    expect(documentSearchKeys('AAB-123.456')).toEqual({ cuit: [], dni: ['T:AAB123456'] });
    expect(documentSearchKeys('aab 123456')).toEqual({ cuit: [], dni: ['T:AAB123456'] });
    expect(documentSearchKeys('AB12')).toEqual({ cuit: [], dni: [] });
  });

  it('un fragmento, un DNI de relleno o más dígitos que un CUIT no buscan por documento', () => {
    for (const word of ['5678', '123456', '201234567', '201234567861', '-', '', '..']) expect(documentSearchKeys(word)).toEqual({ cuit: [], dni: [] });
  });
});

describe('documentSearchConditions (CP-3302)', () => {
  it('compara contra los índices ciegos, nunca contra el texto: cuitBidx, dniBidx y cuilDniBidx', async () => {
    const found = await conditions('20-12345678-6');
    expect(found).toEqual([
      { cuitBidx: { in: [cuit('20123456786')] } },
      { dniBidx: { in: [dni('12345678')] } },
      { cuilDniBidx: { in: [dni('12345678')] } },
    ]);
    expect(JSON.stringify(found)).not.toContain('12345678"');
  });

  it('el texto entero sin separadores también cuenta («12 345 678» como tres palabras es un solo DNI)', async () => {
    const found = await conditions('12', '12345678');
    expect(found).toEqual([{ dniBidx: { in: [dni('12345678')] } }, { cuilDniBidx: { in: [dni('12345678')] } }]);
  });

  it('lo que no es un documento completo no agrega condiciones', async () => {
    for (const word of ['Pérez', 'juan@test.com', '5678', '']) expect(await conditions(word)).toEqual([]);
  });

  it('sin la clave maestra cargada falla con 503 en lugar de buscar sin documento', async () => {
    piiKeyRegistry.clear();
    try {
      await expect(conditions('12345678')).rejects.toMatchObject({ status: 503 });
    } finally {
      piiKeyRegistry.load(testKeyring());
    }
  });
});
