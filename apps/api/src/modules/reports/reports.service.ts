import {
  Injectable,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { environmentFilter } from '../invoices/arca/arca-environment';
import { netInvoicedByCurrency } from '../invoices/payment-fiscal-status';
import { getParty } from '../contracts/contract-parties';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import {
  OwnerStatementFilterSchema,
  PropertyProfitabilityFilterSchema,
  CashFlowFilterSchema,
  CommissionSummaryFilterSchema,
  PipelineAnalyticsFilterSchema,
  MorosidadFilterSchema,
  RendicionStatus,
  OwnerLedgerEntryType,
  PAYOUT_ENTRY_TYPES,
  OVERDUE_STATUSES,
  LiquidacionStatus,
  LeadStatus,
  PersonRole,
  formatDateAR,
  monthStartUTC,
  periodKey,
  todayInAR,
  personName,
  propertyLabel,
} from '@realfy/shared';
import Decimal from 'decimal.js';
import { REPORT_REGISTRY } from './report-registry';
import { ACTIVE_PAYMENTS, outstandingBalance } from '../liquidaciones/receivables';
import { parseOrThrow } from '../../common/validation/zod';

// ─── Row types for each report ──────────────────────────

export interface OwnerStatementRow {
  periodo: string;
  propiedad: string;
  cobrado: string;
  comision: string;
  honorarios: string;
  deducciones: string;
  depositoNeto: string;
  /** Moneda de los importes de la fila: nunca se suman monedas distintas. */
  moneda: string;
}

export interface PropertyProfitabilityRow {
  propiedad: string;
  cobrado: string;
  facturado: string;
  comisiones: string;
  ingresoNeto: string;
  /** Moneda de los importes de la fila: nunca se suman monedas distintas. */
  moneda: string;
}

export interface CashFlowRow {
  mes: string;
  /** `YYYY-MM`: con él cada pantalla y cada archivo escribe el mes en su idioma. */
  mesKey: string;
  ingresos: string;
  egresos: string;
  facturado: string;
  saldoNeto: string;
  /** Moneda de los importes de la fila: nunca se suman monedas distintas. */
  moneda: string;
}

export interface CommissionSummaryRow {
  propiedad: string;
  propietario: string;
  periodo: string;
  tipoComision: string;
  comision: string;
  honorarios: string;
  total: string;
  /** Moneda de los importes de la fila: nunca se suman monedas distintas. */
  moneda: string;
}

export interface PipelineAnalyticsRow {
  etapa: string;
  leadsActuales: string;
  convertidos: string;
  perdidos: string;
  tasaConversion: string;
  promedioConversionDias: string;
}

export interface MorosidadRow {
  propiedad: string;
  inquilino: string;
  periodo: string;
  vencimiento: string;
  diasVencidos: string;
  monto: string;
  moneda: string;
}

/** Sufijo de los renglones que salen de las rendiciones viejas (histórico de solo lectura, ADR-0009). */
const HISTORICAL = ' (rendición histórica)';

/** Pagos que salieron hacia el locador desde la inmobiliaria (egresos de caja). */
const PAYOUT_OUTFLOW_TYPES: any[] = [OwnerLedgerEntryType.Transferencia, OwnerLedgerEntryType.EntregaEfectivo];

/** Campos de la unidad con que se arma su nombre. */
const PROPERTY_LABEL_SELECT = { id: true, title: true, street: true, number: true, floor: true, apartment: true } as const;

/** "MM/AAAA" de un mes guardado a medianoche UTC. */
function periodLabel(period: Date | string): string {
  return new Date(period).toLocaleDateString('es-AR', { month: '2-digit', year: 'numeric', timeZone: 'UTC' });
}

/** Filtro de Prisma de un rango de meses (`period`) desde los filtros del reporte. */
function periodRange(filters: { from?: string; to?: string }): Record<string, Date> | undefined {
  if (!filters.from && !filters.to) return undefined;
  return {
    ...(filters.from ? { gte: new Date(filters.from) } : {}),
    ...(filters.to ? { lte: new Date(filters.to) } : {}),
  };
}

/**
 * Último instante del día `to`. Los filtros llegan como fecha sin hora; contra
 * un campo con hora (cobros, altas) el "hasta" tiene que incluir ese día entero.
 */
function endOfDay(to: string): Date {
  return new Date(`${to}T23:59:59.999Z`);
}

/** Totales de un reporte en una moneda. Los reportes con importes dan un renglón por moneda. */
export interface ReportTotal {
  moneda: string;
  values: Record<string, string>;
}

const CURRENCY_ORDER = ['ARS', 'USD'];

/** Totales por moneda de las columnas `keys`: las monedas distintas nunca se mezclan en una suma. */
export function totalsByCurrency(rows: Array<{ moneda: string }>, keys: string[]): ReportTotal[] {
  const sums = new Map<string, Record<string, Decimal>>();
  for (const row of rows) {
    const acc = sums.get(row.moneda) ?? Object.fromEntries(keys.map((k) => [k, new Decimal(0)]));
    for (const key of keys) {
      acc[key] = acc[key].plus((row as unknown as Record<string, string>)[key] ?? 0);
    }
    sums.set(row.moneda, acc);
  }
  return [...sums.entries()]
    .sort(([a], [b]) => {
      const ia = CURRENCY_ORDER.indexOf(a);
      const ib = CURRENCY_ORDER.indexOf(b);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.localeCompare(b);
    })
    .map(([moneda, acc]) => ({
      moneda,
      values: Object.fromEntries(keys.map((k) => [k, acc[k].toFixed(2)])),
    }));
}

export interface ReportResult<T> {
  type: string;
  title: string;
  columns: string[];
  rows: T[];
  /** Resumen de lo que no es dinero (cantidades, tasas). */
  summary?: Record<string, string>;
  /** Totales de los importes, uno por moneda. */
  totals?: ReportTotal[];
  generatedAt: string;
  filters: Record<string, any>;
}

/**
 * Un cobro anulado no cuenta como cobrado en el período en que se registró y se anuló: su renglón de la cuenta
 * corriente y el contrarrenglón que dejó la anulación (`PaymentVoid`) se descartan juntos solo si caen en el MISMO
 * período. Si el cobro es de un período ya emitido y la anulación es de uno posterior, cada reporte muestra lo suyo:
 * el cobro en su período y la reversión en el de la anulación (la cuenta del locador la muestra en la fecha en que se
 * anuló). Los contrarrenglones se leen sin el filtro de período del reporte.
 */
async function withoutVoided<T extends { id: string; sourceType: string; sourceId: string; period: Date }>(
  db: any,
  entries: readonly T[],
): Promise<T[]> {
  if (entries.length === 0) return [];
  const reversalOriginals = entries.filter((e) => e.sourceType === 'PaymentVoid').map((e) => e.sourceId);
  const others: { id: string; sourceType: string; sourceId: string; period: Date }[] = await db.ownerLedgerEntry.findMany({
    where: {
      OR: [
        { sourceType: 'PaymentVoid', sourceId: { in: entries.map((e) => e.id) } },
        ...(reversalOriginals.length > 0 ? [{ id: { in: reversalOriginals } }] : []),
      ],
    },
    select: { id: true, sourceType: true, sourceId: true, period: true },
  });
  const periodOf = new Map<string, string>();
  for (const e of [...entries, ...others]) periodOf.set(e.id, periodKey(new Date(e.period)));
  const reversalOf = new Map<string, string>(); // id del original -> id de su contrarrenglón
  for (const e of [...entries, ...others]) if (e.sourceType === 'PaymentVoid') reversalOf.set(e.sourceId, e.id);
  return entries.filter((e) => {
    if (e.sourceType === 'PaymentVoid') {
      const original = e.sourceId;
      return !(periodOf.has(original) && periodOf.get(original) === periodOf.get(e.id));
    }
    const reversal = reversalOf.get(e.id);
    return !(reversal && periodOf.get(reversal) === periodOf.get(e.id));
  });
}

@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  // ─── Owner Statement ──────────────────────────────────

  async getOwnerStatement(query: unknown): Promise<ReportResult<OwnerStatementRow>> {
    const filters: any = parseOrThrow(OwnerStatementFilterSchema, query, 'Invalid owner statement filters');

    const tenantId = this.tenantContext.getTenantId()!;
    const where: any = { tenantId, ownerId: filters.ownerId };

    if (filters.from || filters.to) {
      where.period = {};
      if (filters.from) where.period.gte = new Date(filters.from);
      if (filters.to) where.period.lte = new Date(filters.to);
    }

    // Cuenta corriente del locador (ADR-0009): un renglón por mes del estado y unidad.
    const range = periodRange(filters);
    const entries: any[] = await this.prisma.client.ownerLedgerEntry.findMany({
      where: {
        personId: filters.ownerId,
        type: { notIn: [OwnerLedgerEntryType.SaldoInicial, ...PAYOUT_ENTRY_TYPES] },
        ...(range ? { period: range } : {}),
      },
      include: { property: { select: PROPERTY_LABEL_SELECT } },
      orderBy: [{ period: 'asc' }, { date: 'asc' }],
    });
    const counted = await withoutVoided(this.prisma.client, entries);
    const zero = () => new Decimal(0);
    const groups = new Map<string, { period: Date; moneda: string; propiedad: string; cobrado: Decimal; comision: Decimal; honorarios: Decimal; deducciones: Decimal }>();
    for (const e of counted) {
      const key = `${periodKey(new Date(e.period))}|${e.propertyId ?? ''}|${e.currency}`;
      const g = groups.get(key) ?? {
        period: new Date(e.period),
        moneda: e.currency,
        propiedad: propertyLabel(e.property) || '—',
        cobrado: zero(),
        comision: zero(),
        honorarios: zero(),
        deducciones: zero(),
      };
      const amount = new Decimal(e.amount.toString());
      if (e.type === OwnerLedgerEntryType.Comision) g.comision = g.comision.minus(amount);
      else if (e.type === OwnerLedgerEntryType.Honorario) g.honorarios = g.honorarios.minus(amount);
      else if (amount.isPositive()) g.cobrado = g.cobrado.plus(amount);
      else g.deducciones = g.deducciones.minus(amount);
      groups.set(key, g);
    }
    const ledgerRows: OwnerStatementRow[] = [...groups.values()]
      .sort((a, b) => a.period.getTime() - b.period.getTime() || a.propiedad.localeCompare(b.propiedad, 'es'))
      .map((g) => ({
        periodo: periodLabel(g.period),
        propiedad: g.propiedad,
        moneda: g.moneda,
        cobrado: g.cobrado.toFixed(2),
        comision: g.comision.toFixed(2),
        honorarios: g.honorarios.toFixed(2),
        deducciones: g.deducciones.toFixed(2),
        depositoNeto: g.cobrado.minus(g.comision).minus(g.honorarios).minus(g.deducciones).toFixed(2),
      }));

    // Rendiciones viejas: histórico de solo lectura.
    const rendiciones = await this.prisma.client.ownerRendicion.findMany({
      where,
      include: {
        lineItems: { orderBy: { sortOrder: 'asc' } },
        contract: { include: { property: true } },
      },
      orderBy: { period: 'asc' },
    });

    const historicalRows: OwnerStatementRow[] = rendiciones.map((r: any) => {
      const rentCollected = new Decimal(r.rentCollected.toString());
      const commissionAmount = new Decimal(r.commissionAmount.toString());
      const adminFeeAmount = new Decimal(r.adminFeeAmount.toString());
      const deductionTotal = new Decimal(r.deductionTotal.toString());
      const netDeposit = new Decimal(r.netDeposit.toString());

      return {
        periodo: new Date(r.period).toLocaleDateString('es-AR', {
          month: '2-digit',
          year: 'numeric',
          timeZone: 'UTC',
        }),
        propiedad: `${propertyLabel(r.contract?.property) || '—'}${HISTORICAL}`,
        moneda: r.currency,
        cobrado: rentCollected.toFixed(2),
        comision: commissionAmount.toFixed(2),
        honorarios: adminFeeAmount.toFixed(2),
        deducciones: deductionTotal.toFixed(2),
        depositoNeto: netDeposit.toFixed(2),
      };
    });
    const rows = [...ledgerRows, ...historicalRows];

    const totals = totalsByCurrency(rows, ['cobrado', 'comision', 'honorarios', 'deducciones', 'depositoNeto']);

    this.logger.log('Report generated', {
      tenantId,
      reportType: 'ownerStatement',
      dateRange: { from: filters.from, to: filters.to },
      rowCount: rows.length,
    });

    return {
      type: 'ownerStatement',
      title: REPORT_REGISTRY.ownerStatement.title,
      columns: REPORT_REGISTRY.ownerStatement.excel.map((column) => column.header),
      rows,
      totals,
      generatedAt: new Date().toISOString(),
      filters,
    };
  }

  // ─── Property Profitability ───────────────────────────

  async getPropertyProfitability(query: unknown): Promise<ReportResult<PropertyProfitabilityRow>> {
    const filters: any = parseOrThrow(PropertyProfitabilityFilterSchema, query, 'Invalid property profitability filters');

    const tenantId = this.tenantContext.getTenantId()!;

    // Build date filter for payments
    const paymentWhere: any = {
      liquidacion: {
        contract: { tenantId },
        status: LiquidacionStatus.Pagada,
      },
    };

    if (filters.from || filters.to) {
      paymentWhere.paidAt = {};
      if (filters.from) paymentWhere.paidAt.gte = new Date(filters.from);
      if (filters.to) paymentWhere.paidAt.lte = endOfDay(filters.to);
    }

    if (filters.propertyId) {
      paymentWhere.liquidacion.contract.propertyId = filters.propertyId;
    }

    // Solo cuentan los comprobantes del ambiente actual: un simulado o de homologación no es facturación real.
    const envFilter = await environmentFilter(this.prisma, tenantId);
    const payments = await this.prisma.client.payment.findMany({
      where: { ...paymentWhere, ...ACTIVE_PAYMENTS },
      include: {
        liquidacion: {
          include: {
            contract: {
              include: {
                property: true,
                commission: true,
              },
            },
          },
        },
        comprobantes: { where: { ...envFilter, origin: 'plataforma' }, include: { creditNotes: true } },
      },
    });

    // Aggregate by property
    const propertyMap = new Map<string, {
      title: string;
      moneda: string;
      cobrado: Decimal;
      facturado: Decimal;
      comisiones: Decimal;
    }>();

    for (const payment of payments) {
      const property = payment.liquidacion?.contract?.property;
      if (!property) continue;

      // Cada importe va a la moneda en que está: lo facturado, la de su comprobante.
      const bucket = (currency: string) => {
        const mapKey = `${property.id}|${currency}`;
        const found = propertyMap.get(mapKey);
        if (found) return found;
        const created = {
          title: propertyLabel(property) || '—',
          moneda: currency,
          cobrado: new Decimal(0),
          facturado: new Decimal(0),
          comisiones: new Decimal(0),
        };
        propertyMap.set(mapKey, created);
        return created;
      };
      const existing = bucket(payment.currency as string);

      existing.cobrado = existing.cobrado.plus(payment.amount.toString());

      // Lo facturado neto, en la moneda de cada comprobante: la nota de crédito resta y la de débito suma.
      for (const [currency, amount] of netInvoicedByCurrency(payment.comprobantes ?? [], payment.currency as string)) {
        const target = bucket(currency);
        target.facturado = target.facturado.plus(amount);
      }

      // Commission amounts from contract commission config
      const commission = payment.liquidacion?.contract?.commission;
      if (commission) {
        const paymentAmt = new Decimal(payment.amount.toString());
        if (commission.percentage) {
          existing.comisiones = existing.comisiones.plus(
            paymentAmt.times(commission.percentage.toString()).dividedBy(100).toDecimalPlaces(2),
          );
        } else if (commission.fixedAmount) {
          // El monto fijo está en la moneda de la comisión: se suma a esa moneda, no a la del cobro.
          const target = bucket((commission.currency as string) ?? (payment.currency as string));
          target.comisiones = target.comisiones.plus(commission.fixedAmount.toString());
        }
      }

    }

    const rows: PropertyProfitabilityRow[] = Array.from(propertyMap.values()).map((p: any) => ({
      propiedad: p.title,
      moneda: p.moneda,
      cobrado: p.cobrado.toFixed(2),
      facturado: p.facturado.toFixed(2),
      comisiones: p.comisiones.toFixed(2),
      ingresoNeto: p.cobrado.minus(p.comisiones).toFixed(2),
    }));

    const totals = totalsByCurrency(rows, ['cobrado', 'facturado', 'comisiones', 'ingresoNeto']);

    this.logger.log('Report generated', {
      tenantId,
      reportType: 'propertyProfitability',
      dateRange: { from: filters.from, to: filters.to },
      rowCount: rows.length,
    });

    return {
      type: 'propertyProfitability',
      title: REPORT_REGISTRY.propertyProfitability.title,
      columns: REPORT_REGISTRY.propertyProfitability.excel.map((column) => column.header),
      rows,
      totals,
      generatedAt: new Date().toISOString(),
      filters,
    };
  }

  // ─── Monthly Cash Flow ────────────────────────────────

  async getCashFlow(query: unknown): Promise<ReportResult<CashFlowRow>> {
    const filters: any = parseOrThrow(CashFlowFilterSchema, query, 'Invalid cash flow filters');

    const tenantId = this.tenantContext.getTenantId()!;

    // Default to current year if no dates specified
    const currentYear = todayInAR().getUTCFullYear();
    const fromDate = filters.from
      ? new Date(filters.from)
      : new Date(Date.UTC(currentYear, 0, 1));
    const toDate = filters.to ? endOfDay(filters.to) : endOfDay(`${currentYear}-12-31`);

    // Inflow: Payments within date range
    // Solo cuentan los comprobantes del ambiente actual: un simulado o de homologación no es facturación real.
    const envFilter = await environmentFilter(this.prisma, tenantId);
    const payments = await this.prisma.client.payment.findMany({
      where: {
        liquidacion: { contract: { tenantId } },
        paidAt: { gte: fromDate, lte: toDate },
        ...ACTIVE_PAYMENTS,
      },
      include: {
        comprobantes: { where: { ...envFilter, origin: 'plataforma' }, include: { creditNotes: true } },
      },
    });

    // Egresos: pagos al locador de la cuenta corriente (transferencias y entregas de efectivo).
    const payouts: any[] = await this.prisma.client.ownerLedgerEntry.findMany({
      where: { type: { in: PAYOUT_OUTFLOW_TYPES }, date: { gte: fromDate, lte: toDate } },
      select: { amount: true, date: true, currency: true },
    });

    // Y las rendiciones viejas depositadas (histórico).
    const rendiciones = await this.prisma.client.ownerRendicion.findMany({
      where: {
        tenantId,
        status: RendicionStatus.Depositada,
        depositedAt: { gte: fromDate, lte: toDate },
      },
    });

    // Un renglón por mes y moneda: los importes de monedas distintas no se suman.
    const flows = new Map<string, { ingresos: Decimal; egresos: Decimal; facturado: Decimal }>();
    const currencies = new Set<string>();
    const flowOf = (moneda: string, key: string) => {
      currencies.add(moneda);
      const mapKey = `${moneda}|${key}`;
      const found = flows.get(mapKey);
      if (found) return found;
      const created = { ingresos: new Decimal(0), egresos: new Decimal(0), facturado: new Decimal(0) };
      flows.set(mapKey, created);
      return created;
    };

    // Meses del rango.
    const months: string[] = [];
    const startMonth = monthStartUTC(fromDate.getUTCFullYear(), fromDate.getUTCMonth() + 1);
    const endMonth = monthStartUTC(toDate.getUTCFullYear(), toDate.getUTCMonth() + 1);
    const current = new Date(startMonth);
    while (current <= endMonth) {
      months.push(periodKey(current));
      current.setUTCMonth(current.getUTCMonth() + 1);
    }
    const inRange = new Set(months);

    // Inflow by month
    for (const payment of payments) {
      const key = periodKey(new Date(payment.paidAt));
      if (!inRange.has(key)) continue;
      const entry = flowOf(payment.currency, key);
      entry.ingresos = entry.ingresos.plus(payment.amount.toString());
      // Lo facturado neto, en la moneda de cada comprobante: la nota de crédito resta y la de débito suma.
      for (const [currency, amount] of netInvoicedByCurrency(payment.comprobantes ?? [], payment.currency as string)) {
        const invoiced = flowOf(currency, key);
        invoiced.facturado = invoiced.facturado.plus(amount);
      }
    }

    // Outflow by month
    for (const payout of payouts) {
      const key = periodKey(new Date(payout.date));
      if (!inRange.has(key)) continue;
      const entry = flowOf(payout.currency, key);
      entry.egresos = entry.egresos.minus(payout.amount.toString());
    }
    for (const rend of rendiciones) {
      const depositedAt = rend.depositedAt ? new Date(rend.depositedAt) : new Date(rend.period);
      const key = periodKey(depositedAt);
      if (!inRange.has(key)) continue;
      const entry = flowOf(rend.currency, key);
      entry.egresos = entry.egresos.plus(rend.netDeposit.toString());
    }

    // Sin movimientos en ninguna moneda: los meses salen en pesos, como siempre.
    if (currencies.size === 0) currencies.add('ARS');
    const orderedCurrencies = [...currencies].sort((a, b) => {
      const ia = CURRENCY_ORDER.indexOf(a);
      const ib = CURRENCY_ORDER.indexOf(b);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.localeCompare(b);
    });

    const rows: CashFlowRow[] = months.flatMap((key) => {
      const [year, month] = key.split('-');
      const label = monthStartUTC(Number(year), Number(month)).toLocaleDateString('es-AR', {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      });
      return orderedCurrencies.map((moneda) => {
        const data = flows.get(`${moneda}|${key}`) ?? {
          ingresos: new Decimal(0),
          egresos: new Decimal(0),
          facturado: new Decimal(0),
        };
        return {
          mes: label,
          mesKey: key,
          moneda,
          ingresos: data.ingresos.toFixed(2),
          egresos: data.egresos.toFixed(2),
          facturado: data.facturado.toFixed(2),
          saldoNeto: data.ingresos.minus(data.egresos).toFixed(2),
        };
      });
    });

    const totals = totalsByCurrency(rows, ['ingresos', 'egresos', 'facturado', 'saldoNeto']);

    this.logger.log('Report generated', {
      tenantId,
      reportType: 'cashFlow',
      dateRange: { from: filters.from ?? fromDate.toISOString(), to: filters.to ?? toDate.toISOString() },
      rowCount: rows.length,
    });

    return {
      type: 'cashFlow',
      title: REPORT_REGISTRY.cashFlow.title,
      columns: REPORT_REGISTRY.cashFlow.excel.map((column) => column.header),
      rows,
      totals,
      generatedAt: new Date().toISOString(),
      filters,
    };
  }

  // ─── Commission Summary ───────────────────────────────

  async getCommissionSummary(query: unknown): Promise<ReportResult<CommissionSummaryRow>> {
    const filters: any = parseOrThrow(CommissionSummaryFilterSchema, query, 'Invalid commission summary filters');

    const tenantId = this.tenantContext.getTenantId()!;
    const where: any = { tenantId };

    if (filters.from || filters.to) {
      where.period = {};
      if (filters.from) where.period.gte = new Date(filters.from);
      if (filters.to) where.period.lte = new Date(filters.to);
    }

    if (filters.contractId) {
      where.contractId = filters.contractId;
    }

    // Cuenta corriente: comisión y gastos administrativos por mes, contrato y locador.
    const entries: any[] = await this.prisma.client.ownerLedgerEntry.findMany({
      where: {
        type: { in: [OwnerLedgerEntryType.Comision, OwnerLedgerEntryType.Honorario] },
        ...(where.period ? { period: where.period } : {}),
        ...(filters.contractId ? { contractId: filters.contractId } : {}),
      },
      include: {
        person: { select: { id: true, firstName: true, lastName: true } },
        property: { select: PROPERTY_LABEL_SELECT },
        contract: { include: { property: true, commission: true } },
      },
      orderBy: [{ period: 'asc' }, { date: 'asc' }],
    });
    const groups = new Map<string, { period: Date; row: Omit<CommissionSummaryRow, 'comision' | 'honorarios' | 'total'>; comision: Decimal; honorarios: Decimal }>();
    for (const e of await withoutVoided(this.prisma.client, entries)) {
      const key = `${periodKey(new Date(e.period))}|${e.contractId ?? ''}|${e.personId}|${e.currency}`;
      const g = groups.get(key) ?? {
        period: new Date(e.period),
        row: {
          propiedad: propertyLabel(e.contract?.property ?? e.property) || '—',
          propietario: personName(e.person) || '—',
          periodo: periodLabel(e.period),
          tipoComision: e.contract?.commission?.type ?? '—',
          moneda: e.currency,
        },
        comision: new Decimal(0),
        honorarios: new Decimal(0),
      };
      const amount = new Decimal(e.amount.toString());
      if (e.type === OwnerLedgerEntryType.Comision) g.comision = g.comision.minus(amount);
      else g.honorarios = g.honorarios.minus(amount);
      groups.set(key, g);
    }
    const ledgerRows: CommissionSummaryRow[] = [...groups.values()].map((g) => ({
      ...g.row,
      comision: g.comision.toFixed(2),
      honorarios: g.honorarios.toFixed(2),
      total: g.comision.plus(g.honorarios).toFixed(2),
    }));

    // Rendiciones viejas: histórico de solo lectura.
    const rendiciones = await this.prisma.client.ownerRendicion.findMany({
      where,
      include: {
        contract: {
          include: {
            property: true,
            commission: true,
          },
        },
        owner: true,
      },
      orderBy: { period: 'asc' },
    });

    const historicalRows: CommissionSummaryRow[] = rendiciones.map((r: any) => {
      const commissionAmount = new Decimal(r.commissionAmount.toString());
      const adminFeeAmount = new Decimal(r.adminFeeAmount.toString());
      const total = commissionAmount.plus(adminFeeAmount);

      return {
        propiedad: `${propertyLabel(r.contract?.property) || '—'}${HISTORICAL}`,
        propietario: personName(r.owner) || '—',
        periodo: new Date(r.period).toLocaleDateString('es-AR', {
          month: '2-digit',
          year: 'numeric',
          timeZone: 'UTC',
        }),
        tipoComision: r.contract?.commission?.type ?? '—',
        moneda: r.currency,
        comision: commissionAmount.toFixed(2),
        honorarios: adminFeeAmount.toFixed(2),
        total: total.toFixed(2),
      };
    });
    const rows = [...ledgerRows, ...historicalRows];

    const totals = totalsByCurrency(rows, ['comision', 'honorarios', 'total']);

    this.logger.log('Report generated', {
      tenantId,
      reportType: 'commissionSummary',
      dateRange: { from: filters.from, to: filters.to },
      rowCount: rows.length,
    });

    return {
      type: 'commissionSummary',
      title: REPORT_REGISTRY.commissionSummary.title,
      columns: REPORT_REGISTRY.commissionSummary.excel.map((column) => column.header),
      rows,
      totals,
      generatedAt: new Date().toISOString(),
      filters,
    };
  }

  // ─── Pipeline Analytics ───────────────────────────────

  async getPipelineAnalytics(query: unknown): Promise<ReportResult<PipelineAnalyticsRow>> {
    const filters: any = parseOrThrow(PipelineAnalyticsFilterSchema, query, 'Invalid pipeline analytics filters');

    const tenantId = this.tenantContext.getTenantId()!;

    // Find pipelines for this tenant, optionally filtered
    const pipelineWhere: any = { tenantId };
    if (filters.pipelineId) pipelineWhere.id = filters.pipelineId;

    const pipelines = await this.prisma.client.pipeline.findMany({
      where: pipelineWhere,
      include: {
        stages: {
          orderBy: { sortOrder: 'asc' },
          include: {
            leads: {
              where: {
                tenantId,
                ...(filters.from || filters.to
                  ? {
                      createdAt: {
                        ...(filters.from ? { gte: new Date(filters.from) } : {}),
                        ...(filters.to ? { lte: endOfDay(filters.to) } : {}),
                      },
                    }
                  : {}),
              },
            },
          },
        },
      },
    });

    let totalLeads = 0;
    let totalConvertidos = 0;
    const rows: PipelineAnalyticsRow[] = [];

    for (const pipeline of pipelines) {
      for (const stage of pipeline.stages) {
        const leads = stage.leads;
        const leadsActuales = leads.length;
        const convertidos = leads.filter(
          (l: any) => l.status === LeadStatus.Convertido,
        ).length;
        const perdidos = leads.filter(
          (l: any) => l.status === LeadStatus.Perdido,
        ).length;

        // Average days to convert for converted leads in this stage
        const convertedLeads = leads.filter(
          (l: any) => l.status === LeadStatus.Convertido && l.convertedAt,
        );
        const avgDays =
          convertedLeads.length > 0
            ? Math.round(
                convertedLeads.reduce((sum: any, l: any) => {
                  const diff =
                    new Date(l.convertedAt!).getTime() -
                    new Date(l.createdAt).getTime();
                  return sum + diff / 86400000;
                }, 0) / convertedLeads.length,
              )
            : 0;

        const tasaConversion =
          leadsActuales > 0
            ? ((convertidos / leadsActuales) * 100).toFixed(1)
            : '0.0';

        totalLeads += leadsActuales;
        totalConvertidos += convertidos;

        rows.push({
          etapa: `${pipeline.name} — ${stage.name}`,
          leadsActuales: String(leadsActuales),
          convertidos: String(convertidos),
          perdidos: String(perdidos),
          tasaConversion: `${tasaConversion}%`,
          promedioConversionDias: String(avgDays),
        });
      }
    }

    const tasaConversionGeneral =
      totalLeads > 0
        ? ((totalConvertidos / totalLeads) * 100).toFixed(1)
        : '0.0';

    const summary: Record<string, string> = {
      totalLeads: String(totalLeads),
      totalConvertidos: String(totalConvertidos),
      tasaConversionGeneral: `${tasaConversionGeneral}%`,
    };

    this.logger.log('Report generated', {
      tenantId,
      reportType: 'pipelineAnalytics',
      rowCount: rows.length,
    });

    return {
      type: 'pipelineAnalytics',
      title: REPORT_REGISTRY.pipelineAnalytics.title,
      columns: REPORT_REGISTRY.pipelineAnalytics.excel.map((column) => column.header),
      rows,
      summary,
      generatedAt: new Date().toISOString(),
      filters,
    };
  }

  // ─── Morosidad ────────────────────────────────────────

  async getMorosidad(query: unknown): Promise<ReportResult<MorosidadRow>> {
    const filters: any = parseOrThrow(MorosidadFilterSchema, query, 'Invalid morosidad filters');

    const tenantId = this.tenantContext.getTenantId()!;
    // Día calendario de Buenos Aires: lo que vence hoy todavía no está en mora.
    const today = todayInAR();

    const where: any = {
      contract: { tenantId },
      status: { in: [...OVERDUE_STATUSES] },
      dueDate: { lt: today },
    };

    if (filters.from || filters.to) {
      where.dueDate = {
        ...where.dueDate,
        ...(filters.from ? { gte: new Date(filters.from) } : {}),
      };
      if (filters.to) {
        where.dueDate.lte = new Date(filters.to);
      }
    }

    if (filters.propertyId) {
      where.contract.propertyId = filters.propertyId;
    }
    if (filters.contractId) {
      where.contractId = filters.contractId;
    }

    const withPayments = await this.prisma.client.liquidacion.findMany({
      where,
      include: {
        payments: { where: ACTIVE_PAYMENTS, select: { amount: true } },
        contract: {
          include: {
            property: true,
            persons: {
              where: { role: PersonRole.Inquilino },
              include: { person: true },
            },
          },
        },
      },
      orderBy: { dueDate: 'asc' },
    });
    // La deuda es el saldo pendiente; una liquidación saldada no es morosa.
    const liquidaciones = withPayments.filter((liq: any) => outstandingBalance(liq).gt(0));

    const rows: MorosidadRow[] = liquidaciones.map((liq: any) => {
      const diasVencidos = Math.floor(
        (today.getTime() - new Date(liq.dueDate).getTime()) / 86400000,
      );
      const monto = new Decimal(outstandingBalance(liq).toString());

      const inquilinoPerson = liq.contract ? getParty<any>(liq.contract, 'Inquilino')?.person : undefined;
      const inquilino = personName(inquilinoPerson) || '—';

      return {
        propiedad:
          liq.contract?.property?.title ??
          liq.contract?.property?.street ??
          '—',
        inquilino,
        periodo: new Date(liq.period).toLocaleDateString('es-AR', {
          month: '2-digit',
          year: 'numeric',
          timeZone: 'UTC',
        }),
        vencimiento: formatDateAR(liq.dueDate),
        diasVencidos: String(diasVencidos),
        monto: monto.toFixed(2),
        moneda: liq.currency,
      };
    });

    const summary: Record<string, string> = { cantidadVencidas: String(rows.length) };
    // El total vencido va en la columna del monto, una vez por moneda.
    const totals = totalsByCurrency(rows, ['monto']);

    this.logger.log('Report generated', {
      tenantId,
      reportType: 'morosidad',
      rowCount: rows.length,
    });

    return {
      type: 'morosidad',
      title: REPORT_REGISTRY.morosidad.title,
      columns: REPORT_REGISTRY.morosidad.excel.map((column) => column.header),
      rows,
      summary,
      totals,
      generatedAt: new Date().toISOString(),
      filters,
    };
  }
}
