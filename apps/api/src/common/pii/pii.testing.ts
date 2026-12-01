import { keyEnv, testMasterKey } from '../file-crypto/file-crypto.testing';
import { loadKeyring } from '../file-crypto/keyring';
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
