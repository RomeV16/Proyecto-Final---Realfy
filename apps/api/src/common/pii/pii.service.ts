import { Injectable, Optional } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { DataKeyUnavailableError } from '../file-crypto/errors';
import { KeyringService } from '../file-crypto/keyring.service';
import { type BlindDomain, bidx } from './blind-index';
import { type FieldRef, fieldKeyVersion, openField, sealField } from './field-cipher';
import { tenantIndexVersion } from './identity-index';
import { identityKeys } from './identity-keys';
import { PII_COLUMNS, type PiiField, fieldRef } from './pii-columns';
import { PiiKeyRegistry, piiKeyRegistry } from './pii-key-registry';
import { sealChanges } from '../audit/audit.service';
import { type AuditOpenOptions, type Json, type UnreadableSealedValue, openAudit, sealAudit } from './audit-seal';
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

/** Las cinco columnas de identidad de una persona que se escriben juntas (cifrado e índices); el texto en claro ya no existe. */
export interface IdentityColumns {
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

/** Las columnas de una cuenta: cada campo presente trae su cifrado (`null` lo vacía). */
export interface BankAccountColumns {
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
 * Escritura de los datos personales cifrados (ADR-0027): todo escritor de CUIT, DNI, CBU, alias o titular arma sus
 * columnas con este servicio, que devuelve el cifrado y los índices ciegos (el texto en claro ya no se guarda en ningún
 * lado). Sin clave (después de reintentar la verificación) la escritura responde 503 `DATA_KEY_UNAVAILABLE` y no escribe:
 * los índices ciegos deciden los duplicados y no hay dónde dejar el valor pendiente.
 */
@Injectable()
export class PiiService {
  private readonly keys: PiiKeyRegistry;

  constructor(@Optional() keys?: PiiKeyRegistry, @Optional() private readonly keyring?: KeyringService) {
    this.keys = keys ?? piiKeyRegistry;
  }

  /** Exige la clave para sellar: con el registro vacío reintenta la verificación (la base pudo estar lenta al arrancar) y, sin clave, responde 503. */
  private async requireKey(): Promise<void> {
    if (!this.keys.ready && this.keyring) await this.keyring.verify();
    if (!this.keys.ready) throw new DataKeyUnavailableError('unverified');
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
   * Columnas de identidad de una persona: siempre las cinco juntas, porque el índice del DNI depende del CUIL y del tipo
   * de persona. Un valor `null` o ausente deja `null` el cifrado y su índice.
   */
  async identityData(db: PiiDb, tenantId: string, personId: string, input: IdentityInput, options: IdentityOptions = {}): Promise<IdentityColumns> {
    const cuit = input.cuit ?? null;
    const dni = input.dni ?? null;
    // Sin dato no hace falta la clave: vaciar una ficha no depende de ella.
    if (cuit === null && dni === null) return { ...EMPTY_IDENTITY };
    await this.requireKey();
    const version = options.indexVersion ?? (await this.indexVersion(db, tenantId));
    const keys = identityKeys({ cuit, dni, personType: input.personType });
    const index = (domain: 'cuit' | 'dni', key: string | null) => (key ? bidx(this.keys, tenantId, version, domain, key) : null);
    return {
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
    const rows = await db.$queryRaw<Array<{ tenantId: string; cuitEnc: Uint8Array | null; dniEnc: Uint8Array | null; personType: string }>>`
      -- incluye eliminados: la ficha que se escribe ya se leyó (la edición de una eliminada se rechaza antes).
      SELECT "tenantId", "cuitEnc", "dniEnc", "personType"::text AS "personType" FROM "persons" WHERE id = ${personId} FOR NO KEY UPDATE`;
    const row = rows[0];
    if (!row) return fallback;
    if (row.cuitEnc || row.dniEnc) await this.requireKey();
    return {
      cuit: row.cuitEnc ? this.open('cuit', row.tenantId, personId, row.cuitEnc) : null,
      dni: row.dniEnc ? this.open('dni', row.tenantId, personId, row.dniEnc) : null,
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
  ): Promise<Omit<T, 'cuit' | 'dni'> & Partial<IdentityColumns>> {
    const { cuit: _cuit, dni: _dni, ...rest } = data;
    if (data.cuit === undefined && data.dni === undefined && data.personType === undefined) return rest;
    const pick = (key: 'cuit' | 'dni' | 'personType'): string | null | undefined =>
      data[key] !== undefined ? (data[key] as string | null) : current?.[key];
    const columns = await this.identityData(db, tenantId, personId, { cuit: pick('cuit'), dni: pick('dni'), personType: pick('personType') });
    return { ...rest, ...columns };
  }

  /**
   * Columnas de una cuenta bancaria. Cada campo que viene (aunque sea `null`) trae su cifrado; el que no viene
   * no se toca. El `id` de la cuenta tiene que ser el definitivo: va en los datos asociados.
   */
  async bankAccountData(tenantId: string, accountId: string, input: BankAccountInput): Promise<BankAccountColumns> {
    const out: BankAccountColumns = {};
    if (BANK_PLAIN_KEYS.some((field) => typeof input[field] === 'string')) await this.requireKey();
    for (const field of BANK_PLAIN_KEYS) {
      const value = input[field];
      if (value === undefined) continue;
      out[`${field}Enc`] = value === null ? null : bytes(sealField(this.keys, fieldRef(field, tenantId, accountId), value));
    }
    return out;
  }

  /** Sella los datos personales de lo que cambió en un registro de auditoría (el relleno de la auditoría vieja). */
  sealAuditChanges(tenantId: string, auditId: string, entity: string, changes: unknown) {
    return sealChanges(this.keys, tenantId, auditId, entity, changes);
  }

  /** Abre los datos personales sellados de un registro de auditoría; un sellado que no abre queda como `UNREADABLE`. */
  openAuditChanges(
    tenantId: string,
    auditId: string,
    changes: unknown,
    onUnreadable?: (event: UnreadableSealedValue) => void,
    options?: AuditOpenOptions,
  ): Json {
    return openAudit(this.keys, tenantId, auditId, changes as Json, onUnreadable, options);
  }

  /** Vuelve a sellar un campo con otra versión de la clave (la rotación): abre con la versión de su cabecera y sella con `version`. */
  reseal(field: PiiField, tenantId: string, rowId: string, sealed: Uint8Array, version: number): Bytes {
    const ref = fieldRef(field, tenantId, rowId);
    return bytes(sealField(this.keys, ref, openField(this.keys, ref, sealed), { version }));
  }

  /**
   * Vuelve a sellar con `version` los valores sellados de un registro de auditoría. Si algún sellado no abre, o si queda un
   * texto en claro bajo una clave sensible, devuelve `null` y no hay nada que escribir: la rotación no puede dejar ese registro peor.
   */
  resealAudit(tenantId: string, auditId: string, entity: string, changes: unknown, version: number): Json | null {
    let unreadable = false;
    const opened = openAudit(this.keys, tenantId, auditId, changes as Json, () => (unreadable = true), { sealedRow: true, entityType: entity });
    if (unreadable) return null;
    return sealAudit(this.keys, tenantId, auditId, opened, { entityType: entity, version });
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

  /** Descifra un campo (la verificación del relleno, la lectura de la ficha bloqueada y los vectores de prueba). */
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
