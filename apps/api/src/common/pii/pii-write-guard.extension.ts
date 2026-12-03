import { Prisma } from '@prisma/client';
import { BANK_PLAIN_KEYS, IDENTITY_PLAIN_KEYS } from './pii-plain-keys';

/**
 * Guarda de escritura de datos personales (ADR-0027). Las columnas en claro (CUIT, DNI, CBU, alias y titular) ya no
 * existen en el cliente: una escritura de `person` o `personBankAccount` que las trae es un camino que se salta
 * `PiiService`, y falla con un error propio en lugar del «argumento desconocido» de Prisma, también anidada dentro de una
 * persona. Corre siempre; solo `PII_STRICT_WRITES=off` la apaga (Prisma sigue rechazando el campo).
 */
export class PiiWriteBypassError extends Error {
  constructor(model: string, field: string) {
    super(`La escritura de ${model}.${field} no pasa por PiiService: el texto en claro ya no se guarda.`);
    this.name = 'PiiWriteBypassError';
  }
}

const WRITES = new Set(['create', 'createMany', 'createManyAndReturn', 'update', 'updateMany', 'updateManyAndReturn', 'upsert']);
const enabled = (): boolean => process.env.PII_STRICT_WRITES !== 'off';
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]);

function check(model: string, plainKeys: readonly string[], data: unknown) {
  for (const row of list(data)) {
    if (!isRecord(row)) continue;
    for (const key of plainKeys) if (row[key] !== undefined) throw new PiiWriteBypassError(model, key);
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
          if (enabled() && WRITES.has(operation)) {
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
          if (enabled() && WRITES.has(operation)) {
            const a = args as Record<string, unknown>;
            for (const data of [a.data, a.create, a.update]) check('personBankAccount', BANK_PLAIN_KEYS, data);
          }
          return query(args);
        },
      },
    },
  });
}
