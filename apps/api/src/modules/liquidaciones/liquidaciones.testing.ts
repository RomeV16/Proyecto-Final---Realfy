import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { LiquidacionesService } from './liquidaciones.service';

/**
 * Base en memoria para las pruebas unitarias del alquiler de los borradores: liquidaciones,
 * renglones y un contrato, con lo justo de Prisma que usa el servicio (filtros por id, por
 * liquidación y por `sourceType`). El bloqueo de la fila y el número de recibo salen de `$queryRaw`.
 */

export const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

export const DEFAULTS = {
  dueDay: 10,
  prorationMode: 'DiasReales',
  midMonthAdjustmentMode: 'DesdePeriodoSiguiente',
  firstDueMode: 'DiaDeInicio',
  fixedDiscountProration: 'Proporcional',
  lateAdjustmentBilling: 'Retroactivo',
};

/** Contrato activo desde el 1/9/2026, con el alquiler y los ajustes aplicados que se le pasen. */
export function rentContract(over: Record<string, unknown> = {}) {
  return {
    id: 'c-1',
    rentAmount: '100000',
    rentCurrency: 'ARS',
    status: 'Activo',
    startDate: day('2026-09-01'),
    endDate: day('2028-08-31'),
    actualEndDate: null,
    termsVersions: [],
    lessors: [],
    adjustments: [],
    ...over,
  };
}

export function line(id: string, type: string, amount: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    tenantId: 'tenant-1',
    liquidacionId: 'liq-1',
    type,
    description: `${type} ${id}`,
    amount,
    currency: 'ARS',
    sortOrder: 0,
    commissionable: true,
    beneficiary: 'Locador',
    sourceType: null as string | null,
    sourceId: null as string | null,
    rentOrigin: null as string | null,
    ...extra,
  };
}

/** El alquiler del mes tal como lo deja el generador. */
export const generatedRent = (id: string, amount: string, extra: Record<string, unknown> = {}) =>
  line(id, 'Alquiler', amount, { rentOrigin: 'Rent', ...extra });

type Row = Record<string, any>;

const same = (a: unknown, b: unknown) => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b);

/** Lo que entiende la base en memoria de un `where` de Prisma: igualdad, in/notIn/not, rangos y la liquidación del renglón. */
function matches(row: Row, where: Row = {}, related: (row: Row) => Row | undefined = () => undefined): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (key === 'OR') return (cond as Row[]).some((c) => matches(row, c, related));
    if (key === 'liquidacion') {
      const parent = related(row);
      return !!parent && matches(parent, cond);
    }
    const value = row[key];
    if (cond === null) return value == null;
    if (cond instanceof Date || typeof cond !== 'object') return same(value, cond);
    if ('in' in cond && !(cond.in as unknown[]).some((v) => same(value, v))) return false;
    if ('notIn' in cond && (cond.notIn as unknown[]).some((v) => same(value, v))) return false;
    if ('not' in cond && same(value, cond.not)) return false;
    if ('gte' in cond && !(value != null && value >= cond.gte)) return false;
    if ('gt' in cond && !(value != null && value > cond.gt)) return false;
    if ('lt' in cond && !(value != null && value < cond.lt)) return false;
    if ('lte' in cond && !(value != null && value <= cond.lte)) return false;
    return true;
  });
}

export function fakeDb(init: {
  liquidaciones: Row[];
  lines?: Row[];
  contract?: Row | null;
  adjustments?: Row[];
  charges?: Row[];
  settlements?: Row[];
}) {
  const liquidaciones: Row[] = init.liquidaciones.map((l) => ({
    tenantId: 'tenant-1',
    contractId: 'c-1',
    currency: 'ARS',
    status: 'Borrador',
    receiptSeq: null,
    expectedRentHash: null,
    rentConfirmationHash: null,
    rentConfirmationReason: null,
    rentConfirmedById: null,
    rentConfirmedAt: null,
    approvedLinesHash: null,
    total: '0',
    subtotal: '0',
    ...l,
  }));
  let lines: Row[] = (init.lines ?? []).map((l, i) => ({ sortOrder: i, ...l }));
  let seq = 0;
  const contract = init.contract === undefined ? rentContract() : init.contract;
  const sorted = (rows: Row[]) => [...rows].sort((a, b) => a.sortOrder - b.sortOrder).map((r) => ({ ...r }));
  const withLines = (l: Row) => ({ ...l, lineItems: sorted(lines.filter((x) => x.liquidacionId === l.id)) });
  const parentOf = (line: Row) => liquidaciones.find((l) => l.id === line.liquidacionId);
  const adjustments = [...(init.adjustments ?? [])];
  const charges = [...(init.charges ?? [])];
  const settlements = [...(init.settlements ?? [])];

  const db: any = {
    $queryRaw: jest.fn(async () => [{ id: 'locked', next: 8 }]),
    $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn(db)),
    liquidacion: {
      findFirst: jest.fn(async ({ where, include }: Row) => {
        const found = liquidaciones.find((l) => matches(l, where));
        if (!found) return null;
        return include?.lineItems ? withLines(found) : { ...found };
      }),
      findMany: jest.fn(async ({ where }: Row = {}) => liquidaciones.filter((l) => matches(l, where)).map(withLines)),
      count: jest.fn(async ({ where }: Row = {}) => liquidaciones.filter((l) => matches(l, where)).length),
      update: jest.fn(async ({ where, data }: Row) => {
        const found = liquidaciones.find((l) => l.id === where.id)!;
        Object.assign(found, data);
        return { ...found };
      }),
    },
    liquidacionLineItem: {
      findMany: jest.fn(async ({ where }: Row = {}) => sorted(lines.filter((l) => matches(l, where, parentOf)))),
      findFirst: jest.fn(async ({ where, orderBy }: Row = {}) => {
        const rows = sorted(lines.filter((l) => matches(l, where)));
        return (orderBy?.sortOrder === 'desc' ? [...rows].reverse() : rows)[0] ?? null;
      }),
      create: jest.fn(async ({ data }: Row) => {
        const row = { id: `li-new-${++seq}`, sourceId: null, rentOrigin: null, ...data };
        lines.push(row);
        return { ...row };
      }),
      createMany: jest.fn(async ({ data }: Row) => {
        for (const d of data) lines.push({ id: `li-new-${++seq}`, ...d });
        return { count: data.length };
      }),
      update: jest.fn(async ({ where, data }: Row) => {
        const found = lines.find((l) => l.id === where.id)!;
        Object.assign(found, data);
        return { ...found };
      }),
      delete: jest.fn(async ({ where }: Row) => {
        lines = lines.filter((l) => l.id !== where.id);
      }),
      deleteMany: jest.fn(async ({ where }: Row) => {
        const before = lines.length;
        lines = lines.filter((l) => !matches(l, where));
        return { count: before - lines.length };
      }),
    },
    contract: {
      findFirst: jest.fn(async () => contract),
      findMany: jest.fn(async () => (contract ? [contract] : [])),
    },
    contractAdjustment: {
      findMany: jest.fn(async ({ where }: Row = {}) => adjustments.filter((a) => matches(a, where)).map((a) => ({ ...a }))),
    },
    pendingCharge: { findMany: jest.fn(async ({ where }: Row = {}) => charges.filter((c) => matches(c, where))) },
    rentDifferenceSettlement: {
      findMany: jest.fn(async ({ where }: Row = {}) => settlements.filter((x) => matches(x, where))),
      create: jest.fn(async ({ data }: Row) => {
        const row = { id: `set-${settlements.length + 1}`, ...data };
        settlements.push(row);
        return row;
      }),
    },
    user: { findMany: jest.fn(async () => [{ id: 'user-1', firstName: 'Lía', lastName: 'Liquidaciones' }]) },
    adjustmentSchedule: { findMany: jest.fn(async () => []) },
    auditLog: { findMany: jest.fn(async () => []), create: jest.fn() },
    tenant: { findFirst: jest.fn(async () => ({ name: 'Inmobiliaria' })) },
    lines: () => sorted(lines),
    liquidaciones,
    settlements,
  };
  return db;
}

/** El servicio sobre la base en memoria, con la auditoría y los valores de la inmobiliaria simulados. */
export function serviceOver(db: any, opts: { defaults?: Record<string, unknown> } = {}) {
  const audit = { record: jest.fn() };
  const adjustments = { onApplied: jest.fn(), useRentDifferences: jest.fn(), useLegacyReview: jest.fn(), useLegacyPending: jest.fn(), legacyLeftToReview: jest.fn(async () => ({ count: 0, contracts: [] })) };
  const charges = { releaseFromLiquidation: jest.fn().mockResolvedValue(0) };
  const penalties = { release: jest.fn().mockResolvedValue(0) };
  const serviceBills = { release: jest.fn().mockResolvedValue(0) };
  const service = new LiquidacionesService(
    { client: db } as unknown as PrismaService,
    { getTenantId: () => 'tenant-1', getUserId: () => 'user-1' } as unknown as TenantContextService,
    {} as any,
    { enqueue: jest.fn() } as any,
    { get: jest.fn().mockResolvedValue({ ...DEFAULTS, ...opts.defaults }) } as any,
    audit as any,
    adjustments as any,
    serviceBills as any,
    penalties as any,
    charges as any,
    {} as any,
  );
  return { service, audit, adjustments, charges, penalties, serviceBills };
}
