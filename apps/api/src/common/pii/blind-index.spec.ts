import { createHmac, hkdfSync } from 'node:crypto';
import { DataKeyUnavailableError, FileCryptoUsageError } from '../file-crypto/errors';
import { bidx, tenantIndexKey } from './blind-index';
import { PiiKeyRegistry } from './pii-key-registry';
import { testRegistry } from './pii.testing';

describe('índice ciego', () => {
  const keys = testRegistry();

  describe('CP-3870 — vectores fijos', () => {
    it('da los índices de referencia con la clave de prueba', () => {
      expect(bidx(keys, 'tenant-a', 1, 'dni', '12345678')).toBe('f4b1c151352bb577483e6235c0b5fbce');
      expect(bidx(keys, 'tenant-b', 1, 'dni', '12345678')).toBe('03ecabd40676a609863bb865572eb0b0');
      expect(bidx(keys, 'tenant-a', 1, 'cuit', '20123456786')).toBe('2388b08131b136febd05d5cf7f4c7496');
    });

    it('coincide con la definición escrita aparte: HMAC-SHA256 con HKDF por inmobiliaria, 32 hexadecimales', () => {
      const root = keys.blindIndexRoot(1);
      const k = Buffer.from(hkdfSync('sha256', root, Buffer.from('realfy/bidx/v1'), 'tenant-a', 32));
      const expected = createHmac('sha256', k).update('dni\u000012345678').digest('hex').slice(0, 32);
      expect(bidx(keys, 'tenant-a', 1, 'dni', '12345678')).toBe(expected);
      expect(expected).toMatch(/^[0-9a-f]{32}$/);
    });
  });

  describe('CP-4651 — dominio de la baja de comunicaciones', () => {
    it('indexa canal y dirección normalizada, por inmobiliaria, y rechaza lo que no viene normalizado', () => {
      const a = bidx(keys, 'tenant-a', 1, 'optout', 'Email:ana@ejemplo.test');
      expect(a).toMatch(/^[0-9a-f]{32}$/);
      expect(a).not.toBe(bidx(keys, 'tenant-b', 1, 'optout', 'Email:ana@ejemplo.test'));
      expect(a).not.toBe(bidx(keys, 'tenant-a', 1, 'optout', 'WhatsApp:ana@ejemplo.test'));
      expect(() => bidx(keys, 'tenant-a', 1, 'optout', 'ana@ejemplo.test')).toThrow(FileCryptoUsageError);
      expect(() => bidx(keys, 'tenant-a', 1, 'optout', 'Email:Ana Perez')).toThrow(FileCryptoUsageError);
    });
  });

  describe('CP-3871 — por inmobiliaria, por versión y por dominio', () => {
    it('es determinista dentro de una inmobiliaria', () => {
      expect(bidx(keys, 'tenant-a', 1, 'dni', '12345678')).toBe(bidx(keys, 'tenant-a', 1, 'dni', '12345678'));
    });

    it('la misma persona en dos inmobiliarias da índices distintos', () => {
      expect(bidx(keys, 'tenant-a', 1, 'cuit', '20123456786')).not.toBe(bidx(keys, 'tenant-b', 1, 'cuit', '20123456786'));
    });

    it('dos versiones de la clave dan índices distintos', () => {
      const ring = testRegistry(1, 2);
      expect(bidx(ring, 'tenant-a', 1, 'dni', '12345678')).not.toBe(bidx(ring, 'tenant-a', 2, 'dni', '12345678'));
    });

    it('el dominio entra en el HMAC: el mismo texto con otro dominio da otro índice', () => {
      const k = tenantIndexKey(keys, 'tenant-a', 1);
      const under = (domain: string) => createHmac('sha256', k).update(`${domain}\u000012345678`).digest('hex').slice(0, 32);
      expect(under('dni')).toBe(bidx(keys, 'tenant-a', 1, 'dni', '12345678'));
      expect(under('cuit')).not.toBe(under('dni'));
    });

    it('claves distintas dan índices distintos', () => {
      expect(bidx(keys, 'tenant-a', 1, 'dni', '12345678')).not.toBe(bidx(keys, 'tenant-a', 1, 'dni', '12345679'));
    });

    it('guarda la clave derivada y la suelta al vaciar el registro', () => {
      const registry = testRegistry();
      const key = tenantIndexKey(registry, 'tenant-a', 1);
      expect(tenantIndexKey(registry, 'tenant-a', 1)).toBe(key);
      registry.clear();
      expect(() => tenantIndexKey(registry, 'tenant-a', 1)).toThrow(DataKeyUnavailableError);
      expect(key.type).toBe('secret'); // quien la tenía sigue con un objeto válido: no hay buffer que borrar
    });
  });

  describe('CP-3872 — sin clave, falla cerrado', () => {
    it('un registro vacío o una versión que no está lanza DataKeyUnavailableError', () => {
      expect(() => bidx(new PiiKeyRegistry(), 'tenant-a', 1, 'dni', '12345678')).toThrow(DataKeyUnavailableError);
      expect(() => bidx(keys, 'tenant-a', 9, 'dni', '12345678')).toThrow(DataKeyUnavailableError);
    });

    it('sin inmobiliaria, sin clave o con un dominio desconocido es un error de uso', () => {
      expect(() => bidx(keys, '', 1, 'dni', '12345678')).toThrow(FileCryptoUsageError);
      expect(() => bidx(keys, 'tenant-a', 1, 'dni', '')).toThrow(FileCryptoUsageError);
      expect(() => bidx(keys, 'tenant-a', 1, 'cbu' as never, '12345678')).toThrow(FileCryptoUsageError);
    });

    it('CP-3925 — exige la clave normalizada: el texto cargado sin normalizar no se indexa', () => {
      for (const raw of ['12.345.678', 'DNI 12345678', '１２３４５６７８', '12345']) {
        expect(() => bidx(keys, 'tenant-a', 1, 'dni', raw)).toThrow(FileCryptoUsageError);
      }
      for (const raw of ['20-12345678-6', '2012345678', '']) {
        expect(() => bidx(keys, 'tenant-a', 1, 'cuit', raw)).toThrow(FileCryptoUsageError);
      }
      expect(() => bidx(keys, 'tenant-a', 1, 'dni', 'T:AAB123456')).not.toThrow();
    });
  });
});
