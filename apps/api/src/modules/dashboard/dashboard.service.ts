import { byCode } from '../../common/compare';
import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { Money, type MoneyInput, OwnerLedgerEntryType, RECEIVABLE_STATUSES, monthStartUTC, periodKey, personName, propertyLabel, sumMoney, todayInAR } from '@realfy/shared';
import { ACTIVE_PAYMENTS,
  isOverdue,
  outstandingBalance,
  sumOutstanding,
} from '../liquidaciones/receivables';
import { PrismaService } from '../../common/prisma/prisma.service';
import { includeDeleted } from '../../common/prisma/soft-delete';
import { environmentFilter } from '../invoices/arca/arca-environment';
import { signedTotal } from '../invoices/payment-fiscal-status';
import { getParty } from '../contracts/contract-parties';
import { getEffectiveEndDate } from '../contracts/contract-terms';
import {
  buildMonthRange,
  buildBuckets,
  aggregateIntoBuckets,
  computeOccupancyPct,
  DateRange,
} from './dashboard-calculations';
import { DashboardCacheService } from './dashboard-cache.service';

const MONTHS_ES = [
  'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic',
];

export interface ProfitabilityRow {
  propertyId: string;
  label: string;
  revenue: number;
  expenses: number;
  net: number;
  /** Moneda de los importes: una propiedad tiene una fila por moneda y nunca se suman. */
  currency: string;
}

export interface CashFlowRow {
  period: string;
  /** Moneda de los importes: un renglón por período y moneda. */
  currency: string;
  inflow: number;
  outflow: number;
  net: number;
}

export interface DelinquencyResult {
  current: number;
  trend: Array<{ month: string; pct: number }>;
}

export interface FiscalStatsResult {
  emissionsLast30d: {
    count: number;
    /**
     * Una fila por emisor, moneda y ambiente (nunca se suman pesos con dólares ni lo simulado con lo real). `invoiced`: facturas
     * y notas de débito; `credited`: notas de crédito; `totalAmount`: el neto (lo facturado menos lo acreditado).
     */
    byIssuer: Array<{
      issuerId: string;
      cuit: string;
      businessName: string;
      currency: string;
      environment: string;
      count: number;
      invoiced: string;
      credited: string;
      totalAmount: string;
    }>;
  };
  errorsLast30d: {
    count: number;
    rate: string;
    topErrors: Array<{ errorCode: string; count: number }>;
  };
  avgCaeLatencyMs: number;
  certificate: {
    exists: boolean;
    daysToExpiry?: number;
    isProduction?: boolean;
    /** `false`: la clave privada guardada no se puede leer y hay que volver a subir el certificado. */
    keyReadable?: boolean;
  };
  issuers: {
    active: number;
    pending: number;
    revoked: number;
  };
}

/** Una liquidación por cobrar tal como la lee el panel: con sus cobros vigentes para el saldo. */
interface ReceivableRow {
  id: string;
  period: Date;
  dueDate: Date;
  total: MoneyInput;
  currency: unknown;
  status: unknown;
  payments: Array<{ amount: MoneyInput }>;
  contract?: { property?: { title?: string | null } | null } | null;
}

/** Las cifras de dinero del panel para una moneda que no es el peso: alquiler mensual, cobranzas y deuda. */
function foreignCurrencyFigures(
  currency: string,
  contracts: Array<{ rentAmount: { toString(): string } | null }>,
  receivableRows: ReceivableRow[],
  pagadaOfMonth: number,
  today: Date,
  portfolioValue: number,
) {
  const curKey = periodKey(today);
  const monthlyRentRoll = sumMoney(contracts.map((c) => c.rentAmount?.toString() ?? '0')).toNumber();
  const receivables = receivableRows.filter((l) => outstandingBalance(l).gt(0));
  const overdue = receivables.filter((l) => isOverdue(l as any, today));
  const pendingCurrent = receivables.filter((l) => !isOverdue(l as any, today) && periodKey(l.period) === curKey);
  const pagada = pagadaOfMonth;
  const pendiente = sumOutstanding(pendingCurrent).toNumber();
  const vencida = sumOutstanding(overdue).toNumber();
  const total = pagada + pendiente + vencida;
  return {
    currency,
    monthlyRentRoll: Math.round(monthlyRentRoll),
    portfolioValue: Math.round(portfolioValue),
    activeContracts: contracts.length,
    collections: {
      total: Math.round(total),
      pagada: Math.round(pagada),
      pendiente: Math.round(pendiente),
      vencida: Math.round(vencida),
      rate: total > 0 ? Math.round((pagada / total) * 100) : 0,
    },
    delinquency: { overdueAmount: Math.round(vencida) },
    pendingLiquidaciones: receivables.length,
  };
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: DashboardCacheService,
  ) {}

  async getStats() {
    const now = new Date();
    // Los vencimientos son fechas sin hora: se cuentan contra el día calendario
    // de Buenos Aires, no contra el instante (de noche ya es "mañana" en UTC).
    const today = todayInAR(now);

    const curKey = periodKey(today);
    // La serie de ingresos mira los últimos seis meses (el actual incluido): nada anterior se lee.
    const trendStart = monthStartUTC(today.getUTCFullYear(), today.getUTCMonth() + 1 - 5);
    // Un estado con saldo por cobrar o ya cobrado cuenta en el ciclo del mes.
    const CYCLE_STATUSES = ['Pagada', ...RECEIVABLE_STATUSES] as any[];

    // La historia de liquidaciones no se trae: lo que se cobra, lo que falta y la serie salen de agregaciones en la
    // base. Solo las que esperan cobro (con sus pagos, para el saldo) se leen fila por fila.
    const [
      properties,
      activeContracts,
      receivableRows,
      expectedByMonth,
      collectedByMonth,
      cycleCounts,
      liquidacionCurrencies,
      openTickets,
      totalServices,
    ] = await Promise.all([
      this.prisma.client.property.findMany({
        select: {
          id: true,
          title: true,
          type: true,
          operations: { select: { operationType: true, price: true, state: true, currency: true } },
        },
      }),
      this.prisma.client.contract.findMany({
        where: { status: 'Activo' },
        select: {
          id: true,
          rentAmount: true,
          rentCurrency: true,
          endDate: true,
          actualEndDate: true,
          property: { select: { title: true } },
          persons: {
            select: { role: true, person: { select: { firstName: true, lastName: true } } },
          },
        },
      }),
      this.prisma.client.liquidacion.findMany({
        where: { status: { in: [...RECEIVABLE_STATUSES] } },
        select: {
          id: true,
          period: true,
          dueDate: true,
          total: true,
          currency: true,
          status: true,
          payments: { where: ACTIVE_PAYMENTS, select: { amount: true } },
          contract: { select: { property: { select: { title: true } } } },
        },
        // Empata por alta: la agenda muestra las cinco más antiguas y no puede depender del orden físico de la tabla.
        orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      }),
      // Ingreso esperado por mes y moneda: una liquidación anulada no es ingreso esperado.
      this.prisma.client.liquidacion.groupBy({
        by: ['period', 'currency'],
        where: { period: { gte: trendStart }, status: { not: 'Anulada' } },
        _sum: { total: true },
      }),
      // Cobrada: `Pagada` y no cerrada sin cobro (una liquidación que se dio por cerrada sin que se cobrara no suma como cobrada).
      this.prisma.client.liquidacion.groupBy({
        by: ['period', 'currency'],
        where: { period: { gte: trendStart }, status: 'Pagada', closedWithoutPaymentAt: null },
        _sum: { total: true },
      }),
      this.prisma.client.liquidacion.groupBy({
        by: ['period', 'currency'],
        where: { period: { gte: monthStartUTC(today.getUTCFullYear(), today.getUTCMonth() + 1) }, status: { in: CYCLE_STATUSES } },
        _count: { _all: true },
      }),
      // Las monedas que alguna vez tuvieron una liquidación tienen su bloque aunque hoy no tengan movimientos.
      this.prisma.client.liquidacion.groupBy({ by: ['currency'] }),
      this.prisma.client.ticket.findMany({
        // Abierto = no resuelto, cerrado ni cancelado y de una propiedad vigente: lo mismo que lista `/tickets?open=true`.
        where: {
          status: { notIn: ['Resuelto', 'Cerrado', 'Cancelado'] },
          property: { deletedAt: null },
        },
        select: {
          id: true,
          title: true,
          priority: true,
          status: true,
          createdAt: true,
          property: { select: { title: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.client.service.count({ where: { isActive: true, property: { deletedAt: null } } }),
    ]);

    // Suma de un grupo de la agregación (importes exactos) en el mes y la moneda pedidos.
    const sumOfMonth = (
      groups: Array<{ period: Date; currency: unknown; _sum: { total: { toString(): string } | null } }>,
      key: string,
      currency: string,
    ) =>
      sumMoney(
        groups
          .filter((g) => periodKey(g.period) === key && ((g.currency as string) ?? 'ARS') === currency)
          .map((g) => g._sum.total?.toString() ?? '0'),
      );

    // Valor de la cartera: el precio más alto de cada propiedad, por moneda (un precio en dólares no se suma a uno en pesos).
    const portfolioByCurrency = new Map<string, number>();
    for (const p of properties) {
      const best = new Map<string, number>();
      for (const o of p.operations) {
        const price = Number(o.price ?? 0);
        const cur = ((o as any).currency as string) ?? 'ARS';
        if (price > 0) best.set(cur, Math.max(best.get(cur) ?? 0, price));
      }
      for (const [cur, price] of best) portfolioByCurrency.set(cur, (portfolioByCurrency.get(cur) ?? 0) + price);
    }
    const portfolioValue = portfolioByCurrency.get('ARS') ?? 0;

    // Los importes de monedas distintas no se suman: las cifras de arriba son en pesos y cada otra
    // moneda con movimientos tiene su propio bloque en `byCurrency`.
    const byCurrency = [
      ...new Set([
        ...activeContracts.map((c) => c.rentCurrency as string),
        ...liquidacionCurrencies.map((g) => g.currency as string),
        ...properties.flatMap((p) => p.operations.map((o) => ((o as any).currency as string) ?? 'ARS')),
      ]),
    ]
      .filter((cur) => cur && cur !== 'ARS')
      .sort(byCode)
      .map((cur) =>
        foreignCurrencyFigures(
          cur,
          activeContracts.filter((c) => c.rentCurrency === cur),
          receivableRows.filter((l) => l.currency === cur),
          sumOfMonth(collectedByMonth, curKey, cur).toNumber(),
          today,
          portfolioByCurrency.get(cur) ?? 0,
        ),
      );

    // ── Occupancy ──────────────────────────────────────────
    // La ocupación es la de la cartera de alquiler: una propiedad que solo se vende no está
    // "vacante". Es la misma cartera que el listado al que lleva el indicador.
    const rentalPortfolio = properties.filter((p) =>
      p.operations.some((o) => o.operationType === 'Alquiler' && o.state !== 'Archivado'),
    );
    const totalProperties = rentalPortfolio.length;
    const occupiedUnits = rentalPortfolio.filter((p) =>
      p.operations.some(
        (o) => o.operationType === 'Alquiler' && ['Alquilado', 'Ocupado'].includes(o.state as string),
      ),
    ).length;
    const vacantUnits = Math.max(0, totalProperties - occupiedUnits);
    const occupancyRate =
      totalProperties > 0 ? Math.round((occupiedUnits / totalProperties) * 100) : 0;

    // ── Portfolio composition by type ──────────────────────
    const typeCounts = new Map<string, number>();
    for (const p of properties) {
      typeCounts.set(p.type as string, (typeCounts.get(p.type as string) ?? 0) + 1);
    }
    const propertiesByType = [...typeCounts.entries()]
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count);

    // ── Rent roll (monthly expected income from active leases) ──
    const arsContracts = activeContracts.filter((c) => (c.rentCurrency ?? 'ARS') === 'ARS');
    const monthlyRentRoll = sumMoney(arsContracts.map((c) => c.rentAmount?.toString() ?? '0')).toNumber();
    const avgRent = arsContracts.length > 0 ? Math.round(monthlyRentRoll / arsContracts.length) : 0;

    // ── Contract expirations ───────────────────────────────
    const daysLeftOf = (c: (typeof activeContracts)[number]) =>
      Math.round((getEffectiveEndDate(c).getTime() - today.getTime()) / 86400000);
    // Tramos disjuntos: un contrato que vence justo el día 30 cuenta una sola vez.
    const within = (fromDay: number, toDay: number) =>
      activeContracts.filter((c) => {
        const left = daysLeftOf(c);
        return left >= fromDay && left <= toDay;
      }).length;
    const expiringContracts = {
      within30: within(0, 30),
      within60: within(31, 60),
      within90: within(61, 90),
    };

    const tenantName = (c: (typeof activeContracts)[number]) => {
      const inq = getParty(c, 'Inquilino')?.person;
      return personName(inq) || '—';
    };
    const expiringAll = activeContracts.filter((c) => daysLeftOf(c) >= 0 && daysLeftOf(c) <= 90);
    const expiringAgenda = expiringAll
      .sort((a, b) => getEffectiveEndDate(a).getTime() - getEffectiveEndDate(b).getTime())
      .slice(0, 5)
      .map((c) => ({
        id: c.id,
        property: propertyLabel(c.property) || '—',
        tenant: tenantName(c),
        endDate: getEffectiveEndDate(c).toISOString(),
        daysLeft: daysLeftOf(c),
      }));

    // ── Collections (current cycle) + delinquency (all outstanding) ──
    // Por cobrar = saldo pendiente (total menos pagos) de las liquidaciones
    // por cobrar; vencida = Vencida, o Enviada con el vencimiento pasado.
    const withBalance = receivableRows.filter((l) => outstandingBalance(l).gt(0));
    const receivables = withBalance.filter((l) => ((l.currency as string) ?? 'ARS') === 'ARS');
    const overdueList = receivables.filter((l) => isOverdue(l as any, today));
    const pendingCurrent = receivables.filter(
      (l) => !isOverdue(l as any, today) && periodKey(l.period) === curKey,
    );
    // pagada: cobrado en el ciclo actual (liquidaciones Pagada de este período)
    const pagadaMoney = sumOfMonth(collectedByMonth, curKey, 'ARS');
    const pagada = pagadaMoney.toNumber();
    const currentCycleCount = cycleCounts
      .filter((g) => periodKey(g.period) === curKey && ((g.currency as string) ?? 'ARS') === 'ARS')
      .reduce((acc, g) => acc + g._count._all, 0);
    const pendiente = sumOutstanding(pendingCurrent).toNumber(); // facturado sin cobrar del ciclo actual
    const vencida = sumOutstanding(overdueList).toNumber(); // deuda vencida acumulada (todos los ciclos)
    const collectionsTotal = pagadaMoney.plus(pendiente).plus(vencida).toNumber();
    const collectionRate =
      collectionsTotal > 0 ? Math.round((pagada / collectionsTotal) * 100) : 0;

    // La agenda lista las deudas de todas las monedas, cada una con la suya, ya ordenadas por vencimiento.
    const pendingRows = withBalance;
    const pendingList = pendingRows.slice(0, 5).map((l) => ({
      id: l.id,
      property: propertyLabel(l.contract?.property) || '—',
      period: l.period.toISOString(),
      amount: Math.round(outstandingBalance(l).toNumber()),
      currency: (l.currency as string) ?? 'ARS',
      status: l.status,
    }));
    const pendingLiquidaciones = pendingRows.length;

    // ── Revenue trend — last 6 months (expected vs collected) ──
    const revenueTrend: { period: string; month: string; expected: number; collected: number }[] = [];
    for (let i = 5; i >= 0; i--) {
      const d = monthStartUTC(today.getUTCFullYear(), today.getUTCMonth() + 1 - i);
      const key = periodKey(d);
      const expected = sumOfMonth(expectedByMonth, key, 'ARS').toNumber();
      const collected = sumOfMonth(collectedByMonth, key, 'ARS').toNumber();
      revenueTrend.push({
        // `period` (AAAA-MM) permite escribir el mes en el idioma de la pantalla; `month` queda por compatibilidad.
        period: key,
        month: MONTHS_ES[d.getUTCMonth()],
        expected: Math.round(expected),
        collected: Math.round(collected),
      });
    }

    // ── Tickets ────────────────────────────────────────────
    const urgentSet = ['Urgente', 'Alta'];
    const ticketsAgenda = openTickets
      .slice()
      .sort((a, b) => {
        const order = { Urgente: 0, Alta: 1, Media: 2, Baja: 3 } as Record<string, number>;
        return (order[a.priority as string] ?? 9) - (order[b.priority as string] ?? 9);
      })
      .slice(0, 5)
      .map((t) => ({
        id: t.id,
        title: t.title,
        priority: t.priority,
        status: t.status,
        property: propertyLabel(t.property) || '—',
      }));

    return {
      currency: 'ARS',
      byCurrency,
      // headline financials
      monthlyRentRoll: Math.round(monthlyRentRoll),
      avgRent,
      portfolioValue: Math.round(portfolioValue),
      // occupancy
      totalProperties,
      occupiedUnits,
      vacantUnits,
      occupancyRate,
      activeContracts: activeContracts.length,
      // collections
      collections: {
        total: Math.round(collectionsTotal),
        pagada: Math.round(pagada),
        pendiente: Math.round(pendiente),
        vencida: Math.round(vencida),
        rate: collectionRate,
        // Mes al que corresponden `pagada` y `pendiente`, y cuántas liquidaciones
        // emitidas tiene: con 0 el panel puede decir "sin liquidaciones este mes"
        // en lugar de mostrar una tasa de 0 %.
        period: curKey,
        count: currentCycleCount,
      },
      delinquency: {
        overdueAmount: Math.round(vencida),
        rate: collectionsTotal > 0 ? Math.round((vencida / collectionsTotal) * 100) : 0,
        // La deuda vencida contra lo que la cartera factura por mes. A diferencia
        // de `rate`, no depende de que el mes en curso ya tenga liquidaciones.
        rentRollRate: monthlyRentRoll > 0 ? Math.round((vencida / monthlyRentRoll) * 100) : null,
      },
      tickets: {
        open: openTickets.length,
        urgent: openTickets.filter((t) => urgentSet.includes(t.priority as string)).length,
      },
      pendingLiquidaciones,
      totalServices,
      expiringContracts,
      propertiesByType,
      revenueTrend,
      agenda: {
        expiring: expiringAgenda,
        collections: pendingList,
        tickets: ticketsAgenda,
        // La agenda muestra los cinco primeros de cada grupo; el total real es el que cuenta el enlace.
        totals: {
          expiring: expiringAll.length,
          collections: pendingLiquidaciones,
          tickets: openTickets.length,
        },
      },
    };
  }

  /**
   * Occupancy trend: percentage of occupied properties at end-of-month for
   * each of the last `rangeMonths` months (inclusive of the current month).
   *
   * CAVEAT: No historical state snapshots exist in this schema (PropertyOperation
   * only stores the current `state`). The calculation therefore uses the current
   * state as a proxy for every month — it is accurate for the present but will
   * misrepresent past months when properties change state over time.
   * A future improvement would add a `PropertyStateHistory` table with
   * (propertyOperationId, state, changedAt) to reconstruct point-in-time views.
   *
   * Numerator:   PropertyOperation rows where operationType=Alquiler AND
   *              state IN [Alquilado, Ocupado] AND createdAt <= EoM,
   *              scoped to tenantId.
   * Denominator: PropertyOperation rows where operationType=Alquiler AND
   *              state != Archivado AND createdAt <= EoM,
   *              scoped to tenantId.
   */
  async getOccupancyTrend(
    tenantId: string,
    rangeMonths: number = 12,
  ): Promise<Array<{ month: string; occupancyPct: number }>> {
    const cacheKey = 'getOccupancyTrend';
    const args = [tenantId, rangeMonths];
    const cached = this.cache.get<Array<{ month: string; occupancyPct: number }>>(tenantId, cacheKey, args);
    if (cached) return cached;

    const months = buildMonthRange(rangeMonths);

    // La ocupación de un mes pasado se deriva de los contratos que estaban
    // vigentes ese mes, que es el único dato con historia que tiene el sistema.
    // Contar el estado actual de la operación filtrando por su fecha de alta no
    // describe el pasado: proyecta hacia atrás la foto de hoy, y una propiedad
    // alquilada esta semana apareceria como ocupada todos los meses anteriores.
    const results = await Promise.all(
      months.map(async ({ label, eom, eomInstant }) => {
        const [conContrato, enCartera] = await Promise.all([
          (this.prisma.client as any).contract.findMany({
            where: {
              tenantId,
              startDate: { lte: eom },
              OR: [
                // `closedAt` es el instante en que se cerró: se compara con el fin del mes en Buenos Aires.
                { closedAt: { gte: eomInstant } },
                { closedAt: null, actualEndDate: { gte: eom } },
                { closedAt: null, actualEndDate: null, endDate: { gte: eom } },
                // Rescindido con las llaves todavía afuera: sigue ocupando la propiedad.
                { status: 'Rescindido', terminationDate: { not: null }, deliveredAt: null },
              ],
            },
            select: { propertyId: true },
            distinct: ['propertyId'],
          }),
          (this.prisma.client as any).propertyOperation.findMany({
            where: {
              tenantId,
              operationType: 'Alquiler',
              state: { not: 'Archivado' },
              createdAt: { lte: eomInstant },
            },
            select: { propertyId: true },
            distinct: ['propertyId'],
          }),
        ]);

        // El denominador tambien tiene que ser el de ese mes, no el de hoy. Se
        // toma la cartera de alquiler dada de alta hasta entonces, y se le suman
        // las propiedades que ese mes tenian contrato: si estaban alquiladas,
        // formaban parte de la cartera, aunque su registro se haya cargado
        // despues. Asi el ocupado nunca puede superar al total.
        const ocupadas = new Set<string>(
          conContrato.map((c: { propertyId: string }) => c.propertyId),
        );
        const cartera = new Set<string>([
          ...ocupadas,
          ...enCartera.map((o: { propertyId: string }) => o.propertyId),
        ]);

        return {
          month: label,
          occupancyPct: computeOccupancyPct(ocupadas.size, cartera.size),
        };
      }),
    );

    this.cache.set(tenantId, cacheKey, args, results);
    return results;
  }

  /**
   * Profitability by property over a date range.
   *
   * Revenue rule: sum of Payment.amount for Payments whose paidAt ∈ range and
   * whose Liquidacion belongs to a contract for this property AND the
   * Liquidacion status is Pagada.
   *
   * Expenses rule: sum of LiquidacionLineItem.amount for line items whose type
   * is NOT 'Alquiler' and NOT 'Descuento'. Rationale: the schema has no
   * `direction` field on LiquidacionLineItem. LineItemType values are:
   *   Alquiler  → main rent component (not an "extra" expense)
   *   Ajuste    → rent adjustment (outflow to tenant/cost of adjustment)
   *   Extra     → extra charge applied to the liquidación (outflow cost)
   *   Descuento → discount applied (reduces total, not a cost outflow)
   *   Multa     → penalty/fine (outflow cost)
   * Therefore, outflow = Ajuste + Extra + Multa (all non-Alquiler, non-Descuento).
   * Only items linked to Liquidaciones whose Payments fell within the range are
   * counted, scoped to tenantId.
   *
   * Returns results sorted by net descending.
   */
  async getProfitabilityByProperty(
    tenantId: string,
    range: DateRange,
  ): Promise<ProfitabilityRow[]> {
    const cacheKey = 'getProfitabilityByProperty';
    const args = [tenantId, range];
    const cached = this.cache.get<ProfitabilityRow[]>(tenantId, cacheKey, args);
    if (cached) return cached;

    // Fetch all payments in range with their liquidacion + contract + property
    const payments = await (this.prisma.client as any).payment.findMany({
      where: {
        tenantId,
        paidAt: { gte: range.from, lte: range.to },
        ...ACTIVE_PAYMENTS,
      },
      select: {
        amount: true,
        currency: true,
        liquidacion: {
          select: {
            id: true,
            status: true,
            contract: {
              select: {
                propertyId: true,
                property: {
                  select: { id: true, title: true, street: true, number: true, city: true },
                },
              },
            },
          },
        },
      },
    });

    // Collect liquidacion IDs for paid liquidaciones within range
    const liquidacionIds = new Set<string>();
    const propertyMap = new Map<string, { label: string }>();
    // Un renglón por propiedad y moneda: los importes de monedas distintas no se suman.
    const revenueMap = new Map<string, Money>();
    const key = (propertyId: string, currency: string) => `${propertyId}|${currency}`;

    for (const p of payments) {
      if (p.liquidacion?.status !== 'Pagada') continue;
      const prop = p.liquidacion?.contract?.property;
      const propertyId = p.liquidacion?.contract?.propertyId;
      if (!propertyId) continue;

      liquidacionIds.add(p.liquidacion.id as string);

      if (!propertyMap.has(propertyId)) {
        const parts = [prop?.street, prop?.number, prop?.city].filter(Boolean);
        propertyMap.set(propertyId, {
          label: parts.length > 0 ? parts.join(' ') : (prop?.title ?? propertyId),
        });
      }
      const k = key(propertyId, p.currency ?? 'ARS');
      revenueMap.set(k, (revenueMap.get(k) ?? new Money(0)).plus(p.amount.toString()));
    }

    // Fetch expense line items for those liquidaciones
    const expenseMap = new Map<string, Money>();
    if (liquidacionIds.size > 0) {
      const lineItems = await (this.prisma.client as any).liquidacionLineItem.findMany({
        where: {
          tenantId,
          liquidacionId: { in: Array.from(liquidacionIds) },
          // Outflow types: Ajuste, Extra, Multa (see docblock above)
          type: { in: ['Ajuste', 'Extra', 'Multa'] },
        },
        select: {
          amount: true,
          liquidacion: {
            select: { currency: true, contract: { select: { propertyId: true } } },
          },
        },
      });

      for (const li of lineItems) {
        const propertyId = li.liquidacion?.contract?.propertyId;
        if (!propertyId) continue;
        const k = key(propertyId, li.liquidacion?.currency ?? 'ARS');
        expenseMap.set(k, (expenseMap.get(k) ?? new Money(0)).plus(li.amount.toString()));
      }
    }

    // Build result set from all seen properties and currencies (union of revenue + expense maps)
    const allKeys = new Set([...revenueMap.keys(), ...expenseMap.keys()]);
    const rows: ProfitabilityRow[] = [];

    for (const k of allKeys) {
      const [propertyId, currency] = k.split('|');
      const revenue = revenueMap.get(k) ?? new Money(0);
      const expenses = expenseMap.get(k) ?? new Money(0);
      rows.push({
        propertyId,
        label: propertyMap.get(propertyId)?.label ?? propertyId,
        revenue: revenue.toNumber(),
        expenses: expenses.toNumber(),
        net: revenue.minus(expenses).toNumber(),
        currency,
      });
    }

    rows.sort((a, b) => b.net - a.net);
    this.cache.set(tenantId, cacheKey, args, rows);
    return rows;
  }

  /**
   * Cash flow aggregated by month or ISO week over a date range.
   *
   * Inflow:  sum of Payment.amount where paidAt falls in the bucket.
   * Outflow: pagos a los locadores de la cuenta corriente (ADR-0009): los
   *          asientos Transferencia y EntregaEfectivo cuya fecha cae en el
   *          período, más las rendiciones viejas depositadas en él (histórico de
   *          solo lectura, `netDeposit` por `depositedAt`). Sin pagos, 0.
   *
   * Returns one row per bucket covering the range, with net = inflow - outflow.
   */
  async getCashFlow(
    tenantId: string,
    range: DateRange,
    granularity: 'month' | 'week' = 'month',
  ): Promise<CashFlowRow[]> {
    const cacheKey = 'getCashFlow';
    const args = [tenantId, range, granularity];
    const cached = this.cache.get<CashFlowRow[]>(tenantId, cacheKey, args);
    if (cached) return cached;

    const [payments, payouts, rendiciones] = await Promise.all([
      (this.prisma.client as any).payment.findMany({
        where: {
          tenantId,
          paidAt: { gte: range.from, lte: range.to },
          ...ACTIVE_PAYMENTS,
        },
        select: { amount: true, currency: true, paidAt: true },
      }),
      (this.prisma.client as any).ownerLedgerEntry.findMany({
        where: {
          tenantId,
          type: { in: [OwnerLedgerEntryType.Transferencia, OwnerLedgerEntryType.EntregaEfectivo] },
          date: { gte: range.from, lte: range.to },
        },
        select: { amount: true, currency: true, date: true },
      }),
      (this.prisma.client as any).ownerRendicion.findMany({
        where: {
          tenantId,
          depositedAt: { gte: range.from, lte: range.to },
        },
        select: { netDeposit: true, currency: true, depositedAt: true },
      }),
    ]);

    // Un renglón por período y moneda: los importes de monedas distintas no se suman.
    const currencies = [
      ...new Set<string>([
        ...payments.map((p: any) => (p.currency as string) ?? 'ARS'),
        ...payouts.map((p: any) => (p.currency as string) ?? 'ARS'),
        ...rendiciones.filter((r: any) => r.depositedAt != null).map((r: any) => (r.currency as string) ?? 'ARS'),
      ]),
    ].sort((a, b) => (a === 'ARS' ? -1 : b === 'ARS' ? 1 : a.localeCompare(b)));
    if (currencies.length === 0) currencies.push('ARS');
    const buckets = buildBuckets(range, granularity);
    const result: CashFlowRow[] = [];
    for (const currency of currencies) {
      const only = (list: any[], pick: (x: any) => string | undefined) => list.filter((x) => (pick(x) ?? 'ARS') === currency);
      const inflowByBucket = aggregateIntoBuckets(
        only(payments, (p) => p.currency).map((p: any) => ({ date: new Date(p.paidAt), amount: Number(p.amount) })),
        granularity,
      );
      const outflowByBucket = aggregateIntoBuckets(
        [
          ...only(payouts, (p) => p.currency).map((p: any) => ({ date: new Date(p.date), amount: -Number(p.amount) })),
          ...only(
            rendiciones.filter((r: any) => r.depositedAt != null),
            (r) => r.currency,
          ).map((r: any) => ({ date: new Date(r.depositedAt), amount: Number(r.netDeposit) })),
        ],
        granularity,
      );
      for (const period of buckets) {
        const inflow = inflowByBucket.get(period) ?? 0;
        const outflow = outflowByBucket.get(period) ?? 0;
        result.push({ period, currency, inflow, outflow, net: Math.round((inflow - outflow) * 100) / 100 });
      }
    }

    this.cache.set(tenantId, cacheKey, args, result);
    return result;
  }

  /**
   * Delinquency rate: ratio of overdue-pending Liquidaciones to total active ones.
   *
   * `current`: Vencida Liquidaciones / (Vencida + Enviada + Aprobada + Borrador + Revision)
   *            as of today.  0 when denominator is 0.
   *
   * `trend`: same ratio computed at the end of each of the last 12 months.
   *          Uses Liquidacion.dueDate as the proxy for "overdue at EoM":
   *            overdue  = status=Vencida AND dueDate <= EoM
   *            active   = status NOT IN (Pagada, Anulada) AND period <= EoM
   *
   * CAVEAT: Like occupancy trend, this uses current Liquidacion status; there
   * is no historical status-change log in this schema. Rows whose status has
   * since been paid will undercount historical delinquency.
   */
  async getDelinquencyRate(tenantId: string): Promise<DelinquencyResult> {
    const cacheKey = 'getDelinquencyRate';
    const args = [tenantId];
    const cached = this.cache.get<DelinquencyResult>(tenantId, cacheKey, args);
    if (cached) return cached;

    const activeStatuses = ['Borrador', 'Revision', 'Aprobada', 'Enviada', 'Vencida'];

    // Dos agregaciones en lugar de una cuenta por mes y por tasa: las activas por período y estado, y las vencidas por
    // fecha de vencimiento. Los meses de la serie salen de sumar esos grupos, que son pocos (uno por mes y estado).
    const [activeByPeriod, overdueByDueDate] = await Promise.all([
      (this.prisma.client as any).liquidacion.groupBy({
        by: ['period', 'status'],
        where: { tenantId, status: { in: activeStatuses } },
        _count: { _all: true },
      }) as Promise<Array<{ period: Date; status: string; _count: { _all: number } }>>,
      (this.prisma.client as any).liquidacion.groupBy({
        by: ['dueDate'],
        where: { tenantId, status: 'Vencida' },
        _count: { _all: true },
      }) as Promise<Array<{ dueDate: Date; _count: { _all: number } }>>,
    ]);
    const countOf = <T extends { _count: { _all: number } }>(rows: T[]) => rows.reduce((acc, r) => acc + r._count._all, 0);

    // Current rate
    const vencidaCount = countOf(activeByPeriod.filter((g) => g.status === 'Vencida'));
    const activeCount = countOf(activeByPeriod);
    const current = activeCount === 0 ? 0 : Math.round((vencidaCount / activeCount) * 10000) / 100;

    // 12-month trend
    const trend = buildMonthRange(12).map(({ label, eom }) => {
      const overdue = countOf(overdueByDueDate.filter((g) => g.dueDate <= eom));
      const total = countOf(activeByPeriod.filter((g) => g.period <= eom));
      const pct = total === 0 ? 0 : Math.round((overdue / total) * 10000) / 100;
      return { month: label, pct };
    });

    const result: DelinquencyResult = { current, trend };
    this.cache.set(tenantId, cacheKey, args, result);
    return result;
  }

  /**
   * Fiscal stats widget — aggregates AFIP emission metrics for the given tenant.
   *
   * All Decimal arithmetic is done with the Decimal library; results are
   * serialised as strings to avoid floating-point coercion.
   *
   * Queries:
   *  - ArcaRequestLog(operation='emit')  → count, error rate, latency, topErrors
   *  - Comprobante                        → per-issuer totals (last 30 days)
   *  - ArcaCertificate                    → cert presence, expiry, env
   *  - ArcaIssuer                         → delegation status counts
   */
  async getFiscalStats(tenantId: string): Promise<FiscalStatsResult> {
    const cacheKey = 'getFiscalStats';
    const args = [tenantId];
    const cached = this.cache.get<FiscalStatsResult>(tenantId, cacheKey, args);
    if (cached) return cached;

    const now = new Date();
    const since30d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

    const envFilter = await environmentFilter(this.prisma, tenantId);

    // ── 1. Emission logs last 30 days ────────────────────────────────────────
    const [emitLogs, issuerRows, cert, issuerCounts] = await Promise.all([
      (this.prisma.baseClient as any).arcaRequestLog.findMany({
        where: {
          tenantId,
          operation: 'emit',
          createdAt: { gte: since30d },
        },
        select: {
          success: true,
          latencyMs: true,
          errorCode: true,
        },
      }),
      // ── 2. Comprobantes per issuer last 30 days ──────────────────────────
      (this.prisma.baseClient as any).comprobante.findMany({
        where: {
          tenantId,
          status: 'Emitido',
          createdAt: { gte: since30d },
          ...envFilter,
          // Lo que se registró de un sistema externo no es facturación emitida por la plataforma.
          origin: 'plataforma',
        },
        select: { issuerId: true, currency: true, environment: true, cbteTipo: true, impTotal: true },
      }),
      // ── 3. Certificate ───────────────────────────────────────────────────
      (this.prisma.baseClient as any).arcaCertificate.findFirst({
        where: { tenantId },
        select: { notAfter: true, isProduction: true, isActive: true, keyDekWrapped: true },
      }),
      // ── 4. Issuer delegation status counts ──────────────────────────────
      (this.prisma.baseClient as any).arcaIssuer.groupBy({
        by: ['delegationStatus'],
        where: { tenantId, deletedAt: null },
        _count: { _all: true },
      }),
    ]);

    // ── Resolve issuer details for byIssuer ─────────────────────────────────
    const issuerIds = [...new Set((issuerRows as any[]).map((r: any) => r.issuerId as string).filter(Boolean))];

    const issuerDetails: any[] =
      issuerIds.length > 0
        ? await (this.prisma.baseClient as any).arcaIssuer.findMany({
            // Lo ya emitido nombra a su emisor aunque esté dado de baja (ADR-0020).
            where: { tenantId, id: { in: issuerIds }, ...includeDeleted() },
            select: { id: true, cuit: true, businessName: true },
          })
        : [];

    const issuerMap = new Map(issuerDetails.map((i: any) => [i.id, i]));

    // Una nota de crédito resta y una de débito suma (como el Libro IVA), por emisor, moneda y ambiente. Siempre en Decimal.
    const groups = new Map<string, { issuerId: string; currency: string; environment: string; count: number; invoiced: Decimal; credited: Decimal }>();
    for (const row of issuerRows as any[]) {
      const key = `${row.issuerId}|${row.currency}|${row.environment}`;
      const group = groups.get(key) ?? {
        issuerId: row.issuerId as string,
        currency: row.currency as string,
        environment: row.environment as string,
        count: 0,
        invoiced: new Decimal(0),
        credited: new Decimal(0),
      };
      const signed = signedTotal(row);
      group.count++;
      if (signed.isNegative()) group.credited = group.credited.minus(signed);
      else group.invoiced = group.invoiced.plus(signed);
      groups.set(key, group);
    }
    const byIssuer = [...groups.values()]
      .sort((a, b) => byCode(a.issuerId, b.issuerId) || byCode(a.currency, b.currency) || byCode(a.environment, b.environment))
      .map((group) => {
        const info = issuerMap.get(group.issuerId) ?? { cuit: '', businessName: '' };
        return {
          issuerId: group.issuerId,
          cuit: info.cuit as string,
          businessName: info.businessName as string,
          currency: group.currency,
          environment: group.environment,
          count: group.count,
          invoiced: group.invoiced.toFixed(2),
          credited: group.credited.toFixed(2),
          totalAmount: group.invoiced.minus(group.credited).toFixed(2),
        };
      });

    // ── Aggregate emit log metrics ───────────────────────────────────────────
    const totalEmissions = (emitLogs as any[]).length;
    const failedEmissions = (emitLogs as any[]).filter((l: any) => !l.success).length;
    const errorRate =
      totalEmissions > 0
        ? new Decimal(failedEmissions)
            .div(totalEmissions)
            .mul(100)
            .toFixed(2)
        : '0.00';

    // Average latency (only successful emit calls)
    const successfulLogs = (emitLogs as any[]).filter((l: any) => l.success);
    const avgCaeLatencyMs =
      successfulLogs.length > 0
        ? Math.round(
            successfulLogs.reduce((sum: number, l: any) => sum + (l.latencyMs ?? 0), 0) /
              successfulLogs.length,
          )
        : 0;

    // Top errors by errorCode
    const errorCodeMap = new Map<string, number>();
    for (const log of emitLogs as any[]) {
      if (!log.success && log.errorCode) {
        errorCodeMap.set(log.errorCode, (errorCodeMap.get(log.errorCode) ?? 0) + 1);
      }
    }
    const topErrors = Array.from(errorCodeMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([errorCode, count]) => ({ errorCode, count }));

    // ── Certificate summary ──────────────────────────────────────────────────
    let certificate: FiscalStatsResult['certificate'];
    if (!cert) {
      certificate = { exists: false };
    } else {
      const daysToExpiry = Math.ceil(
        (new Date(cert.notAfter).getTime() - now.getTime()) / (1000 * 60 * 60 * 24),
      );
      certificate = {
        exists: true,
        daysToExpiry,
        isProduction: cert.isProduction as boolean,
        keyReadable: Boolean(cert.keyDekWrapped),
      };
    }

    // ── Issuer delegation counts ─────────────────────────────────────────────
    const statusCount = (status: string) =>
      ((issuerCounts as any[]).find((r: any) => r.delegationStatus === status)?._count._all) ?? 0;

    const issuers = {
      active: statusCount('Active'),
      pending: statusCount('Pending'),
      revoked: statusCount('Revoked'),
    };

    const result: FiscalStatsResult = {
      emissionsLast30d: {
        count: totalEmissions,
        byIssuer,
      },
      errorsLast30d: {
        count: failedEmissions,
        rate: errorRate,
        topErrors,
      },
      avgCaeLatencyMs,
      certificate,
      issuers,
    };

    this.cache.set(tenantId, cacheKey, args, result);
    return result;
  }
}
