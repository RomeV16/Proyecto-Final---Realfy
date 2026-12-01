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
 * Las claves que devuelve son las del registro, no copias: quien las usa no las
 * modifica ni las guarda. `clear` las borra.
 */
export class PiiKeyRegistry {
  private fields = new Map<number, Buffer>();
  private blindRoots = new Map<number, Buffer>();
  private active = 0;
  private derived = new Map<string, Buffer>();

  /** Copia las subclaves del anillo, reemplazando lo anterior. */
  load(keyring: Keyring): void {
    this.clear();
    for (const version of keyring.versions) {
      const fields = keyring.subkey(version, 'fields');
      const blind = keyring.subkey(version, 'blind-index');
      if (fields && blind) {
        this.fields.set(version, fields);
        this.blindRoots.set(version, blind);
      } else {
        fields?.fill(0);
        blind?.fill(0);
      }
    }
    this.active = keyring.activeVersion;
  }

  clear(): void {
    for (const key of [...this.fields.values(), ...this.blindRoots.values(), ...this.derived.values()]) key.fill(0);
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

  fieldKey(version: number): Buffer {
    const key = this.fields.get(version);
    if (!key) throw new DataKeyUnavailableError(this.ready ? 'version-not-configured' : 'unverified');
    return key;
  }

  blindIndexRoot(version: number): Buffer {
    const key = this.blindRoots.get(version);
    if (!key) throw new DataKeyUnavailableError(this.ready ? 'version-not-configured' : 'unverified');
    return key;
  }

  /** Clave derivada guardada por nombre; se borra con el resto al vaciar el registro. */
  memo(name: string, make: () => Buffer): Buffer {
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
