import Decimal from 'decimal.js';

/**
 * Delegado `liquidacion` de Prisma para las pruebas del panel: sobre una lista de filas responde a las lecturas que
 * hace `getStats` (las que esperan cobro con sus pagos y las agregaciones por período y moneda) con la misma
 * semántica que la base. Entiende solo los filtros que usa el panel: `status` (valor, `in` o `not`), `period.gte` y
 * `closedWithoutPaymentAt: null`.
 */
export function fakeLiquidacion(rows: any[]) {
  const matches = (row: any, where: any = {}) => {
    const status = where.status;
    if (typeof status === 'string' && row.status !== status) return false;
    if (status?.in && !status.in.includes(row.status)) return false;
    if (status?.not !== undefined && row.status === status.not) return false;
    if (where.period?.gte && new Date(row.period) < new Date(where.period.gte)) return false;
    if (where.closedWithoutPaymentAt === null && row.closedWithoutPaymentAt) return false;
    return true;
  };
  const valueOf = (row: any, field: string) => (field === 'currency' ? row.currency ?? 'ARS' : row[field]);
  return {
    findMany: jest.fn(async (args: any) =>
      rows
        .filter((row) => matches(row, args?.where))
        .map((row) => ({ currency: 'ARS', ...row }))
        // Como el panel: por vencimiento, y a igual vencimiento en el orden en que vienen.
        .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime()),
    ),
    groupBy: jest.fn(async (args: any) => {
      const groups = new Map<string, { keys: Record<string, unknown>; sum: Decimal; count: number }>();
      for (const row of rows.filter((r) => matches(r, args?.where))) {
        const keys = Object.fromEntries((args.by as string[]).map((field) => [field, valueOf(row, field)]));
        const id = JSON.stringify(keys);
        const group = groups.get(id) ?? { keys, sum: new Decimal(0), count: 0 };
        group.sum = group.sum.plus(String(row.total));
        group.count += 1;
        groups.set(id, group);
      }
      return [...groups.values()].map((g) => ({
        ...g.keys,
        ...(args._sum ? { _sum: { total: g.sum } } : {}),
        ...(args._count ? { _count: { _all: g.count } } : {}),
      }));
    }),
  };
}
