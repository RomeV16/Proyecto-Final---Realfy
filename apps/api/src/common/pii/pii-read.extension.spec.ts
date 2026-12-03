import { randomUUID } from 'node:crypto';
import { DataIntegrityError, DataKeyUnavailableError } from '../file-crypto/errors';
import { sealField } from './field-cipher';
import { fieldRef } from './pii-columns';
import { PiiKeyRegistry } from './pii-key-registry';
import { piiReadResult } from './pii-read.extension';
import { testRegistry } from './pii.testing';

/**
 * El campo calculado se prueba sin base: su `compute` es una función pura sobre la fila con sus `needs`.
 */
type Compute = { needs: Record<string, true>; compute: (row: Record<string, unknown>) => string | null };
const computed = (registry: PiiKeyRegistry, model: 'person' | 'personBankAccount', field: string): Compute => {
  return (piiReadResult(registry) as unknown as Record<string, Record<string, Compute>>)[model][field];
};

describe('Lectura de lo cifrado (CP-4511)', () => {
  const registry = testRegistry();
  const tenantId = randomUUID();
  const id = randomUUID();
  const sealed = (field: 'cuit' | 'dni' | 'cbu' | 'alias' | 'holder', value: string, rowId = id) => new Uint8Array(sealField(registry, fieldRef(field, tenantId, rowId), value));

  it('CP-4511 — pide solo lo que necesita (id, inmobiliaria, el texto y su cifrado) y descifra con los datos de su fila', () => {
    const cuit = computed(registry, 'person', 'cuit');
    expect(Object.keys(cuit.needs).sort()).toEqual(['cuit', 'cuitEnc', 'id', 'tenantId']);
    expect(cuit.compute({ id, tenantId, cuit: null, cuitEnc: sealed('cuit', '20-12345678-6') })).toBe('20-12345678-6');
    expect(computed(registry, 'person', 'dni').compute({ id, tenantId, dni: null, dniEnc: sealed('dni', '12.345.678') })).toBe('12.345.678');
    for (const field of ['cbu', 'alias', 'holder'] as const) {
      expect(computed(registry, 'personBankAccount', field).compute({ id, tenantId, [field]: null, [`${field}Enc`]: sealed(field, `valor ${field}`) })).toBe(`valor ${field}`);
    }
  });

  it('CP-4511 — sin cifrado devuelve el texto en claro (fila pendiente del relleno) o null si tampoco hay texto', () => {
    const dni = computed(registry, 'person', 'dni');
    expect(dni.compute({ id, tenantId, dni: '12345678', dniEnc: null })).toBe('12345678');
    expect(dni.compute({ id, tenantId, dni: null, dniEnc: null })).toBeNull();
  });

  it('CP-4511 — un cifrado copiado de otra fila o de otra inmobiliaria, o con un byte cambiado, falla con DataIntegrityError y no con null', () => {
    const cuit = computed(registry, 'person', 'cuit');
    const copied = sealed('cuit', '20-12345678-6', randomUUID());
    expect(() => cuit.compute({ id, tenantId, cuit: null, cuitEnc: copied })).toThrow(DataIntegrityError);
    expect(() => cuit.compute({ id, tenantId: randomUUID(), cuit: null, cuitEnc: sealed('cuit', '20-12345678-6') })).toThrow(DataIntegrityError);
    const flipped = sealed('cuit', '20-12345678-6');
    flipped[30] ^= 1;
    expect(() => cuit.compute({ id, tenantId, cuit: null, cuitEnc: flipped })).toThrow(DataIntegrityError);
    // Una columna no se puede leer como otra (la tabla y la columna van en los datos asociados).
    expect(() => computed(registry, 'person', 'dni').compute({ id, tenantId, dni: null, dniEnc: sealed('cuit', '12345678') })).toThrow(DataIntegrityError);
  });

  it('CP-4511 — con el cifrado presente y la clave sin cargar, 503 DATA_KEY_UNAVAILABLE: nunca null', () => {
    const empty = new PiiKeyRegistry();
    const cuit = computed(empty, 'person', 'cuit');
    expect(() => cuit.compute({ id, tenantId, cuit: null, cuitEnc: sealed('cuit', '20-12345678-6') })).toThrow(DataKeyUnavailableError);
    // Sin cifrado no hace falta la clave.
    expect(cuit.compute({ id, tenantId, cuit: '20-12345678-6', cuitEnc: null })).toBe('20-12345678-6');
  });
});
