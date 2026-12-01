import { DataIntegrityError, DataKeyUnavailableError, FileCryptoUsageError } from '../file-crypto/errors';
import { type FieldRef, MAX_FIELD_BYTES, fieldKeyVersion, openField, sealField } from './field-cipher';
import { AAD_LABEL, encodeAad, fieldHeader, gcmEncrypt } from '../file-crypto/format';
import { PiiKeyRegistry } from './pii-key-registry';
import { testRegistry } from './pii.testing';

const NONCE = Buffer.from('000102030405060708090a0b', 'hex');
const REF: FieldRef = {
  tenantId: 'tenant-a',
  table: 'persons',
  column: 'dniEnc',
  rowId: '11111111-1111-4111-8111-111111111111',
};
/** `sealField(REF, '12345678', nonce fijo)` con la clave de prueba de la versión 1: si cambia, lo guardado deja de abrir. */
const VECTOR =
  '52465956010001000102030405060708090a0bf98c09161e09d1408859637d42a6d794636d70f284c84f0002baf178a7e1fb83b0421cdf8e44ee3f5038f67ea90d1860';

describe('cifrado de campos', () => {
  const keys = testRegistry();

  describe('CP-3865 — vector fijo e ida y vuelta', () => {
    it('con nonce inyectado da siempre los mismos bytes y los abre', () => {
      const sealed = sealField(keys, REF, '12345678', { nonce: NONCE });
      expect(sealed.toString('hex')).toBe(VECTOR);
      expect(openField(keys, REF, Buffer.from(VECTOR, 'hex'))).toBe('12345678');
      expect(sealed.subarray(0, 5).toString('hex')).toBe('5246595601'); // "RFYV" y formato 1
      expect(fieldKeyVersion(sealed)).toBe(1);
    });

    it('sin nonce inyectado cada sellado es distinto y los dos abren', () => {
      const a = sealField(keys, REF, '20123456786');
      const b = sealField(keys, REF, '20123456786');
      expect(a.equals(b)).toBe(false);
      expect(openField(keys, REF, a)).toBe('20123456786');
      expect(openField(keys, REF, b)).toBe('20123456786');
    });

    it.each(['', 'Ñandú Pérez S.R.L.', 'x'.repeat(MAX_FIELD_BYTES), '0170000040000000123456'])('abre %j', (value) => {
      expect(openField(keys, REF, sealField(keys, REF, value))).toBe(value);
    });

    it('un valor mayor al tope es un error de uso y no se sella', () => {
      expect(() => sealField(keys, REF, 'x'.repeat(MAX_FIELD_BYTES + 1))).toThrow(FileCryptoUsageError);
    });
  });

  describe('CP-3866 — relleno: el largo no delata el dato', () => {
    it('un DNI de 7 dígitos y uno de 8 dan cifrados del mismo largo', () => {
      const seven = sealField(keys, REF, '1234567');
      const eight = sealField(keys, REF, '12345678');
      expect(seven.length).toBe(eight.length);
      expect(seven.length).toBe(19 + 32 + 16);
    });

    it('un valor de 31 bytes cabe en un bloque y uno de 31 + 1 pasa a dos', () => {
      expect(sealField(keys, REF, 'x'.repeat(30)).length).toBe(19 + 32 + 16);
      expect(sealField(keys, REF, 'x'.repeat(31)).length).toBe(19 + 64 + 16);
    });
  });

  describe('CP-3867 — integridad y datos asociados', () => {
    const sealed = sealField(keys, REF, '12345678', { nonce: NONCE });

    it('cambiar cualquier byte falla con DataIntegrityError', () => {
      for (let i = 0; i < sealed.length; i += 1) {
        const copy = Buffer.from(sealed);
        copy[i] ^= 0x01;
        // El byte alto de la versión la manda a una clave que no existe: falla cerrado por clave, no por integridad.
        expect(() => openField(keys, REF, copy)).toThrow(i === 5 ? DataKeyUnavailableError : DataIntegrityError);
      }
    });

    it.each([
      ['otra inmobiliaria', { tenantId: 'tenant-b' }],
      ['otra tabla', { table: 'person_bank_accounts' }],
      ['otra columna', { column: 'cuitEnc' }],
      ['otra fila', { rowId: '22222222-2222-4222-8222-222222222222' }],
    ])('abrir con %s falla', (_name, change) => {
      expect(() => openField(keys, { ...REF, ...change }, sealed)).toThrow(DataIntegrityError);
    });

    it('un valor truncado, alargado o de otro formato es malformado y no revela nada', () => {
      for (const bad of [sealed.subarray(0, sealed.length - 1), Buffer.concat([sealed, Buffer.from([0])]), Buffer.alloc(0)]) {
        expect(() => openField(keys, REF, bad)).toThrow(DataIntegrityError);
      }
      try {
        openField(keys, { ...REF, rowId: 'otra' }, sealed);
        fail('debía fallar');
      } catch (err) {
        expect(JSON.stringify((err as DataIntegrityError).getResponse())).not.toContain('12345678');
        expect((err as DataIntegrityError).getStatus()).toBe(500);
      }
    });

    it('el cambio de versión en la cabecera invalida la etiqueta', () => {
      const other = testRegistry(1, 2);
      const copy = Buffer.from(sealed);
      copy.writeUInt16BE(2, 5);
      expect(() => openField(other, REF, copy)).toThrow(DataIntegrityError);
    });

    it.each([
      ['relleno distinto de ceros', (p: Buffer) => { p[20] = 0x01; }],
      ['largo mayor al bloque', (p: Buffer) => { p.writeUInt16BE(500, 0); }],
    ])('un valor con %s se rechaza aunque la etiqueta sea válida', (_name, tamper) => {
      const plain = Buffer.alloc(32);
      plain.writeUInt16BE(3, 0);
      plain.write('abc', 2);
      tamper(plain);
      const header = fieldHeader(1);
      const { ciphertext, tag } = gcmEncrypt(
        keys.fieldKey(1),
        NONCE,
        encodeAad(AAD_LABEL.field, [REF.tenantId, REF.table, REF.column, REF.rowId, header]),
        plain,
      );
      const forged = Buffer.concat([header, NONCE, ciphertext, tag]);
      expect(() => openField(keys, REF, forged)).toThrow(DataIntegrityError);
    });
  });

  describe('CP-3868 — sin clave, falla cerrado', () => {
    it('un registro vacío no sella ni abre: 503 DATA_KEY_UNAVAILABLE', () => {
      const empty = new PiiKeyRegistry();
      const sealed = sealField(keys, REF, '12345678');
      for (const op of [() => sealField(empty, REF, '12345678'), () => openField(empty, REF, sealed)]) {
        try {
          op();
          fail('debía fallar');
        } catch (err) {
          expect(err).toBeInstanceOf(DataKeyUnavailableError);
          expect((err as DataKeyUnavailableError).getStatus()).toBe(503);
          expect((err as DataKeyUnavailableError).getResponse()).toMatchObject({ error: 'DATA_KEY_UNAVAILABLE' });
        }
      }
    });

    it('un registro vaciado después de cargarlo vuelve a fallar', () => {
      const registry = testRegistry();
      const sealed = sealField(registry, REF, '12345678');
      registry.clear();
      expect(() => openField(registry, REF, sealed)).toThrow(DataKeyUnavailableError);
    });

    it('una versión que el anillo no tiene falla cerrado, no como dato corrupto', () => {
      const v2 = testRegistry(1, 2);
      const sealedV2 = sealField(v2, REF, '12345678', { version: 2 });
      expect(() => openField(keys, REF, sealedV2)).toThrow(DataKeyUnavailableError);
    });
  });

  describe('CP-3869 — versiones de clave', () => {
    it('se sella con la activa y se abre lo de versiones anteriores', () => {
      const ring = testRegistry(1, 2);
      const fresh = sealField(ring, REF, '12345678');
      const old = sealField(ring, REF, '12345678', { version: 1 });
      expect(fieldKeyVersion(fresh)).toBe(2);
      expect(fieldKeyVersion(old)).toBe(1);
      expect(openField(ring, REF, fresh)).toBe('12345678');
      expect(openField(ring, REF, old)).toBe('12345678');
      expect(fresh.equals(old)).toBe(false);
    });

    it('la versión de una cabecera mal formada es DataIntegrityError', () => {
      expect(() => fieldKeyVersion(Buffer.from('basura'))).toThrow(DataIntegrityError);
    });
  });
});
