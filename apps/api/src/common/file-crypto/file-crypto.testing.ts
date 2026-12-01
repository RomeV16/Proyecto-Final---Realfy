import { createHash } from 'node:crypto';
import type { KeyCheckRow, KeyCheckStore } from './key-check.store';
import { KeyringService } from './keyring.service';
import { PiiKeyRegistry } from '../pii/pii-key-registry';

/**
 * Ayudas de prueba del cifrado de archivos. Las claves se derivan de una
 * etiqueta evidente (`sha256("realfy/test-key/<etiqueta>")`): pasan la
 * validación de formato, pero no son secretas ni sirven fuera de las pruebas.
 */

export function testMasterKey(label: string): Buffer {
  return createHash('sha256').update(`realfy/test-key/${label}`).digest();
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
  inserts = 0;

  async findAll(): Promise<KeyCheckRow[]> {
    this.reads += 1;
    if (this.failing) {
      throw Object.assign(new Error('postgresql://usuario:clave@base-de-prueba/realfy no responde'), { code: 'P1001' });
    }
    return [...this.rows].map(([version, canary]) => ({ version, canary: Buffer.from(canary) }));
  }

  async insertIfAbsent(row: KeyCheckRow): Promise<void> {
    this.inserts += 1;
    if (!this.rows.has(row.version)) this.rows.set(row.version, Buffer.from(row.canary));
  }
}

/** Anillo verificado contra un almacén de testigos (nuevo si no se pasa). */
export async function readyKeyring(
  env: NodeJS.ProcessEnv,
  store: KeyCheckStore = new MemoryKeyCheckStore(),
  registry: PiiKeyRegistry = new PiiKeyRegistry(),
): Promise<KeyringService> {
  // Registro propio: destruir un anillo de prueba no vacía el del proceso (y deja en 503 a otro del mismo worker).
  const service = new KeyringService(store, env, async () => [], registry);
  const state = await service.verify();
  if (state !== 'ready') throw new Error(`el anillo de prueba quedó en ${state}`);
  return service;
}
