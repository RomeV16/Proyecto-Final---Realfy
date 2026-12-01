import { aliasKey, cbuKey, cuilDniKey, cuitKey, dniKey, identityDniKeys, identityKeys } from './identity-keys';

describe('claves normalizadas de identidad', () => {
  describe('CP-3873 — CUIT', () => {
    it.each([
      ['20-12345678-6', '20123456786'],
      [' 20 12345678 6 ', '20123456786'],
      ['20.12345678.6', '20123456786'],
      ['30712345678', '30712345678'],
    ])('%j -> %j', (raw, key) => {
      expect(cuitKey(raw)).toBe(key);
    });

    it.each(['2012345678', '201234567860', '', '   ', null, undefined, 'sin número'])('%j no tiene clave', (raw) => {
      expect(cuitKey(raw)).toBeNull();
    });
  });

  describe('CP-3874 — DNI numérico', () => {
    it.each([
      ['12345678', '12345678'],
      ['12.345.678', '12345678'],
      [' 12 345 678 ', '12345678'],
      ['012345678', '12345678'],
      ['1234567', '1234567'],
      ['1.234.567', '1234567'],
      ['01234567', '1234567'],
    ])('%j -> %j', (raw, key) => {
      expect(dniKey(raw)).toBe(key);
    });

    it.each(['00000000', '0', '123456', '12345', '', null, undefined, '123456789'])('%j no tiene clave', (raw) => {
      expect(dniKey(raw)).toBeNull();
    });
  });

  describe('CP-3924 — variantes de escritura de un mismo número', () => {
    it.each([
      ['12-345-678', '12345678'],
      ['12 345 678', '12345678'],
      ['12.345.678', '12345678'],
      ['DNI 12345678', '12345678'],
      ['dni: 12.345.678', '12345678'],
      ['D.N.I. 12345678', '12345678'],
      ['DNI N° 12345678', '12345678'],
      ['DNI-12345678', '12345678'],
      ['LE 1234567', '1234567'],
      ['LC 01234567', '1234567'],
      ['１２３４５６７８', '12345678'],
      ['DNI １２．３４５．６７８', '12345678'],
    ])('el DNI %j da la clave %j', (raw, key) => {
      expect(dniKey(raw)).toBe(key);
    });

    it('un documento con letras que empieza parecido a un prefijo no se confunde', () => {
      expect(dniKey('DNIX12345678')).toBe('T:DNIX12345678');
      expect(dniKey('LEA123456')).toBe('T:LEA123456');
    });

    it('el CUIT y el CBU con dígitos de ancho completo, guiones o espacios dan la misma clave', () => {
      expect(cuitKey('２０－１２３４５６７８－６')).toBe('20123456786');
      expect(cuitKey('CUIT 20 12345678 6')).toBe('20123456786');
      expect(cbuKey('0170000040000000123456'.replace(/\d/g, (d) => String.fromCodePoint(0xff10 + Number(d))))).toBe('0170000040000000123456');
      expect(cuilDniKey('２０-１２３４５６７８-６', 'Fisica')).toBe('12345678');
    });

    it('un alias en ancho completo se compara con el normal', () => {
      expect(aliasKey('ＭＩ.ＡＬＩＡＳ.ＣＵＥＮＴＡ')).toBe('mi.alias.cuenta');
    });
  });

  describe('CP-3875 — documento con letras o guiones', () => {
    it.each([
      ['AAB123456', 'T:AAB123456'],
      ['aab 123.456', 'T:AAB123456'],
      ['aab-123-456', 'T:AAB123456'],
      ['X1234567', 'T:X1234567'],
    ])('%j -> %j', (raw, key) => {
      expect(dniKey(raw)).toBe(key);
    });

    it('con guiones solo entre dígitos es numérico (M5): se une al DNI sin ellos', () => {
      expect(dniKey('12-345-678')).toBe('12345678');
    });

    it('N2: un guion con un solo carácter final es verificador extranjero y no se une al DNI argentino', () => {
      expect(dniKey('1.234.567-8')).toBe('T:12345678');
      expect(dniKey('7.654.321-4')).toBe('T:76543214');
      expect(dniKey('7.654.321-K')).toBe('T:7654321K');
      expect(dniKey('1.234.567-8')).not.toBe(dniKey('12.345.678'));
      expect(dniKey('1.234.567')).toBe('1234567');
      expect(dniKey('20-12345678-6')).toBeNull();
    });

    it('menos de seis caracteres no tiene clave y nunca coincide con un DNI numérico', () => {
      expect(dniKey('AB123')).toBeNull();
      expect(dniKey('12345678')).not.toBe(dniKey('T12345678'));
      expect(dniKey('T12345678')).toBe('T:T12345678');
    });
  });

  describe('CP-3876 — el DNI que trae el CUIL y la persona jurídica', () => {
    it.each([
      ['20-12345678-6', '12345678'],
      ['23-12345678-9', '12345678'],
      ['24-12345678-1', '12345678'],
      ['27-12345678-3', '12345678'],
      ['27-01234567-1', '1234567'],
    ])('el CUIL %j trae el DNI %j', (cuit, dni) => {
      expect(cuilDniKey(cuit, 'Fisica')).toBe(dni);
      expect(cuilDniKey(cuit)).toBe(dni);
    });

    it('un CUIT de empresa, uno incompleto o uno con DNI de relleno no trae DNI', () => {
      expect(cuilDniKey('30-12345678-1', 'Fisica')).toBeNull();
      expect(cuilDniKey('20-1234', 'Fisica')).toBeNull();
      expect(cuilDniKey('20-00000012-6', 'Fisica')).toBeNull();
      expect(cuilDniKey(null)).toBeNull();
    });

    it('una persona jurídica no tiene claves de DNI aunque tenga el campo cargado', () => {
      const input = { cuit: '20-12345678-6', dni: '12345678', personType: 'Juridica' };
      expect(cuilDniKey(input.cuit, 'Juridica')).toBeNull();
      expect(identityKeys(input)).toEqual({ cuit: '20123456786', dni: null, cuilDni: null });
      expect(identityDniKeys(input)).toEqual([]);
    });

    it('la identidad por DNI es la propia y, si falta, la del CUIL', () => {
      expect(identityKeys({ cuit: '20-12345678-6', dni: '98.765.432', personType: 'Fisica' })).toEqual({
        cuit: '20123456786',
        dni: '98765432',
        cuilDni: '12345678',
      });
      expect(identityKeys({ cuit: '20-12345678-6', dni: null, personType: 'Fisica' })).toEqual({
        cuit: '20123456786',
        dni: '12345678',
        cuilDni: '12345678',
      });
      expect(identityKeys({ dni: 'AAB123456' })).toEqual({ cuit: null, dni: 'T:AAB123456', cuilDni: null });
      expect(identityKeys({})).toEqual({ cuit: null, dni: null, cuilDni: null });
    });

    it('identityDniKeys lista el propio y el del CUIL sin repetir', () => {
      expect(identityDniKeys({ dni: '12.345.678', cuit: '20-12345678-6', personType: 'Fisica' })).toEqual(['12345678']);
      expect(identityDniKeys({ dni: '98765432', cuit: '20-12345678-6', personType: 'Fisica' })).toEqual(['98765432', '12345678']);
      expect(identityDniKeys({ dni: '0', cuit: null })).toEqual([]);
    });
  });

  describe('CP-3877 — CBU y alias', () => {
    it('el CBU son 22 dígitos', () => {
      expect(cbuKey('0170 0000 4000 0000 1234 56')).toBe('0170000040000000123456');
      expect(cbuKey('0170000040000000123456')).toBe('0170000040000000123456');
      expect(cbuKey('1234')).toBeNull();
      expect(cbuKey(null)).toBeNull();
    });

    it('el alias va en minúsculas, de 6 a 20 caracteres entre letras, dígitos, punto y guion', () => {
      expect(aliasKey('  Mi.Alias-01 ')).toBe('mi.alias-01');
      expect(aliasKey('corto')).toBeNull();
      expect(aliasKey('a'.repeat(21))).toBeNull();
      expect(aliasKey('con espacio')).toBeNull();
      expect(aliasKey('ñandú.cuenta')).toBeNull();
      expect(aliasKey(undefined)).toBeNull();
    });
  });
});
