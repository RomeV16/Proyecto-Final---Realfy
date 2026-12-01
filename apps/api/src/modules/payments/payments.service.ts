import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Money, PaymentFilterSchema, RECEIVABLE_STATUSES, personName, todayInAR } from '@realfy/shared';
import { getParty } from '../contracts/contract-parties';
import { parseOrThrow } from '../../common/validation/zod';
import {
  ACTIVE_PAYMENTS,
  outstandingBalance,
  splitReceivables,
  sumOutstanding,
} from '../liquidaciones/receivables';

/** Tope del tamaño de página del listado de cobros. */
const MAX_PAGE_SIZE = 200;

/** Rango de fechas de cobro de un mes `YYYY-MM` (medianoche UTC del primer día al del siguiente). */
function monthRange(month: string): { gte: Date; lt: Date } {
  const [year, m] = month.split('-').map(Number);
  return { gte: new Date(Date.UTC(year, m - 1, 1)), lt: new Date(Date.UTC(year, m, 1)) };
}

/** Importe de una suma de Prisma como texto con 2 decimales. */
const amountOf = (sum: { toString(): string } | null | undefined) => new Money(sum?.toString() ?? '0').toFixed(2);

@Injectable()
export class PaymentsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Extracto de cobros (DEF-256): los de un mes por fecha de cobro (o todos, sin mes), del más
   * reciente al más viejo y paginados en el servidor. Los totales son del período entero, no de
   * la página, por moneda y por medio de pago, y no cuentan los cobros anulados (que se listan
   * igual, marcados). Cada cobro trae la propiedad y el inquilino de su contrato.
   */
  async list(query: Record<string, unknown> = {}) {
    const filters = parseOrThrow(PaymentFilterSchema, query, 'Invalid payment filter') as { month?: string; includeVoided?: boolean };
    // La página y el tamaño llegan del querystring: un valor que no es número
    // o queda fuera de rango vuelve al valor por defecto en lugar de romper.
    const pageInput = Number(query.page ?? 1);
    const limitInput = Number(query.limit ?? 20);
    const page = Number.isInteger(pageInput) && pageInput >= 1 ? pageInput : 1;
    const limit = Number.isInteger(limitInput) && limitInput >= 1 ? Math.min(limitInput, MAX_PAGE_SIZE) : 20;
    const period = filters.month ? { paidAt: monthRange(filters.month) } : {};
    const active = { ...period, ...ACTIVE_PAYMENTS };
    // Los cobros vigentes; con `includeVoided`, también los anulados, marcados (DEF-279).
    const where = filters.includeVoided ? period : active;
    const skip = (page - 1) * limit;
    const [items, total, sums, methods] = await Promise.all([
      this.prisma.client.payment.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ paidAt: 'desc' }, { id: 'asc' }],
        include: {
          liquidacion: {
            select: {
              id: true,
              period: true,
              contract: {
                select: {
                  id: true,
                  property: { select: { id: true, title: true } },
                  persons: {
                    where: { role: 'Inquilino' },
                    select: { role: true, person: { select: { id: true, firstName: true, lastName: true } } },
                  },
                },
              },
            },
          },
          account: { select: { id: true, name: true, kind: true } },
          receipt: { select: { id: true, series: true, number: true } },
        },
      }),
      this.prisma.client.payment.count({ where }),
      this.prisma.client.payment.groupBy({ by: ['currency'], where: active, _sum: { amount: true }, _count: { _all: true } }),
      this.prisma.client.payment.groupBy({
        by: ['currency', 'method'],
        where: active,
        _sum: { amount: true },
        _count: { _all: true },
      }),
    ]);
    const totals = (sums as any[])
      .map((row) => ({ currency: row.currency as string, count: row._count._all as number, amount: amountOf(row._sum.amount) }))
      .sort((a, b) => b.count - a.count || a.currency.localeCompare(b.currency));
    const byMethod = (methods as any[])
      .map((row) => ({
        currency: row.currency as string,
        method: row.method as string,
        count: row._count._all as number,
        amount: amountOf(row._sum.amount),
      }))
      .sort((a, b) => a.currency.localeCompare(b.currency) || new Money(b.amount).comparedTo(a.amount));
    return {
      items: items.map((p: any) => {
        const contract = p.liquidacion?.contract;
        return {
          ...p,
          voided: Boolean(p.voidedAt),
          property: contract?.property?.title ?? null,
          tenantName: personName(getParty<any>(contract ?? {}, 'Inquilino')?.person) || null,
        };
      }),
      total,
      totals,
      byMethod,
      month: filters.month ?? null,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  /**
   * Lo que falta cobrar (DEF-257): vencido y pendiente por moneda, sin sumar monedas distintas,
   * con el saldo exacto (texto con 2 decimales) y los cobros anulados fuera de la cuenta.
   */
  async debtSummary() {
    // Cada liquidación por cobrar con lo cobrado vigente: la suma sale de la base (una fila por liquidación) en lugar
    // de traer cada cobro.
    const [rows, paidByLiquidacion] = await Promise.all([
      this.prisma.client.liquidacion.findMany({
        where: { status: { in: [...RECEIVABLE_STATUSES] } },
        select: {
          id: true,
          period: true,
          dueDate: true,
          total: true,
          currency: true,
          status: true,
          contractId: true,
        },
        // Las del mismo mes salen en el orden en que se emitieron, no en el físico de la tabla.
        orderBy: [{ period: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.client.payment.groupBy({
        by: ['liquidacionId'],
        where: { ...ACTIVE_PAYMENTS, liquidacion: { status: { in: [...RECEIVABLE_STATUSES] } } },
        _sum: { amount: true },
      }),
    ]);
    const paid = new Map(paidByLiquidacion.map((g) => [g.liquidacionId, g._sum.amount]));
    const receivables = rows.map((row) => {
      const amount = paid.get(row.id);
      return { ...row, payments: amount ? [{ amount }] : [] };
    });
    const { overdue, pending } = splitReceivables(receivables, todayInAR());
    const withBalance = (rows: typeof receivables) =>
      rows.map(({ payments, ...liq }) => ({
        ...liq,
        saldo: outstandingBalance({ total: liq.total, payments }).toFixed(2),
      }));
    const currencies = [...new Set([...overdue, ...pending].map((l) => l.currency as string))].sort((a, b) =>
      a === 'ARS' ? -1 : b === 'ARS' ? 1 : a.localeCompare(b),
    );
    const bucket = (rows: typeof receivables, currency: string) => {
      const of = rows.filter((l) => l.currency === currency);
      return { count: of.length, monto: sumOutstanding(of).toFixed(2) };
    };
    return {
      byCurrency: currencies.map((currency) => ({
        currency,
        vencida: bucket(overdue, currency),
        pendiente: bucket(pending, currency),
      })),
      items: [...withBalance(overdue), ...withBalance(pending)],
    };
  }
}
