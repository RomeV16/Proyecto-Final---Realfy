/**
 * Una base en memoria con la forma que usan `InvoicesService` y `EmissionService`: comprobantes, intentos de
 * emisión, emisores y puntos de venta. Entiende lo justo de los filtros de Prisma (igualdad, `not`, `NOT`, `OR`,
 * `lt`, `gte`, `lte`, `in`) y de las restricciones de unicidad, para probar la emisión con reserva sin una base real.
 */

import { INCLUDE_DELETED } from '../../common/prisma/soft-delete';

type Row = Record<string, any>;

const UNIQUE: Record<string, string[][]> = {
  comprobante: [
    ['tenantId', 'environment', 'clientRequestId'],
    ['tenantId', 'issuerId', 'puntoDeVenta', 'cbteTipo', 'environment', 'numero'],
  ],
  emissionAttempt: [
    ['tenantId', 'environment', 'clientRequestId'],
    ['tenantId', 'issuerId', 'puntoDeVenta', 'cbteTipo', 'environment', 'numero'],
  ],
};

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'OR') return (condition as Row[]).some((c) => matches(row, c));
    if (key === 'NOT') return !(Array.isArray(condition) ? condition : [condition]).some((c) => matches(row, c as Row));
    if (key === 'AND') return (condition as Row[]).every((c) => matches(row, c));
    // `includeDeleted()` (ADR-0020): la consulta decidió ver también lo eliminado.
    if (condition === INCLUDE_DELETED) return true;
    const value = row[key];
    if (condition !== null && typeof condition === 'object' && !(condition instanceof Date)) {
      const c = condition as Row;
      if ('not' in c && (c.not === null ? value == null : value === c.not)) return false;
      if ('in' in c && !c.in.includes(value)) return false;
      if ('lt' in c && !(value < c.lt)) return false;
      if ('lte' in c && !(value <= c.lte)) return false;
      if ('gt' in c && !(value > c.gt)) return false;
      if ('gte' in c && !(value >= c.gte)) return false;
      return true;
    }
    return (value ?? null) === (condition ?? null) || (value instanceof Date && condition instanceof Date && value.getTime() === condition.getTime());
  });
}

function sorted(rows: Row[], orderBy: any): Row[] {
  const orders = (Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []) as Row[];
  return [...rows].sort((a, b) => {
    for (const order of orders) {
      const [field, direction] = Object.entries(order)[0] as [string, 'asc' | 'desc'];
      if (a[field] === b[field]) continue;
      const result = a[field] < b[field] ? -1 : 1;
      return direction === 'desc' ? -result : result;
    }
    return 0;
  });
}

let counter = 0;

export interface FakePrismaOptions {
  issuers?: Row[];
  puntosDeVenta?: Row[];
  comprobantes?: Row[];
  attempts?: Row[];
}

export function makeFakePrisma(options: FakePrismaOptions = {}) {
  const tables: Record<string, Row[]> = {
    comprobante: [...(options.comprobantes ?? [])],
    emissionAttempt: [...(options.attempts ?? [])],
    arcaIssuer: [...(options.issuers ?? [])],
    arcaPuntoDeVenta: [...(options.puntosDeVenta ?? [{ number: 1, bloqueado: false }])],
    feeInstallment: [],
    payment: [],
    ownerStatement: [],
    arcaRequestLog: [],
    user: [{ id: 'user-admin', tenantId: 'tenant-1', isActive: true, roles: ['Admin'] }],
    notification: [],
    auditLog: [],
  };
  /** Fallas armadas: `create`/`update` de una tabla que tiran el error la próxima vez. */
  const failures: Record<string, Error[]> = {};
  const calls: string[] = [];
  let lock: Promise<void> = Promise.resolve();
  let transactionDepth = 0;

  const failIfArmed = (name: string) => {
    const queue = failures[name];
    if (queue && queue.length > 0) throw queue.shift();
  };

  const model = (name: string) => ({
    findFirst: jest.fn(async ({ where, orderBy }: Row = {}) => sorted(tables[name].filter((r) => matches(r, where)), orderBy)[0] ?? null),
    findMany: jest.fn(async ({ where, orderBy, take, distinct }: Row = {}) => {
      let rows = sorted(tables[name].filter((r) => matches(r, where)), orderBy);
      if (distinct) {
        const seen = new Set<string>();
        rows = rows.filter((r) => {
          const key = (distinct as string[]).map((f) => r[f]).join('|');
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      }
      return take ? rows.slice(0, take) : rows;
    }),
    count: jest.fn(async ({ where }: Row = {}) => tables[name].filter((r) => matches(r, where)).length),
    aggregate: jest.fn(async ({ where, _max, _sum }: Row = {}) => {
      const rows = tables[name].filter((r) => matches(r, where));
      const out: Row = {};
      if (_max) {
        out._max = Object.fromEntries(
          Object.keys(_max).map((f) => {
            const values = rows.map((r) => r[f]).filter((v) => v != null);
            return [f, values.length ? Math.max(...values) : null];
          }),
        );
      }
      if (_sum) {
        out._sum = Object.fromEntries(Object.keys(_sum).map((f) => [f, rows.length ? rows.reduce((a, r) => a + Number(r[f] ?? 0), 0) : null]));
      }
      return out;
    }),
    create: jest.fn(async ({ data }: Row) => {
      calls.push(`${name}.create`);
      failIfArmed(`${name}.create`);
      const row: Row = { id: `${name}-${++counter}`, createdAt: new Date(), reservedAt: new Date(), updatedAt: new Date(), ...data };
      for (const fields of UNIQUE[name] ?? []) {
        if (fields.some((f) => row[f] == null)) continue;
        if (tables[name].some((r) => fields.every((f) => r[f] === row[f]))) {
          throw Object.assign(new Error(`Unique constraint failed on ${fields.join(', ')}`), { code: 'P2002' });
        }
      }
      tables[name].push(row);
      return row;
    }),
    updateMany: jest.fn(async ({ where, data }: Row) => {
      const rows = tables[name].filter((r) => matches(r, where));
      for (const row of rows) Object.assign(row, data, { updatedAt: new Date() });
      return { count: rows.length };
    }),
    update: jest.fn(async ({ where, data }: Row) => {
      calls.push(`${name}.update`);
      failIfArmed(`${name}.update`);
      const row = tables[name].find((r) => matches(r, where));
      if (!row) throw new Error(`${name} not found`);
      Object.assign(row, data, { updatedAt: new Date() });
      return row;
    }),
  });

  const client: Row = {
    arcaIssuer: model('arcaIssuer'),
    arcaPuntoDeVenta: model('arcaPuntoDeVenta'),
    comprobante: model('comprobante'),
    emissionAttempt: model('emissionAttempt'),
    feeInstallment: model('feeInstallment'),
    payment: model('payment'),
    ownerStatement: model('ownerStatement'),
    arcaRequestLog: model('arcaRequestLog'),
    user: model('user'),
    auditLog: model('auditLog'),
    notification: { ...model('notification'), createMany: jest.fn(async ({ data }: Row) => { for (const row of data as Row[]) tables['notification'].push({ id: `notification-${++counter}`, ...row }); return { count: (data as Row[]).length }; }) },
    // El bloqueo del cobro (`FOR UPDATE`) devuelve su fila; lo demás (candado de la serie, plazos) no devuelve nada que importe.
    $queryRaw: jest.fn(async (query: { sql?: string; values?: unknown[] }) => {
      if (/FROM payments/.test(query?.sql ?? '')) {
        const [id, tenantId] = (query.values ?? []) as string[];
        const row = tables['payment'].find((p) => p.id === id && p.tenantId === tenantId);
        return row ? [{ voidedAt: row.voidedAt ?? null }] : [];
      }
      return [{ locked: '' }];
    }),
    // Las transacciones se serializan, como el candado de la serie y el `FOR UPDATE` del original en la base real.
    $transaction: jest.fn(async (fn: (tx: Row) => Promise<unknown>) => {
      const previous = lock;
      let release!: () => void;
      lock = new Promise<void>((resolve) => (release = resolve));
      await previous;
      transactionDepth++;
      try {
        return await fn(client);
      } finally {
        transactionDepth--;
        release();
      }
    }),
  };

  return {
    client,
    tables,
    calls,
    /** Cuántas transacciones hay abiertas ahora mismo. */
    openTransactions: () => transactionDepth,
    /** La próxima llamada a `<tabla>.create` o `<tabla>.update` falla con este error. */
    failNext(operation: string, error: Error, times = 1) {
      failures[operation] = [...(failures[operation] ?? []), ...Array.from({ length: times }, () => error)];
    },
  };
}
