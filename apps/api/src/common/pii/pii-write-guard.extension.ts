import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BANK_PLAIN_KEYS, IDENTITY_PLAIN_KEYS } from './pii-plain-keys';

/**
 * Guarda de escritura de datos personales. Una escritura de `person` o `personBankAccount` que trae el CUIT, el DNI, el
 * CBU, el alias o el titular sin su copia cifrada es un camino que se salta `PiiService`. Tiene tres modos
 * (`PII_STRICT_WRITES`):
 *
 * - `1` (estricto): falla en lugar de escribir. Lo enciende `setupTestApp` para todos los e2e, así un camino nuevo que se
 *   salte el servicio rompe la prueba y no deja filas pendientes.
 * - `off`: no hace nada.
 * - cualquier otro valor o ausente (producción): avisa, una vez por modelo, campo y operación, sin valores. En producción
 *   no falla (sería un 500 para el usuario en lugar de una fila pendiente que el relleno corrige); el disparador de la
 *   base y el relleno cubren a un escritor anterior.
 *
 * Desde PR5 pasa a ser incondicional.
 */
export class PiiWriteBypassError extends Error {
  constructor(model: string, field: string) {
    super(`La escritura de ${model}.${field} no pasa por PiiService: falta su cifrado.`);
    this.name = 'PiiWriteBypassError';
  }
}

const WRITES = new Set(['create', 'createMany', 'createManyAndReturn', 'update', 'updateMany', 'updateManyAndReturn', 'upsert']);
const mode = (): 'strict' | 'warn' | 'off' => {
  const value = process.env.PII_STRICT_WRITES;
  return value === '1' ? 'strict' : value === 'off' ? 'off' : 'warn';
};
const logger = new Logger('PiiWriteGuard');
const warned = new Set<string>();
const report = (model: string, field: string, operation: string) => {
  const key = `${model}.${field}.${operation}`;
  if (warned.has(key)) return;
  warned.add(key);
  logger.warn(`La escritura de ${key} no trae el cifrado: queda pendiente para el relleno.`);
};
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]);

function check(model: string, plainKeys: readonly string[], data: unknown, operation: string, strict: boolean) {
  for (const row of list(data)) {
    if (!isRecord(row)) continue;
    for (const key of plainKeys) {
      if (row[key] === undefined || row[`${key}Enc`] !== undefined) continue;
      if (strict) throw new PiiWriteBypassError(model, key);
      report(model, key, operation);
    }
  }
}

/** Las cuentas escritas dentro de una persona (`bankAccounts: { create | createMany | update | upsert ... }`). */
function nestedAccounts(data: unknown): unknown[] {
  const out: unknown[] = [];
  for (const row of list(data)) {
    if (!isRecord(row) || !isRecord(row.bankAccounts)) continue;
    const ops = row.bankAccounts;
    out.push(...list(ops.create));
    if (isRecord(ops.createMany)) out.push(...list(ops.createMany.data));
    for (const op of list(ops.update)) if (isRecord(op)) out.push(op.data);
    for (const op of list(ops.updateMany)) if (isRecord(op)) out.push(op.data);
    for (const op of list(ops.upsert)) if (isRecord(op)) out.push(op.create, op.update);
  }
  return out;
}

export function createPiiWriteGuardExtension() {
  return Prisma.defineExtension({
    name: 'pii-write-guard',
    query: {
      person: {
        $allOperations({ operation, args, query }) {
          if (mode() !== 'off' && WRITES.has(operation)) {
            const a = args as Record<string, unknown>;
            const strict = mode() === 'strict';
            for (const data of [a.data, a.create, a.update]) {
              check('person', IDENTITY_PLAIN_KEYS, data, operation, strict);
              check('personBankAccount', BANK_PLAIN_KEYS, nestedAccounts(data), operation, strict);
            }
          }
          return query(args);
        },
      },
      personBankAccount: {
        $allOperations({ operation, args, query }) {
          if (mode() !== 'off' && WRITES.has(operation)) {
            const a = args as Record<string, unknown>;
            for (const data of [a.data, a.create, a.update]) check('personBankAccount', BANK_PLAIN_KEYS, data, operation, mode() === 'strict');
          }
          return query(args);
        },
      },
    },
  });
}
