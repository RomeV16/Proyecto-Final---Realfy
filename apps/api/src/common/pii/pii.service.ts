import { Injectable, Optional } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { FileCryptoUsageError } from '../file-crypto/errors';
import { bidx } from './blind-index';
import { type FieldRef, fieldKeyVersion, openField, sealField } from './field-cipher';
import { identityKeys } from './identity-keys';
import { PiiKeyRegistry, piiKeyRegistry } from './pii-key-registry';

/**
 * Dónde vive cada campo cifrado: lo que entra en los datos asociados del sellado (`tabla` y `columna` son las del
 * texto en claro). Quien lee el cifrado tiene que usar exactamente estas referencias.
 */
export const PII_COLUMNS = {
  cuit: { table: 'persons', column: 'cuit' },
  dni: { table: 'persons', column: 'dni' },
  cbu: { table: 'person_bank_accounts', column: 'cbu' },
  alias: { table: 'person_bank_accounts', column: 'alias' },
  holder: { table: 'person_bank_accounts', column: 'holder' },
} as const;
export type PiiField = keyof typeof PII_COLUMNS;

export const fieldRef = (field: PiiField, tenantId: string, rowId: string): FieldRef => ({
  tenantId,
  ...PII_COLUMNS[field],
  rowId,
});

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

/** Las claves en claro de una persona y de una cuenta, cada una con su cifrado (la guarda y la prueba de política las usan). */
export const IDENTITY_PLAIN_KEYS = ['cuit', 'dni'] as const;
export const BANK_PLAIN_KEYS = ['cbu', 'alias', 'holder'] as const;

/**
 * Escritura doble del cifrado de datos personales (ADR-0027, fase de expansión): todo escritor de CUIT, DNI, CBU, alias
 * o titular arma sus columnas con este servicio, que devuelve el texto en claro junto con su copia cifrada y los índices
 * ciegos. Las lecturas todavía usan el texto en claro. Sin clave, falla cerrado con 503: escribir el dato sin su
 * cifrado dejaría una fila que el relleno tendría que corregir, y la salud ya da 503 en ese caso.
 */
@Injectable()
export class PiiService {
  private readonly keys: PiiKeyRegistry;

  constructor(@Optional() keys?: PiiKeyRegistry) {
    this.keys = keys ?? piiKeyRegistry;
  }

  /** Si la clave está cargada (el relleno no corre sin ella). */
  get ready(): boolean {
    return this.keys.ready;
  }

  /** Versión de la clave con que se calculan los índices de la inmobiliaria; la fila queda tomada con `FOR KEY SHARE`. */
  async indexVersion(db: PiiDb, tenantId: string): Promise<number> {
    const rows = await db.$queryRaw<Array<{ v: number }>>`
      SELECT "piiIndexKeyVersion"::int AS v FROM "tenants" WHERE id = ${tenantId} FOR KEY SHARE`;
    if (rows.length === 0) throw new FileCryptoUsageError('la inmobiliaria no existe');
    return rows[0].v;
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
  bankAccountData(tenantId: string, accountId: string, input: BankAccountInput): BankAccountColumns {
    const out: BankAccountColumns = {};
    for (const field of BANK_PLAIN_KEYS) {
      const value = input[field];
      if (value === undefined) continue;
      out[field] = value;
      out[`${field}Enc`] = value === null ? null : bytes(sealField(this.keys, fieldRef(field, tenantId, accountId), value));
    }
    return out;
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
  index(tenantId: string, version: number, domain: 'cuit' | 'dni', key: string): string {
    return bidx(this.keys, tenantId, version, domain, key);
  }
}
