import { keyEnv, testMasterKey } from '../file-crypto/file-crypto.testing';
import { AAD_LABEL, encodeAad, fieldHeader, gcmEncrypt } from '../file-crypto/format';
import { loadKeyring } from '../file-crypto/keyring';
import { type FieldRef, padField } from './field-cipher';
import { PiiKeyRegistry } from './pii-key-registry';

/**
 * Ayudas de prueba del cifrado de campos: un registro con claves de prueba
 * (no secretas) para las versiones pedidas, la última activa.
 */
export function testRegistry(...versions: number[]): PiiKeyRegistry {
  const list = versions.length ? versions : [1];
  const masters: Record<number, Buffer> = {};
  for (const v of list) masters[v] = testMasterKey(`pii-v${v}`);
  const load = loadKeyring(keyEnv(masters, Math.max(...list)));
  if (!load.ok) throw new Error(load.detail);
  const registry = new PiiKeyRegistry();
  registry.load(load.keyring);
  return registry;
}

/**
 * Sellado de un campo con nonce fijo, solo para vectores de prueba. La API de
 * producción no deja fijar el nonce: reusarlo con la misma clave rompe AES-GCM.
 */
export function sealFieldWithNonceForTest(
  keys: PiiKeyRegistry,
  ref: FieldRef,
  value: string,
  nonce: Buffer,
  version = keys.activeVersion(),
): Buffer {
  const header = fieldHeader(version);
  const aad = encodeAad(AAD_LABEL.field, [ref.tenantId, ref.table, ref.column, ref.rowId, header]);
  const plain = padField(value);
  const { ciphertext, tag } = gcmEncrypt(keys.fieldKey(version), nonce, aad, plain);
  return Buffer.concat([header, nonce, ciphertext, tag]);
}
