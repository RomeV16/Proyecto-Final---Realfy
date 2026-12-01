import { DataIntegrityError, DataKeyUnavailableError } from '../file-crypto/errors';
import { type Json, SEALED_KEYS, openAudit, sealAudit } from './audit-seal';
import { PiiKeyRegistry } from './pii-key-registry';
import { testRegistry } from './pii.testing';

const NONCE = Buffer.from('0c0b0a090807060504030201', 'hex');

const CHANGES: Json = {
  name: { from: 'Ana', to: 'Ana María' },
  dni: { from: '12345678', to: '12345679' },
  banks: [
    { cbu: '0170000040000000123456', alias: 'mi.alias.cuenta', bankName: 'Banco Ejemplo', holder: 'Ana Pérez' },
    { cbu: null, alias: '' },
  ],
  nested: { deep: { cuit: ['20123456786', { from: 'x' }], count: 3, active: true } },
  bankAlias: 'otro.alias',
};

describe('sellado de la auditoría', () => {
  const keys = testRegistry();

  describe('CP-3879 — qué se sella', () => {
    it('sella solo las claves sensibles, anidadas y en listas, y deja el resto intacto', () => {
      const sealed = sealAudit(keys, 'tenant-a', CHANGES) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      expect(sealed.name).toEqual({ from: 'Ana', to: 'Ana María' });
      expect(sealed.dni.from.$sealed).toEqual(expect.any(String));
      expect(sealed.dni.to.$sealed).toEqual(expect.any(String));
      expect(sealed.banks[0].cbu.$sealed).toEqual(expect.any(String));
      expect(sealed.banks[0].alias.$sealed).toEqual(expect.any(String));
      expect(sealed.banks[0].holder.$sealed).toEqual(expect.any(String));
      expect(sealed.banks[0].bankName).toBe('Banco Ejemplo');
      // null y cadena vacía no son datos: quedan como están.
      expect(sealed.banks[1]).toEqual({ cbu: null, alias: '' });
      expect(sealed.nested.deep.cuit[0].$sealed).toEqual(expect.any(String));
      expect(sealed.nested.deep.cuit[1].from.$sealed).toEqual(expect.any(String));
      expect(sealed.nested.deep.count).toBe(3);
      expect(sealed.nested.deep.active).toBe(true);
      expect(sealed.bankAlias.$sealed).toEqual(expect.any(String));
      const text = JSON.stringify(sealed);
      for (const secret of ['12345678', '0170000040000000123456', 'mi.alias.cuenta', 'Ana Pérez', '20123456786', 'otro.alias']) {
        expect(text).not.toContain(secret);
      }
    });

    it('las claves sensibles son las del plan', () => {
      expect([...SEALED_KEYS].sort((a, b) => a.localeCompare(b))).toEqual(['alias', 'bankAlias', 'cbu', 'cuit', 'dni', 'holder']);
    });

    it('no modifica el original y sellar dos veces no cambia nada', () => {
      const original = JSON.parse(JSON.stringify(CHANGES)) as Json;
      const once = sealAudit(keys, 'tenant-a', original);
      expect(original).toEqual(CHANGES);
      expect(sealAudit(keys, 'tenant-a', once)).toEqual(once);
    });

    it('con nonce fijo el resultado es reproducible', () => {
      const a = sealAudit(keys, 'tenant-a', { dni: '12345678' }, { nonce: NONCE });
      expect(a).toEqual(sealAudit(keys, 'tenant-a', { dni: '12345678' }, { nonce: NONCE }));
      expect(a).toEqual({
        dni: { $sealed: expect.stringMatching(/^[A-Za-z0-9+/]+={0,2}$/) },
      });
    });

    it('valores que no son JSON de objetos pasan sin tocarse', () => {
      for (const value of [null, 3, true, 'dni', [], {}] as Json[]) expect(sealAudit(keys, 'tenant-a', value)).toEqual(value);
    });
  });

  describe('CP-3880 — ida y vuelta y atadura a la inmobiliaria y a la clave', () => {
    it('abrir lo sellado devuelve el original', () => {
      expect(openAudit(keys, 'tenant-a', sealAudit(keys, 'tenant-a', CHANGES))).toEqual(CHANGES);
    });

    it('otra inmobiliaria no abre', () => {
      const sealed = sealAudit(keys, 'tenant-a', CHANGES);
      expect(() => openAudit(keys, 'tenant-b', sealed)).toThrow(DataIntegrityError);
    });

    it('mover un sellado a otra clave (el CBU pasado por DNI) no abre', () => {
      const sealed = sealAudit(keys, 'tenant-a', { cbu: '0170000040000000123456' }) as { cbu: Json };
      expect(() => openAudit(keys, 'tenant-a', { dni: sealed.cbu })).toThrow(DataIntegrityError);
    });

    it('un sellado fuera de una clave sensible, o alterado, falla', () => {
      const sealed = sealAudit(keys, 'tenant-a', { dni: '12345678' }) as { dni: { $sealed: string } };
      expect(() => openAudit(keys, 'tenant-a', { nota: sealed.dni })).toThrow(DataIntegrityError);
      const bytes = Buffer.from(sealed.dni.$sealed, 'base64');
      bytes[bytes.length - 1] ^= 1;
      expect(() => openAudit(keys, 'tenant-a', { dni: { $sealed: bytes.toString('base64') } })).toThrow(DataIntegrityError);
    });

    it('un objeto con $sealed y otras claves no es un sellado', () => {
      const value = { dni: { $sealed: 'x', otro: 1 } } as Json;
      expect(openAudit(keys, 'tenant-a', value)).toEqual(value);
    });
  });

  describe('CP-3868 — sin clave, falla cerrado también en la auditoría', () => {
    it('sellar o abrir con el registro vacío es DataKeyUnavailableError', () => {
      const sealed = sealAudit(keys, 'tenant-a', { dni: '12345678' });
      expect(() => sealAudit(new PiiKeyRegistry(), 'tenant-a', { dni: '12345678' })).toThrow(DataKeyUnavailableError);
      expect(() => openAudit(new PiiKeyRegistry(), 'tenant-a', sealed)).toThrow(DataKeyUnavailableError);
    });
  });
});
