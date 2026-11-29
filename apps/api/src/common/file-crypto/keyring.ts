import { createHash, hkdfSync, timingSafeEqual } from 'node:crypto';
import {
  CANARY_PLAINTEXT,
  KEY_BYTES,
  MAX_KEY_VERSION,
  AAD_LABEL,
  canaryHeader,
  encodeAad,
  gcmDecrypt,
  gcmEncrypt,
  newNonce,
  parseCanary,
} from './format';

/**
 * Clave maestra de datos versionada (ADR-0021).
 *
 * Cada versión es una variable `DATA_MASTER_KEY_V<n>` con 32 bytes en base64, y
 * `DATA_MASTER_KEY_ACTIVE` dice con cuál se envuelve lo nuevo. De cada clave
 * maestra se derivan por HKDF-SHA256 subclaves independientes por uso, y la
 * clave maestra se borra de la memoria del proceso apenas se derivan.
 */

export const MASTER_KEY_PREFIX = 'DATA_MASTER_KEY_';
export const ACTIVE_VERSION_VAR = 'DATA_MASTER_KEY_ACTIVE';

/** Usos de las subclaves. Un uso nuevo se agrega acá, nunca reutilizando otro. */
export type KeyUsage = 'files' | 'fields' | 'key-check';

const HKDF_SALT = Buffer.from('realfy/keyring/v1', 'ascii');
const HKDF_INFO: Record<KeyUsage, string> = {
  files: 'realfy/kek/files',
  fields: 'realfy/kek/fields',
  'key-check': 'realfy/key-check',
};
const USAGES = Object.keys(HKDF_INFO) as KeyUsage[];

/**
 * Clave maestra de desarrollo. Es pública (está en el repositorio), así que
 * solo se usa con `NODE_ENV` igual a `test` o `development`, sin ninguna
 * variable de clave configurada y fuera de Railway. En cualquier otro caso, y
 * aunque alguien la copie a una variable, no se acepta.
 */
export const DEVELOPMENT_MASTER_KEY: Buffer = createHash('sha256')
  .update('realfy/development-master-key/not-a-secret')
  .digest();
const DEVELOPMENT_ENVS = new Set(['test', 'development']);
const RAILWAY_MARKERS = ['RAILWAY_ENVIRONMENT', 'RAILWAY_ENVIRONMENT_NAME', 'RAILWAY_PROJECT_ID'];

const BASE64_32_BYTES = /^[A-Za-z0-9+/]{43}=$/;
const VERSION_SUFFIX = /^V([1-9]\d{0,4})$/;
const ACTIVE_VALUE = /^[1-9]\d{0,4}$/;

export type KeyringLoadFailure = 'key-missing' | 'key-invalid';

/** Resultado de leer la configuración, antes de verificar los testigos. */
export type KeyringLoad =
  | { ok: true; keyring: Keyring; development: boolean }
  | { ok: false; reason: KeyringLoadFailure; detail: string };

/**
 * Subclaves derivadas de cada versión configurada. Guarda solo las subclaves:
 * la clave maestra no queda en ningún campo del objeto.
 */
export class Keyring {
  private readonly keys = new Map<number, Record<KeyUsage, Buffer>>();

  constructor(
    masters: ReadonlyMap<number, Buffer>,
    readonly activeVersion: number,
  ) {
    for (const [version, master] of masters) {
      const derived = {} as Record<KeyUsage, Buffer>;
      for (const usage of USAGES) derived[usage] = deriveSubkey(master, usage);
      this.keys.set(version, derived);
    }
  }

  /** Versiones configuradas, de menor a mayor. */
  get versions(): number[] {
    return [...this.keys.keys()].sort((a, b) => a - b);
  }

  has(version: number): boolean {
    return this.keys.has(version);
  }

  /**
   * Copia de la subclave de una versión para un uso. Quien la pide la borra al
   * terminar (`fill(0)`), así el original del anillo no circula.
   */
  subkey(version: number, usage: KeyUsage): Buffer | undefined {
    const key = this.keys.get(version)?.[usage];
    return key ? Buffer.from(key) : undefined;
  }

  /** Borra todas las subclaves. El anillo no se puede usar después. */
  destroy(): void {
    for (const derived of this.keys.values()) {
      for (const usage of USAGES) derived[usage].fill(0);
    }
    this.keys.clear();
  }
}

export function deriveSubkey(master: Buffer, usage: KeyUsage): Buffer {
  return Buffer.from(hkdfSync('sha256', master, HKDF_SALT, HKDF_INFO[usage], KEY_BYTES));
}

function sameBytes(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

function wipeAll(keys: Iterable<Buffer>): void {
  for (const key of keys) key.fill(0);
}

/** Decodifica una clave maestra o explica por qué no sirve, sin mostrar su valor. */
function decodeMasterKey(name: string, raw: string, strict: boolean): Buffer | string {
  if (!BASE64_32_BYTES.test(raw)) return `${name} no son 32 bytes en base64 (openssl rand -base64 32)`;
  const key = Buffer.from(raw, 'base64');
  if (key.toString('base64') !== raw) {
    key.fill(0);
    return `${name} no está en base64 canónico`;
  }
  if (key.every((byte) => byte === key[0])) {
    key.fill(0);
    return `${name} tiene todos los bytes iguales: no es una clave aleatoria`;
  }
  if (strict && sameBytes(key, DEVELOPMENT_MASTER_KEY)) {
    key.fill(0);
    return `${name} es la clave pública de desarrollo`;
  }
  return key;
}

/**
 * Lee y valida la configuración de claves. No consulta la base: el testigo lo
 * verifica `KeyringService`. Toda variable que empiece con `DATA_MASTER_KEY_`
 * tiene que ser `V<n>` o `ACTIVE`; un nombre mal escrito es un error y no se
 * ignora, porque podría ser la versión que falta.
 */
export function loadKeyring(env: NodeJS.ProcessEnv): KeyringLoad {
  /** Fuera de `test` y `development` (también sin `NODE_ENV`) rige lo de producción. */
  const strict = !DEVELOPMENT_ENVS.has(env.NODE_ENV ?? '');
  const masters = new Map<number, Buffer>();
  const fail = (reason: KeyringLoadFailure, detail: string): KeyringLoad => {
    wipeAll(masters.values());
    return { ok: false, reason, detail };
  };

  let activeRaw: string | undefined;
  for (const name of Object.keys(env).sort()) {
    if (!name.startsWith(MASTER_KEY_PREFIX)) continue;
    const value = (env[name] ?? '').trim();
    if (name === ACTIVE_VERSION_VAR) {
      activeRaw = value || undefined;
      continue;
    }
    const match = VERSION_SUFFIX.exec(name.slice(MASTER_KEY_PREFIX.length));
    if (!match || Number(match[1]) > MAX_KEY_VERSION) {
      return fail('key-invalid', `${name} no es un nombre válido: se espera ${MASTER_KEY_PREFIX}V<n> con n entre 1 y ${MAX_KEY_VERSION}`);
    }
    if (!value) continue;
    const decoded = decodeMasterKey(name, value, strict);
    if (typeof decoded === 'string') return fail('key-invalid', decoded);
    for (const [other, existing] of masters) {
      if (sameBytes(existing, decoded)) {
        decoded.fill(0);
        return fail('key-invalid', `${name} repite la clave de la versión ${other}`);
      }
    }
    masters.set(Number(match[1]), decoded);
  }

  if (masters.size === 0 && activeRaw === undefined) {
    const onRailway = RAILWAY_MARKERS.some((marker) => !!env[marker]);
    if (strict || onRailway) return fail('key-missing', `no hay ninguna ${MASTER_KEY_PREFIX}V<n> configurada`);
    masters.set(1, Buffer.from(DEVELOPMENT_MASTER_KEY));
    activeRaw = '1';
  } else if (masters.size === 0) {
    return fail('key-missing', `${ACTIVE_VERSION_VAR} está definida pero no hay ninguna clave configurada`);
  } else if (activeRaw === undefined) {
    return fail('key-missing', `falta ${ACTIVE_VERSION_VAR}`);
  }
  if (!ACTIVE_VALUE.test(activeRaw)) return fail('key-invalid', `${ACTIVE_VERSION_VAR} no es un número de versión`);
  const active = Number(activeRaw);
  if (!masters.has(active)) return fail('key-missing', `${ACTIVE_VERSION_VAR}=${active} no tiene su ${MASTER_KEY_PREFIX}V${active}`);

  const development = sameBytes(masters.get(active)!, DEVELOPMENT_MASTER_KEY);
  const keyring = new Keyring(masters, active);
  wipeAll(masters.values());
  return { ok: true, keyring, development };
}

function canaryAad(header: Buffer): Buffer {
  return encodeAad(AAD_LABEL.canary, [header]);
}

/** Cifra el valor conocido con la subclave de testigo de una versión. */
export function sealCanary(keyring: Keyring, version: number): Buffer {
  const key = keyring.subkey(version, 'key-check');
  if (!key) throw new Error(`la versión ${version} no está configurada`);
  try {
    const header = canaryHeader(version);
    const nonce = newNonce();
    const { ciphertext, tag } = gcmEncrypt(key, nonce, canaryAad(header), CANARY_PLAINTEXT);
    return Buffer.concat([header, nonce, ciphertext, tag]);
  } finally {
    key.fill(0);
  }
}

/**
 * ¿La versión configurada abre el testigo guardado para esa versión? Falso si
 * el testigo está mal formado, es de otra versión o no abre con esta clave.
 */
export function canaryMatches(keyring: Keyring, version: number, canary: Buffer): boolean {
  const key = keyring.subkey(version, 'key-check');
  if (!key) return false;
  try {
    const parsed = parseCanary(canary);
    if (parsed.version !== version) return false;
    const plaintext = gcmDecrypt(key, parsed, canaryAad(parsed.header));
    return sameBytes(plaintext, CANARY_PLAINTEXT);
  } catch {
    // parseCanary y gcmDecrypt solo lanzan FileIntegrityError.
    return false;
  } finally {
    key.fill(0);
  }
}
