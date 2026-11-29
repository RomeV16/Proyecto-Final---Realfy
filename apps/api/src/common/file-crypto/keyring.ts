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
 * maestra se derivan por HKDF-SHA256 subclaves independientes por uso y por
 * versión, y los bytes decodificados de la clave maestra se borran apenas se
 * derivan. El texto de la variable sigue en el entorno con que arrancó el
 * proceso: `KeyringService` lo quita de `process.env`, pero no del entorno
 * inicial del sistema operativo.
 */

const MASTER_KEY_PREFIX = 'DATA_MASTER_KEY_';
const ACTIVE_VERSION_VAR = 'DATA_MASTER_KEY_ACTIVE';
/** Variables que pueden traer una clave: todas las del prefijo salvo la versión activa. */
export const MASTER_KEY_VAR = /^DATA_MASTER_KEY_(?!ACTIVE$)/;

/** Usos de las subclaves. Un uso nuevo se agrega acá, nunca reutilizando otro. */
export type KeyUsage = 'files' | 'fields' | 'key-check';

const HKDF_SALT = Buffer.from('realfy/keyring/v1', 'ascii');
/** `info` de HKDF por uso; se le agrega `/v<versión>`, así cada versión deriva subclaves propias. */
const HKDF_INFO: Record<KeyUsage, string> = {
  files: 'realfy/kek/files',
  fields: 'realfy/kek/fields',
  'key-check': 'realfy/key-check',
};
const USAGES = Object.keys(HKDF_INFO) as KeyUsage[];
/** `info` de la huella pública de una clave, sin versión: identifica el valor custodiado. */
const KEY_ID_INFO = 'realfy/key-id';
const KEY_ID_BYTES = 8;

/**
 * Clave maestra de desarrollo. Es pública (está en el repositorio): solo se usa
 * como valor implícito, cuando no hay ninguna variable de clave, `NODE_ENV` es
 * `test` o `development` y no se detecta Railway. Si llega desde una variable de
 * entorno se rechaza siempre, en cualquier ambiente.
 */
export const DEVELOPMENT_MASTER_KEY: Buffer = createHash('sha256')
  .update('realfy/development-master-key/not-a-secret')
  .digest();
/**
 * Clave del contenedor efímero del CI. Es pública (está en el workflow): pasa la
 * validación de formato para que el smoke corra con `NODE_ENV=production`, pero
 * se rechaza en Railway.
 */
export const CI_SMOKE_MASTER_KEY: Buffer = createHash('sha256').update('realfy/ci-smoke-master-key/public').digest();
const DEVELOPMENT_ENVS = new Set(['test', 'development']);
const RAILWAY_MARKERS = ['RAILWAY_ENVIRONMENT', 'RAILWAY_ENVIRONMENT_NAME', 'RAILWAY_PROJECT_ID'];
const GENERATE_HINT = 'generá una con: openssl rand -base64 32';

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
  private readonly ids = new Map<number, string>();

  constructor(
    masters: ReadonlyMap<number, Buffer>,
    readonly activeVersion: number,
  ) {
    for (const [version, master] of masters) {
      const derived = {} as Record<KeyUsage, Buffer>;
      for (const usage of USAGES) derived[usage] = deriveSubkey(master, usage, version);
      this.keys.set(version, derived);
      this.ids.set(version, keyFingerprint(master));
    }
  }

  /** Huella pública de una versión (ver `keyFingerprint`). */
  fingerprint(version: number): string | undefined {
    return this.ids.get(version);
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

export function deriveSubkey(master: Buffer, usage: KeyUsage, version: number): Buffer {
  return Buffer.from(hkdfSync('sha256', master, HKDF_SALT, `${HKDF_INFO[usage]}/v${version}`, KEY_BYTES));
}

/**
 * Huella pública de una clave maestra: los primeros 8 bytes, en hexadecimal, de
 * HKDF-SHA256 con `info` propia. Es de un solo sentido y no sirve para derivar
 * ninguna subclave, así que se puede registrar y comparar con la de la copia en
 * custodia (`docs/despliegue.md`) para detectar que se cargó otro valor.
 */
export function keyFingerprint(master: Buffer): string {
  return Buffer.from(hkdfSync('sha256', master, HKDF_SALT, KEY_ID_INFO, KEY_ID_BYTES)).toString('hex');
}

function sameBytes(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

function wipeAll(keys: Iterable<Buffer>): void {
  for (const key of keys) key.fill(0);
}

/** Por qué una clave decodificada no sirve, o `undefined` si sirve. */
function rejectReason(key: Buffer, onRailway: boolean): string | undefined {
  if (key.every((byte) => byte === key[0])) return 'tiene todos los bytes iguales: no es una clave aleatoria';
  // Una clave aleatoria tiene sus 32 bytes en ASCII imprimible con probabilidad (95/256)^32, menos de 1e-13.
  if (key.every((byte) => byte >= 0x20 && byte <= 0x7e)) return 'es texto ASCII: no es una clave aleatoria';
  if (sameBytes(key, DEVELOPMENT_MASTER_KEY)) return 'es la clave pública de desarrollo, que solo se usa sin variables';
  if (onRailway && sameBytes(key, CI_SMOKE_MASTER_KEY)) return 'es la clave pública del CI';
  return undefined;
}

/** Decodifica una clave maestra o explica por qué no sirve, sin mostrar su valor. */
function decodeMasterKey(name: string, raw: string, onRailway: boolean): Buffer | string {
  if (!BASE64_32_BYTES.test(raw)) return `${name} no son 32 bytes en base64; ${GENERATE_HINT}`;
  const key = Buffer.from(raw, 'base64');
  const reason = key.toString('base64') !== raw ? 'no está en base64 canónico' : rejectReason(key, onRailway);
  if (reason) {
    key.fill(0);
    return `${name} ${reason}; ${GENERATE_HINT}`;
  }
  return key;
}

/**
 * Lee y valida la configuración de claves. No consulta la base: el testigo lo
 * verifica `KeyringService`. Toda variable que empiece con `DATA_MASTER_KEY_`
 * tiene que ser `V<n>` o `ACTIVE`; un nombre mal escrito es un error y no se
 * ignora, porque podría ser la versión que falta.
 */
/** Variables leídas: claves decodificadas por versión y el texto de la versión activa. */
interface KeyVariables {
  masters: Map<number, Buffer>;
  activeRaw: string | undefined;
}

type Failure = Extract<KeyringLoad, { ok: false }>;

function failure(reason: KeyringLoadFailure, detail: string, masters?: Map<number, Buffer>): Failure {
  if (masters) wipeAll(masters.values());
  return { ok: false, reason, detail };
}

/** Agrega una versión al mapa o devuelve por qué no sirve. Un valor vacío es como no tenerla. */
function addVersion(masters: Map<number, Buffer>, name: string, value: string, onRailway: boolean): string | undefined {
  const match = VERSION_SUFFIX.exec(name.slice(MASTER_KEY_PREFIX.length));
  if (!match || Number(match[1]) > MAX_KEY_VERSION) {
    return `${name} no es un nombre válido: se espera ${MASTER_KEY_PREFIX}V<n> con n entre 1 y ${MAX_KEY_VERSION}`;
  }
  if (!value) return undefined;
  const decoded = decodeMasterKey(name, value, onRailway);
  if (typeof decoded === 'string') return decoded;
  for (const [other, existing] of masters) {
    if (sameBytes(existing, decoded)) {
      decoded.fill(0);
      return `${name} repite la clave de la versión ${other}`;
    }
  }
  masters.set(Number(match[1]), decoded);
  return undefined;
}

/** Recorre las variables del prefijo, en orden alfabético para que el primer error sea siempre el mismo. */
function readVariables(env: NodeJS.ProcessEnv, onRailway: boolean): KeyVariables | Failure {
  const masters = new Map<number, Buffer>();
  let activeRaw: string | undefined;
  const names = Object.keys(env)
    .filter((name) => name.startsWith(MASTER_KEY_PREFIX))
    .sort((a, b) => a.localeCompare(b));
  for (const name of names) {
    const value = (env[name] ?? '').trim();
    if (name === ACTIVE_VERSION_VAR) {
      activeRaw = value || undefined;
      continue;
    }
    const problem = addVersion(masters, name, value, onRailway);
    if (problem) return failure('key-invalid', problem, masters);
  }
  return { masters, activeRaw };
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
  const onRailway = RAILWAY_MARKERS.some((marker) => !!env[marker]);
  const read = readVariables(env, onRailway);
  if ('ok' in read) return read;
  const { masters } = read;
  let { activeRaw } = read;

  const development = masters.size === 0 && activeRaw === undefined;
  if (development) {
    if (strict || onRailway) return failure('key-missing', `no hay ninguna ${MASTER_KEY_PREFIX}V<n> configurada`);
    masters.set(1, Buffer.from(DEVELOPMENT_MASTER_KEY));
    activeRaw = '1';
  } else if (masters.size === 0) {
    return failure('key-missing', `${ACTIVE_VERSION_VAR} está definida pero no hay ninguna clave configurada`);
  } else if (activeRaw === undefined) {
    return failure('key-missing', `falta ${ACTIVE_VERSION_VAR}`, masters);
  }
  if (!ACTIVE_VALUE.test(activeRaw)) return failure('key-invalid', `${ACTIVE_VERSION_VAR} no es un número de versión`, masters);
  const active = Number(activeRaw);
  if (!masters.has(active)) {
    return failure('key-missing', `${ACTIVE_VERSION_VAR}=${active} no tiene su ${MASTER_KEY_PREFIX}V${active}`, masters);
  }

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
export function canaryMatches(keyring: Keyring, version: number, canary: Uint8Array): boolean {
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
