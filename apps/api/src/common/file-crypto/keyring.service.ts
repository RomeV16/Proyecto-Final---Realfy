import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { FileKeyUnavailableError } from './errors';
import type { FileKeySource } from './envelope';
import { KEY_CHECK_STORE, type KeyCheckStore } from './key-check.store';
import { type Keyring, canaryMatches, loadKeyring, sealCanary } from './keyring';

/**
 * Estado de la clave maestra de datos, tal como lo informa `/api/health`:
 *
 * - `ready`: configurada, válida y abre los testigos de la base.
 * - `key-missing`: no está configurada (en producción), falta la versión activa
 *   o falta una versión que todavía envuelve claves.
 * - `key-invalid`: configurada con formato, largo, nombre o versión inválidos.
 * - `key-mismatch`: no abre el testigo de su versión: no es la clave que cifró
 *   lo que ya está guardado.
 * - `unverified`: la base no respondió al leer los testigos; se reintenta en la
 *   próxima operación o consulta de salud.
 *
 * Salvo `unverified`, los estados son definitivos hasta reiniciar la API con
 * otra configuración. En cualquier estado distinto de `ready` las operaciones de
 * archivos fallan cerrado con `FileKeyUnavailableError`; el resto de la API
 * sigue funcionando.
 */
export type KeyringState = 'ready' | 'key-missing' | 'key-invalid' | 'key-mismatch' | 'unverified';

/** Estados que hacen fallar el chequeo de salud (y con eso, un despliegue nuevo). */
export const BLOCKING_STATES: ReadonlySet<KeyringState> = new Set(['key-missing', 'key-invalid', 'key-mismatch']);

/** Entorno del que se leen las variables; en las pruebas se reemplaza. */
export const KEYRING_ENV = Symbol('KEYRING_ENV');

/**
 * Versiones de clave maestra que todavía envuelven algún sobre guardado. La
 * provee el almacén de archivos; sin él no hay sobres y la lista es vacía.
 */
export const KEY_VERSIONS_IN_USE = Symbol('KEY_VERSIONS_IN_USE');
export type KeyVersionsInUse = () => Promise<number[]>;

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
  ) {
    this.env = env ?? process.env;
  }

  async onModuleInit(): Promise<void> {
    await this.verify();
  }

  onModuleDestroy(): void {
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

  fileKey(version: number): Buffer {
    const key = this.readyKeyring().subkey(version, 'files');
    if (!key) throw new FileKeyUnavailableError('version-not-configured');
    return key;
  }

  private readyKeyring(): Keyring {
    const state = this.current;
    if (state === 'ready' && this.keyring) return this.keyring;
    // `ready` sin anillo solo pasa después de cerrar el módulo, cuando las subclaves ya se borraron.
    throw new FileKeyUnavailableError(state === 'ready' ? 'unverified' : state);
  }

  private async runVerification(): Promise<KeyringState> {
    // La configuración se lee una vez: si falla, el estado es definitivo y no se vuelve acá.
    if (!this.keyring) {
      const load = loadKeyring(this.env);
      if (!load.ok) {
        this.logger.error(`Clave maestra de datos: ${load.detail}. Los archivos quedan deshabilitados.`);
        return this.settle(load.reason);
      }
      if (load.development) {
        this.logger.warn('Se usa la clave maestra de desarrollo: sirve solo para pruebas y nunca para datos reales.');
      }
      this.keyring = load.keyring;
    }
    try {
      return this.settle(await this.checkAgainstStore(this.keyring));
    } catch {
      // Sin el mensaje del error: puede traer la dirección de la base.
      this.logger.warn('No se pudo leer el testigo de la clave maestra; los archivos esperan a verificarlo.');
      return this.settle('unverified');
    }
  }

  private async checkAgainstStore(keyring: Keyring): Promise<KeyringState> {
    let rows = await this.store.findAll();
    if (!rows.some((row) => row.version === keyring.activeVersion)) {
      await this.store.insertIfAbsent({ version: keyring.activeVersion, canary: sealCanary(keyring, keyring.activeVersion) });
      rows = await this.store.findAll();
    }
    const byVersion = new Map(rows.map((row) => [row.version, row.canary]));
    for (const version of keyring.versions) {
      const canary = byVersion.get(version);
      // Una versión no activa sin testigo no envolvió nada todavía.
      if (!canary && version !== keyring.activeVersion) continue;
      if (!canary || !canaryMatches(keyring, version, canary)) {
        this.logger.error(
          `La clave maestra de datos versión ${version} no abre su testigo: no es la que cifró los archivos guardados. Los archivos quedan deshabilitados.`,
        );
        return 'key-mismatch';
      }
    }
    const inUse = this.versionsInUse ? await this.versionsInUse() : [];
    const missing = [...new Set(inUse)].filter((version) => !keyring.has(version)).sort((a, b) => a - b);
    if (missing.length) {
      this.logger.error(
        `Hay claves de datos envueltas con versiones de clave maestra no configuradas (${missing.join(', ')}). Los archivos quedan deshabilitados.`,
      );
      return 'key-missing';
    }
    this.logger.log(`Clave maestra de datos lista: versiones ${keyring.versions.join(', ')}, activa ${keyring.activeVersion}.`);
    return 'ready';
  }

  private settle(state: KeyringState): KeyringState {
    this.current = state;
    if (state !== 'ready' && state !== 'unverified') {
      this.keyring?.destroy();
      this.keyring = null;
    }
    return state;
  }
}
