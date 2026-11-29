import type { KeyCheckRow, KeyCheckStore } from './key-check.store';
import { KeyringService } from './keyring.service';

/**
 * Ayudas de prueba del cifrado de archivos. Las claves son textos ASCII
 * evidentes rellenados a 32 bytes: no son aleatorias ni secretas.
 */

export function testMasterKey(label: string): Buffer {
  return Buffer.from(`test-only:${label}`.padEnd(32, '.').slice(0, 32), 'ascii');
}

/** Variables de entorno con las versiones dadas y la activa, en modo producción. */
export function keyEnv(
  versions: Record<number, Buffer | string>,
  active?: number | string,
  extra: NodeJS.ProcessEnv = {},
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { NODE_ENV: 'production', ...extra };
  for (const [version, key] of Object.entries(versions)) {
    env[`DATA_MASTER_KEY_V${version}`] = typeof key === 'string' ? key : key.toString('base64');
  }
  if (active !== undefined) env.DATA_MASTER_KEY_ACTIVE = String(active);
  return env;
}

/** Testigos en memoria, con la opción de simular una base caída. */
export class MemoryKeyCheckStore implements KeyCheckStore {
  readonly rows = new Map<number, Buffer>();
  failing = false;
  reads = 0;

  async findAll(): Promise<KeyCheckRow[]> {
    this.reads += 1;
    if (this.failing) throw new Error('postgresql://usuario:clave@base-de-prueba/realfy no responde');
    return [...this.rows].map(([version, canary]) => ({ version, canary: Buffer.from(canary) }));
  }

  async insertIfAbsent(row: KeyCheckRow): Promise<void> {
    if (!this.rows.has(row.version)) this.rows.set(row.version, Buffer.from(row.canary));
  }
}

/** Anillo verificado contra un almacén de testigos (nuevo si no se pasa). */
export async function readyKeyring(
  env: NodeJS.ProcessEnv,
  store: KeyCheckStore = new MemoryKeyCheckStore(),
): Promise<KeyringService> {
  const service = new KeyringService(store, env);
  const state = await service.verify();
  if (state !== 'ready') throw new Error(`el anillo de prueba quedó en ${state}`);
  return service;
}
