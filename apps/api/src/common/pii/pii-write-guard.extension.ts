import { Prisma } from '@prisma/client';
import { BANK_PLAIN_KEYS, IDENTITY_PLAIN_KEYS } from './pii.service';

/**
 * Guarda de escritura de datos personales. Con `PII_STRICT_WRITES=1`, una escritura de `person` o `personBankAccount`
 * que trae el CUIT, el DNI, el CBU, el alias o el titular sin su copia cifrada falla en lugar de escribir. Es la
 * contraprueba de `PiiService`: los e2e que recorren los escritores la encienden, así un camino nuevo que se salte el
 * servicio rompe la prueba y no deja filas pendientes. Apagada (producción y el resto de las pruebas), no hace nada: el
 * disparador de la base y el relleno cubren a un escritor anterior.
 */
export class PiiWriteBypassError extends Error {
  constructor(model: string, field: string) {
    super(`La escritura de ${model}.${field} no pasa por PiiService: falta su cifrado.`);
    this.name = 'PiiWriteBypassError';
  }
}

const WRITES = new Set(['create', 'createMany', 'createManyAndReturn', 'update', 'updateMany', 'updateManyAndReturn', 'upsert']);
const strict = () => process.env.PII_STRICT_WRITES === '1';
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]);

function check(model: string, plainKeys: readonly string[], data: unknown) {
  for (const row of list(data)) {
    if (!isRecord(row)) continue;
    for (const key of plainKeys) {
      if (row[key] !== undefined && row[`${key}Enc`] === undefined) throw new PiiWriteBypassError(model, key);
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
          if (strict() && WRITES.has(operation)) {
            const a = args as Record<string, unknown>;
            for (const data of [a.data, a.create, a.update]) {
              check('person', IDENTITY_PLAIN_KEYS, data);
              check('personBankAccount', BANK_PLAIN_KEYS, nestedAccounts(data));
            }
          }
          return query(args);
        },
      },
      personBankAccount: {
        $allOperations({ operation, args, query }) {
          if (strict() && WRITES.has(operation)) {
            const a = args as Record<string, unknown>;
            for (const data of [a.data, a.create, a.update]) check('personBankAccount', BANK_PLAIN_KEYS, data);
          }
          return query(args);
        },
      },
    },
  });
}
