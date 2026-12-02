import { keyEnv, testMasterKey } from '../file-crypto/file-crypto.testing';
import { AAD_LABEL, encodeAad, fieldHeader, gcmEncrypt } from '../file-crypto/format';
import { loadKeyring } from '../file-crypto/keyring';
import { type FieldRef, padField } from './field-cipher';
import { PiiKeyRegistry } from './pii-key-registry';
import { PiiService } from './pii.service';
import { randomUUID } from 'node:crypto';

/**
 * Ayudas de prueba del cifrado de campos: un registro con claves de prueba
 * (no secretas) para las versiones pedidas, la última activa.
 */
export function testKeyring(...versions: number[]) {
  const list = versions.length ? versions : [1];
  const masters: Record<number, Buffer> = {};
  for (const v of list) masters[v] = testMasterKey(`pii-v${v}`);
  const load = loadKeyring(keyEnv(masters, Math.max(...list)));
  if (!load.ok) throw new Error(load.detail);
  return load.keyring;
}

export function testRegistry(...versions: number[]): PiiKeyRegistry {
  const registry = new PiiKeyRegistry();
  registry.load(testKeyring(...versions));
  return registry;
}

/**
 * Sellado de un campo con nonce fijo, solo para vectores de prueba. La API de
 * producción no deja fijar el nonce: reusarlo con la misma clave rompe AES-GCM.
 */
export function sealFieldWithNonceForTest(
  keys: PiiKeyRegistry,
  ref: FieldRef,
  value: string,
  nonce: Buffer,
  version = keys.activeVersion(),
): Buffer {
  const header = fieldHeader(version);
  const aad = encodeAad(AAD_LABEL.field, [ref.tenantId, ref.table, ref.column, ref.rowId, header]);
  const plain = padField(value);
  const { ciphertext, tag } = gcmEncrypt(keys.fieldKey(version), nonce, aad, plain);
  return Buffer.concat([header, nonce, ciphertext, tag]);
}

/** Un `PiiService` con claves de prueba, para pruebas unitarias de los escritores. */
export function testPii(...versions: number[]): PiiService {
  return new PiiService(testRegistry(...versions));
}

type SeedDb = { person: { create(args: any): Promise<any> }; personBankAccount: { create(args: any): Promise<any> }; $queryRaw: any };

/**
 * Alta de una persona de prueba con su cifrado (la escritura de siempre más las columnas cifradas). Las pruebas que
 * escriben `person.create` con `cuit`, `dni` o `cbu` a mano dejan la fila pendiente: sirven para probar el relleno, no
 * para sembrar datos.
 */
export async function seedPerson(db: SeedDb, pii: PiiService, data: Record<string, any> & { tenantId: string }, select?: unknown) {
  const id = data.id ?? randomUUID();
  const { bankAccounts, ...rest } = data;
  const identity = await pii.withIdentity(db, data.tenantId, id, null, rest);
  const created = await db.person.create({ data: { lastName: 'Prueba', firstName: 'Persona', ...identity, id }, ...(select ? { select } : {}) });
  for (const account of bankAccounts ?? []) await seedBankAccount(db, pii, { ...account, tenantId: data.tenantId, personId: id });
  return created;
}

/** Alta de una cuenta de prueba con su cifrado. */
export async function seedBankAccount(db: SeedDb, pii: PiiService, data: Record<string, any> & { tenantId: string; personId: string }) {
  const id = data.id ?? randomUUID();
  const { cbu, alias, holder, ...rest } = data;
  return db.personBankAccount.create({
    data: { currency: 'ARS', ...rest, ...(await pii.bankAccountData(data.tenantId, id, { cbu: cbu ?? null, alias: alias ?? null, holder: holder ?? null })), id },
  });
}

/**
 * Un cliente falso para las pruebas unitarias de las consultas por índice ciego: la lectura de la versión del índice de la
 * inmobiliaria responde 1 y cualquier otra consulta devuelve las filas dadas. Las consultas quedan en `$queryRaw.mock.calls`.
 */
export function fakeIndexDb(rows: unknown[] = []) {
  return {
    $queryRaw: jest.fn(async (query: unknown) => {
      const text = Array.isArray(query) ? query.join('') : '';
      return text.includes('piiIndexKeyVersion') ? [{ v: 1 }] : rows;
    }),
  } as any;
}

/** Índice ciego de un valor ya normalizado para la inmobiliaria `tenantId` (versión 1) con las claves de prueba cargadas. */
export const testIndex = (tenantId: string, domain: 'cuit' | 'dni', key: string, version = 1): string =>
  testPii().index(tenantId, version, domain, key);
