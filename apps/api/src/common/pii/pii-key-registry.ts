import { type KeyObject, createSecretKey } from 'node:crypto';
import { DataKeyUnavailableError } from '../file-crypto/errors';
import type { Keyring } from '../file-crypto/keyring';

/**
 * Subclaves de campos y de índice ciego de cada versión, para el código que
 * tiene que descifrar de forma sincrónica (los campos calculados de Prisma).
 * No depende de Nest: `KeyringService` lo completa al quedar `ready` y lo vacía
 * al destruirse o si la clave deja de servir. Vacío o sin la versión pedida,
 * falla cerrado con `DataKeyUnavailableError` (503): devolver `null` emitiría un
 * comprobante sin CUIT.
 *
 * Las claves se entregan como `KeyObject` (`createSecretKey`): son inmutables,
 * así que ningún `fill(0)` de quien las usa puede dejar en cero la clave del
 * proceso, y `createCipheriv`, `createHmac` y `hkdfSync` las aceptan. `clear`
 * suelta las referencias; los bytes de origen se borran apenas se copian.
 */
export class PiiKeyRegistry {
  private fields = new Map<number, KeyObject>();
  private blindRoots = new Map<number, KeyObject>();
  private active = 0;
  private derived = new Map<string, KeyObject>();
  private verifier: (() => Promise<unknown>) | null = null;

  /** Copia las subclaves del anillo, reemplazando lo anterior. */
  load(keyring: Keyring): void {
    this.clear();
    for (const version of keyring.versions) {
      const fields = keyring.subkey(version, 'fields');
      const blind = keyring.subkey(version, 'blind-index');
      if (fields && blind) {
        this.fields.set(version, createSecretKey(fields));
        this.blindRoots.set(version, createSecretKey(blind));
      }
      fields?.fill(0);
      blind?.fill(0);
    }
    this.active = keyring.activeVersion;
  }

  /**
   * Quien completa el registro (el anillo de claves) deja acá cómo reintentar la verificación: una consulta por índice ciego
   * que llega antes de que la primera verificación termine (base lenta al arrancar) la espera en lugar de fallar.
   */
  setVerifier(verify: (() => Promise<unknown>) | null): void {
    this.verifier = verify;
  }

  /** Si el registro todavía no está listo, reintenta la verificación (si hay quien la haga). Nunca lanza. */
  async ensureReady(): Promise<void> {
    if (this.ready || !this.verifier) return;
    try {
      await this.verifier();
    } catch {
      // Sin clave el que consulta falla cerrado con 503.
    }
  }

  clear(): void {
    this.fields = new Map();
    this.blindRoots = new Map();
    this.derived = new Map();
    this.active = 0;
  }

  get ready(): boolean {
    return this.fields.size > 0;
  }

  /** Versión con que se cifra lo nuevo. */
  activeVersion(): number {
    if (!this.ready) throw new DataKeyUnavailableError('unverified');
    return this.active;
  }

  fieldKey(version: number): KeyObject {
    const key = this.fields.get(version);
    if (!key) throw new DataKeyUnavailableError(this.ready ? 'version-not-configured' : 'unverified');
    return key;
  }

  blindIndexRoot(version: number): KeyObject {
    const key = this.blindRoots.get(version);
    if (!key) throw new DataKeyUnavailableError(this.ready ? 'version-not-configured' : 'unverified');
    return key;
  }

  /** Versiones cuyas subclaves están cargadas. */
  versions(): number[] {
    return [...this.fields.keys()];
  }

  /** Versión más alta configurada; una cabecera con una mayor no es un problema de clave sino un dato manipulado. */
  highestVersion(): number {
    return Math.max(0, ...this.fields.keys());
  }

  /** Clave derivada guardada por nombre; se suelta con el resto al vaciar el registro. */
  memo(name: string, make: () => KeyObject): KeyObject {
    let key = this.derived.get(name);
    if (!key) {
      key = make();
      this.derived.set(name, key);
    }
    return key;
  }
}

/** Registro del proceso: el que completa `KeyringService` y leen las extensiones de Prisma. */
export const piiKeyRegistry = new PiiKeyRegistry();
