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

    it('el dominio separa un CUIT de un DNI con el mismo texto', () => {
      expect(bidx(keys, 'tenant-a', 1, 'dni', '12345678901')).not.toBe(bidx(keys, 'tenant-a', 1, 'cuit', '12345678901'));
    });

    it('claves distintas dan índices distintos', () => {
      expect(bidx(keys, 'tenant-a', 1, 'dni', '12345678')).not.toBe(bidx(keys, 'tenant-a', 1, 'dni', '12345679'));
    });

    it('guarda la clave derivada y la borra al vaciar el registro', () => {
      const registry = testRegistry();
      const key = tenantIndexKey(registry, 'tenant-a', 1);
      expect(tenantIndexKey(registry, 'tenant-a', 1)).toBe(key);
      registry.clear();
      expect(key.every((b) => b === 0)).toBe(true);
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
  });
});
