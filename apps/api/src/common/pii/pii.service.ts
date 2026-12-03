import { Injectable, Logger, Optional } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { DataKeyUnavailableError } from '../file-crypto/errors';
import { KeyringService } from '../file-crypto/keyring.service';
import { type BlindDomain, bidx } from './blind-index';
import { type FieldRef, fieldKeyVersion, openField, sealField } from './field-cipher';
import { tenantIndexVersion } from './identity-index';
import { identityKeys } from './identity-keys';
import { PII_COLUMNS, type PiiField, fieldRef } from './pii-columns';
import { PiiKeyRegistry, piiKeyRegistry } from './pii-key-registry';
import { BANK_PLAIN_KEYS, IDENTITY_PLAIN_KEYS } from './pii-plain-keys';

export { PII_COLUMNS, fieldRef, type PiiField };

/** Lo mínimo que hace falta de un cliente de Prisma (o de una transacción) para leer la versión de índice. */
export interface PiiDb {
  $queryRaw<T = unknown>(query: TemplateStringsArray | Prisma.Sql, ...values: any[]): Promise<T>;
}

export interface IdentityInput {
  cuit?: string | null;
  dni?: string | null;
  personType?: string | null;
}

/** Las siete columnas de identidad de una persona que se escriben juntas (texto en claro, cifrado e índices). */
export interface IdentityColumns {
  cuit: string | null;
  dni: string | null;
  cuitEnc: Bytes | null;
  dniEnc: Bytes | null;
  cuitBidx: string | null;
  dniBidx: string | null;
  cuilDniBidx: string | null;
}

/** Bytes de una columna `BYTEA` tal como los acepta Prisma. */
export type Bytes = Uint8Array<ArrayBuffer>;
const bytes = (sealed: Buffer): Bytes => Uint8Array.from(sealed);

/** Todas las columnas de identidad en `null`: así se vacía una persona (nunca se vacía una sola). */
export const EMPTY_IDENTITY: Readonly<IdentityColumns> = Object.freeze({
  cuit: null,
  dni: null,
  cuitEnc: null,
  dniEnc: null,
  cuitBidx: null,
  dniBidx: null,
  cuilDniBidx: null,
});

export interface BankAccountInput {
  cbu?: string | null;
  alias?: string | null;
  holder?: string | null;
}

/** Las columnas de una cuenta: cada campo presente trae su texto en claro y su cifrado. */
export interface BankAccountColumns {
  cbu?: string | null;
  alias?: string | null;
  holder?: string | null;
  cbuEnc?: Bytes | null;
  aliasEnc?: Bytes | null;
  holderEnc?: Bytes | null;
}

export interface IdentityOptions {
  /** Versión del índice ciego de la inmobiliaria, si quien llama ya la leyó (el relleno la trae en la misma consulta). */
  indexVersion?: number;
}

export { BANK_PLAIN_KEYS, IDENTITY_PLAIN_KEYS };

/**
 * Qué hace una escritura de identidad cuando la clave no está: `fail` (por defecto) responde 503 `DATA_KEY_UNAVAILABLE`,
 * porque los índices ciegos deciden los duplicados y una ficha sin índice quedaría fuera de los únicos; `pending` guarda
 * el texto en claro con el cifrado y los índices en `NULL` y deja que el relleno complete la fila cuando llegue la clave
 * (solo para un despliegue que necesite volver a ese comportamiento).
 */
export const writeWithoutKeyMode = (env: NodeJS.ProcessEnv = process.env): 'pending' | 'fail' =>
  env.PII_WRITE_WITHOUT_KEY === 'pending' ? 'pending' : 'fail';

/**
 * Escritura doble del cifrado de datos personales (ADR-0027, fase de expansión): todo escritor de CUIT, DNI, CBU, alias
 * o titular arma sus columnas con este servicio, que devuelve el texto en claro junto con su copia cifrada y los índices
 * ciegos. Las lecturas todavía usan el texto en claro. Sin clave (después de reintentar la verificación), la fila se
 * guarda pendiente (ver `writeWithoutKeyMode`).
 */
@Injectable()
export class PiiService {
  private readonly keys: PiiKeyRegistry;
  private readonly logger = new Logger(PiiService.name);
  private warned = false;
  private unsealed = 0;

  constructor(@Optional() keys?: PiiKeyRegistry, @Optional() private readonly keyring?: KeyringService) {
    this.keys = keys ?? piiKeyRegistry;
  }

  /** Cuántas escrituras de este proceso quedaron pendientes por falta de clave. */
  get writesWithoutKey(): number {
    return this.unsealed;
  }

  /**
   * Si hay clave para sellar. Con el registro vacío reintenta la verificación (la base pudo estar lenta al arrancar); sin
   * clave, en modo `pending` avisa una vez y devuelve `false`, y en modo `fail` responde 503.
   */
  private async canSeal(): Promise<boolean> {
    if (!this.keys.ready && this.keyring) await this.keyring.verify();
    if (this.keys.ready) return true;
    if (writeWithoutKeyMode() === 'fail') throw new DataKeyUnavailableError('unverified');
    this.unsealed++;
    if (!this.warned) {
      this.warned = true;
      this.logger.warn('Sin clave maestra de datos: las altas y ediciones de identidad quedan pendientes de cifrar (sin valores en este aviso).');
    }
    return false;
  }

  /** Si la clave está cargada (el relleno no corre sin ella). */
  get ready(): boolean {
    return this.keys.ready;
  }

  /** Versión de la clave con que se calculan los índices de la inmobiliaria; la fila queda tomada con `FOR KEY SHARE`. */
  async indexVersion(db: PiiDb, tenantId: string): Promise<number> {
    return tenantIndexVersion(db, tenantId);
  }

  /**
   * Columnas de identidad de una persona: siempre las siete juntas, porque el índice del DNI depende del CUIL y del tipo
   * de persona. Un valor `null` o ausente deja `null` el texto, el cifrado y su índice.
   */
  async identityData(db: PiiDb, tenantId: string, personId: string, input: IdentityInput, options: IdentityOptions = {}): Promise<IdentityColumns> {
    const cuit = input.cuit ?? null;
    const dni = input.dni ?? null;
    // Sin dato no hace falta la clave: vaciar una ficha no depende de ella.
    if (cuit === null && dni === null) return { ...EMPTY_IDENTITY };
    if (!(await this.canSeal())) return { ...EMPTY_IDENTITY, cuit, dni };
    const version = options.indexVersion ?? (await this.indexVersion(db, tenantId));
    const keys = identityKeys({ cuit, dni, personType: input.personType });
    const index = (domain: 'cuit' | 'dni', key: string | null) => (key ? bidx(this.keys, tenantId, version, domain, key) : null);
    return {
      cuit,
      dni,
      cuitEnc: cuit === null ? null : bytes(sealField(this.keys, fieldRef('cuit', tenantId, personId), cuit)),
      dniEnc: dni === null ? null : bytes(sealField(this.keys, fieldRef('dni', tenantId, personId), dni)),
      cuitBidx: index('cuit', keys.cuit),
      dniBidx: index('dni', keys.dni),
      cuilDniBidx: index('dni', keys.cuilDni),
    };
  }

  /**
   * La identidad vigente de una persona, leída con la fila bloqueada (`FOR NO KEY UPDATE`) dentro de la transacción de
   * quien la va a escribir: así una edición parcial no vuelve a sellar un CUIT, un DNI o un tipo que otro cambió entre la
   * lectura de la ficha y la escritura. Si la fila ya no está, devuelve `fallback`.
   */
  async lockedIdentity(db: PiiDb, personId: string, fallback: IdentityInput | null, data?: Record<string, unknown>): Promise<IdentityInput | null> {
    // Una edición que no toca el CUIT, el DNI ni el tipo no vuelve a sellar nada: no hace falta bloquear la fila.
    if (data && data.cuit === undefined && data.dni === undefined && data.personType === undefined) return fallback;
    const rows = await db.$queryRaw<Array<{ tenantId: string; cuit: string | null; dni: string | null; cuitEnc: Uint8Array | null; dniEnc: Uint8Array | null; personType: string }>>`
      -- incluye eliminados: la ficha que se escribe ya se leyó (la edición de una eliminada se rechaza antes).
      SELECT "tenantId", cuit, dni, "cuitEnc", "dniEnc", "personType"::text AS "personType" FROM "persons" WHERE id = ${personId} FOR NO KEY UPDATE`;
    const row = rows[0];
    if (!row) return fallback;
    // Con el texto en claro vacío (después de retirarlo) la identidad vigente es la cifrada: leer solo el claro borraría el otro dato.
    const needsOpen = (row.cuit === null && row.cuitEnc) || (row.dni === null && row.dniEnc);
    if (needsOpen) await this.requireKey();
    return {
      cuit: row.cuit ?? (row.cuitEnc ? this.open('cuit', row.tenantId, personId, row.cuitEnc) : null),
      dni: row.dni ?? (row.dniEnc ? this.open('dni', row.tenantId, personId, row.dniEnc) : null),
      personType: row.personType,
    };
  }

  /**
   * Los datos de escritura de una persona con su identidad: si `data` no toca el CUIT, el DNI ni el tipo, queda igual; si
   * toca alguno, se vuelven a sellar los tres con lo que dice la ficha actual (`current`) para lo que `data` no trae. En
   * un alta, `current` es `null`. `data` no se modifica.
   */
  async withIdentity<T extends Record<string, unknown>>(
    db: PiiDb,
    tenantId: string,
    personId: string,
    current: IdentityInput | null,
    data: T,
  ): Promise<T & Partial<IdentityColumns>> {
    if (data.cuit === undefined && data.dni === undefined && data.personType === undefined) return data;
    const pick = (key: 'cuit' | 'dni' | 'personType'): string | null | undefined =>
      data[key] !== undefined ? (data[key] as string | null) : current?.[key];
    const columns = await this.identityData(db, tenantId, personId, { cuit: pick('cuit'), dni: pick('dni'), personType: pick('personType') });
    return { ...data, ...columns };
  }

  /**
   * Columnas de una cuenta bancaria. Cada campo que viene (aunque sea `null`) trae su texto y su cifrado; el que no viene
   * no se toca. El `id` de la cuenta tiene que ser el definitivo: va en los datos asociados.
   */
  async bankAccountData(tenantId: string, accountId: string, input: BankAccountInput): Promise<BankAccountColumns> {
    const out: BankAccountColumns = {};
    const sealed = BANK_PLAIN_KEYS.some((field) => typeof input[field] === 'string') ? await this.canSeal() : true;
    for (const field of BANK_PLAIN_KEYS) {
      const value = input[field];
      if (value === undefined) continue;
      out[field] = value;
      out[`${field}Enc`] = value === null || !sealed ? null : bytes(sealField(this.keys, fieldRef(field, tenantId, accountId), value));
    }
    return out;
  }

  /** Si un valor se puede sellar (el relleno lo usa para decir qué campo de una fila no se pudo cifrar). */
  canSealValue(field: PiiField, tenantId: string, rowId: string, value: string): boolean {
    try {
      sealField(this.keys, fieldRef(field, tenantId, rowId), value);
      return true;
    } catch {
      return false;
    }
  }

  /** Exige la clave: con el registro vacío reintenta la verificación y, sin clave, responde 503. */
  private async requireKey(): Promise<void> {
    if (!this.keys.ready && this.keyring) await this.keyring.verify();
    if (!this.keys.ready) throw new DataKeyUnavailableError('unverified');
  }

  /** Descifra un campo (la verificación del relleno y los vectores de prueba; las lecturas de la API todavía usan el claro). */
  open(field: PiiField, tenantId: string, rowId: string, sealed: Uint8Array): string {
    return openField(this.keys, fieldRef(field, tenantId, rowId), sealed);
  }

  /** Versión de la clave con que se selló un campo. */
  versionOf(sealed: Uint8Array): number {
    return fieldKeyVersion(sealed);
  }

  /** Índice ciego de una clave normalizada, con la versión de la inmobiliaria. */
  index(tenantId: string, version: number, domain: BlindDomain, key: string): string {
    return bidx(this.keys, tenantId, version, domain, key);
  }
}
