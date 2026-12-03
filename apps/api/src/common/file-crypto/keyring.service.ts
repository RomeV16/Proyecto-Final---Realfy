import { type KeyObject, createSecretKey } from 'node:crypto';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { FileKeyUnavailableError } from './errors';
import { PiiKeyRegistry, piiKeyRegistry } from '../pii/pii-key-registry';
import type { FileKeySource } from './envelope';
import { KEY_CHECK_STORE, type KeyCheckRow, type KeyCheckStore } from './key-check.store';
import { type Keyring, MASTER_KEY_VAR, canaryMatches, loadKeyring, sealCanary } from './keyring';

/**
 * Estado de la clave maestra de datos. Hacia afuera `/api/health` solo dice
 * `ready` o `unavailable`; el detalle va al registro de la API.
 *
 * - `ready`: configurada, válida y abre los testigos de la base.
 * - `key-missing`: no está configurada (en producción), falta la versión activa
 *   o falta una versión que todavía envuelve claves.
 * - `key-invalid`: configurada con formato, largo, nombre o versión inválidos.
 * - `key-mismatch`: no abre el testigo de su versión: no es la clave que cifró
 *   lo que ya está guardado.
 * - `unverified`: todavía no se pudo completar la verificación (la base no
 *   respondió); se reintenta en la próxima operación o consulta de salud.
 *
 * Salvo `unverified`, los estados son definitivos hasta reiniciar la API con
 * otra configuración. En cualquier estado distinto de `ready` las operaciones de
 * archivos fallan cerrado con `FileKeyUnavailableError`; el resto de la API
 * sigue funcionando.
 */
export type KeyringState = 'ready' | 'key-missing' | 'key-invalid' | 'key-mismatch' | 'unverified';

/** Entorno del que se leen las variables; en las pruebas se reemplaza. */
export const KEYRING_ENV = Symbol('KEYRING_ENV');

/** Ambientes donde el proveedor de versiones en uso puede faltar (pruebas aisladas del cifrado, desarrollo). */
const DEVELOPMENT_ENVS = new Set(['test', 'development']);

/**
 * Punto de extensión para el almacén de archivos: un proveedor con este token
 * devuelve las versiones de clave maestra que todavía envuelven algún sobre
 * guardado, leídas de la cabecera de cada sobre (`envelopeKeyVersion`, bytes 5
 * y 6), no de una columna aparte. Si alguna no está configurada, la clave queda
 * en `key-missing`. Se provee desde un módulo global que exporte el token y que
 * dependa solo de Prisma (no de `FileCryptoService`, para no formar un ciclo).
 * Mientras nadie lo provea, como hoy, que no hay archivos cifrados, la
 * comprobación no se hace.
 */
export const KEY_VERSIONS_IN_USE = Symbol('KEY_VERSIONS_IN_USE');
export type KeyVersionsInUse = () => Promise<number[]>;

/** Nombre y código de un error, sin su mensaje (que puede traer la dirección de la base o datos). */
function errorLabel(err: unknown): string {
  if (!(err instanceof Error)) return typeof err;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(code) ? `${err.name} ${code}` : err.name;
}

@Injectable()
export class KeyringService implements FileKeySource, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(KeyringService.name);
  private readonly env: NodeJS.ProcessEnv;
  private keyring: Keyring | null = null;
  private current: KeyringState = 'unverified';
  private inFlight: Promise<KeyringState> | null = null;

  constructor(
    @Inject(KEY_CHECK_STORE) private readonly store: KeyCheckStore,
    @Optional() @Inject(KEYRING_ENV) env?: NodeJS.ProcessEnv,
    @Optional() @Inject(KEY_VERSIONS_IN_USE) private readonly versionsInUse?: KeyVersionsInUse,
    @Optional() private readonly pii: PiiKeyRegistry = piiKeyRegistry,
  ) {
    this.env = env ?? process.env;
    // Las consultas por índice ciego esperan la verificación en curso en lugar de fallar mientras se hace.
    this.pii.setVerifier(() => this.verify());
  }

  async onModuleInit(): Promise<void> {
    await this.verify();
  }

  onModuleDestroy(): void {
    this.pii.setVerifier(null);
    this.pii.clear();
    this.keyring?.destroy();
    this.keyring = null;
  }

  get state(): KeyringState {
    return this.current;
  }

  /**
   * Lee la configuración (una sola vez por proceso) y verifica los testigos.
   * Nunca lanza: el resultado queda en `state`. Las llamadas simultáneas
   * comparten la misma verificación.
   */
  async verify(): Promise<KeyringState> {
    if (this.current !== 'unverified') return this.current;
    this.inFlight ??= this.runVerification().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  /** Falla con `FileKeyUnavailableError` salvo que la clave esté lista. */
  async assertReady(): Promise<void> {
    const state = await this.verify();
    if (state !== 'ready') throw new FileKeyUnavailableError(state);
  }

  activeVersion(): number {
    return this.readyKeyring().activeVersion;
  }

  /** Versiones configuradas, de menor a mayor (solo con la clave lista). */
  configuredVersions(): number[] {
    return this.readyKeyring().versions;
  }

  /** Huella pública de una versión configurada, para compararla con la de la custodia (ver `keyFingerprint`). */
  fingerprint(version: number): string | undefined {
    return this.readyKeyring().fingerprint(version);
  }

  fileKey(version: number): Buffer {
    const key = this.readyKeyring().subkey(version, 'files');
    if (!key) throw new FileKeyUnavailableError('version-not-configured');
    return key;
  }

  /** Subclave de campos de una versión, como `KeyObject` (igual que el registro: inmutable, no hay nada que borrar). */
  fieldKey(version: number): KeyObject {
    return this.secretKey(version, 'fields');
  }

  /** Raíz del índice ciego de una versión, como `KeyObject`. */
  blindIndexRoot(version: number): KeyObject {
    return this.secretKey(version, 'blind-index');
  }

  private secretKey(version: number, usage: 'fields' | 'blind-index'): KeyObject {
    const bytes = this.readyKeyring().subkey(version, usage);
    if (!bytes) throw new FileKeyUnavailableError('version-not-configured');
    try {
      return createSecretKey(bytes);
    } finally {
      bytes.fill(0);
    }
  }

  private readyKeyring(): Keyring {
    const state = this.current;
    if (state === 'ready' && this.keyring) return this.keyring;
    // `ready` sin anillo solo pasa después de cerrar el módulo, cuando las subclaves ya se borraron.
    throw new FileKeyUnavailableError(state === 'ready' ? 'unverified' : state);
  }

  /**
   * Lee las variables una vez y, si vienen del entorno del proceso, quita las
   * claves de `process.env`: así no las heredan los procesos hijos ni las ve
   * otro código que lea el entorno. Ningún otro código las lee.
   */
  private load(): Keyring | KeyringState {
    const load = loadKeyring(this.env);
    if (this.env === process.env) {
      for (const name of Object.keys(process.env)) if (MASTER_KEY_VAR.test(name)) delete process.env[name];
    }
    if (!load.ok) {
      this.logger.error(`Clave maestra de datos: ${load.detail}. Los archivos quedan deshabilitados.`);
      return load.reason;
    }
    if (load.development) {
      this.logger.warn('Se usa la clave maestra de desarrollo: sirve solo para pruebas y nunca para datos reales.');
    }
    const ids = load.keyring.versions.map((v) => `v${v} ${load.keyring.fingerprint(v)}`).join(', ');
    this.logger.log(`Clave maestra de datos configurada: activa ${load.keyring.activeVersion}; huellas ${ids}.`);
    return load.keyring;
  }

  private async runVerification(): Promise<KeyringState> {
    // La configuración se lee una vez: si falla, el estado es definitivo y no se vuelve acá.
    if (!this.keyring) {
      const loaded = this.load();
      if (typeof loaded === 'string') return this.settle(loaded);
      this.keyring = loaded;
    }
    try {
      return this.settle(await this.checkAgainstStore(this.keyring));
    } catch (err) {
      this.logger.warn(
        `No se pudo verificar el testigo de la clave maestra (${errorLabel(err)}); los archivos esperan a verificarlo.`,
      );
      return this.settle('unverified');
    }
  }

  private mismatch(version: number): KeyringState {
    this.logger.error(
      `La clave maestra de datos versión ${version} no abre su testigo: no es la que cifró lo guardado. Los archivos quedan deshabilitados.`,
    );
    return 'key-mismatch';
  }

  /**
   * Primero todas las comprobaciones y recién al final, si todas pasaron, el
   * testigo de la versión activa cuando todavía no lo tiene. Así un arranque con
   * una configuración equivocada no deja escrito un testigo que la fije.
   */
  private async checkAgainstStore(keyring: Keyring): Promise<KeyringState> {
    const byVersion = new Map((await this.store.findAll()).map((row) => [row.version, row.canary]));
    for (const version of keyring.versions) {
      const canary = byVersion.get(version);
      // Una versión sin testigo nunca fue la activa con este almacén: no envolvió nada.
      if (canary && !canaryMatches(keyring, version, canary)) return this.mismatch(version);
    }
    if (!this.versionsInUse && !DEVELOPMENT_ENVS.has(this.env.NODE_ENV ?? '')) {
      // Un contexto que carga el cifrado sin el almacén (un comando de operación, por ejemplo) no puede saltear la comprobación.
      this.logger.error('Falta el proveedor de versiones en uso de la clave maestra (KEY_VERSIONS_IN_USE). Los archivos quedan deshabilitados.');
      return 'key-missing';
    }
    const inUse = [...new Set(this.versionsInUse ? await this.versionsInUse() : [])].sort((a, b) => a - b);
    const missing = inUse.filter((version) => !keyring.has(version));
    if (missing.length) {
      this.logger.error(
        `Hay claves de datos envueltas con versiones de clave maestra no configuradas (${missing.join(', ')}). Los archivos quedan deshabilitados.`,
      );
      return 'key-missing';
    }
    const unverifiable = inUse.filter((version) => !byVersion.has(version));
    if (unverifiable.length) {
      // Sin testigo no hay forma de saber si la clave configurada es la que envolvió esos archivos.
      this.logger.error(
        `La versión ${unverifiable.join(', ')} de la clave maestra envuelve archivos y no tiene testigo en la base. Los archivos quedan deshabilitados.`,
      );
      return 'key-mismatch';
    }
    const active = keyring.activeVersion;
    if (!byVersion.has(active)) {
      const row: KeyCheckRow = { version: active, canary: sealCanary(keyring, active) };
      await this.store.insertIfAbsent(row);
      // Otra réplica pudo crearlo primero con otra clave: se relee y se verifica el que quedó.
      const stored = (await this.store.findAll()).find((r) => r.version === active);
      if (!stored || !canaryMatches(keyring, active, stored.canary)) return this.mismatch(active);
      this.logger.log(`Se guardó el testigo de la versión ${active} de la clave maestra de datos.`);
    }
    this.logger.log(`Clave maestra de datos lista: versiones ${keyring.versions.join(', ')}, activa ${active}.`);
    return 'ready';
  }

  private settle(state: KeyringState): KeyringState {
    this.current = state;
    // El registro sincrónico de las claves de campos solo tiene contenido mientras el anillo está listo.
    if (state === 'ready' && this.keyring) this.pii.load(this.keyring);
    else if (state !== 'unverified') this.pii.clear();
    if (state !== 'ready' && state !== 'unverified') {
      this.keyring?.destroy();
      this.keyring = null;
    }
    return state;
  }
}
