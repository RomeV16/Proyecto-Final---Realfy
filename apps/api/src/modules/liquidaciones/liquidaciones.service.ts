import { lockContract, runLocked } from '../contracts/contract-editable-fields';
import {
  Injectable,
  Logger,
  OnModuleInit,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { getParty, lessorsDateFor } from '../contracts/contract-parties';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import {
  GenerateLiquidacionesSchema,
  CreateLiquidacionLineItemSchema,
  UpdateLiquidacionLineItemSchema,
  TransitionLiquidacionSchema,
  CreatePaymentSchema,
  LiquidacionFilterSchema,
  LiquidacionStatus,
  LineItemType,
  ContractStatus,
  validateLiquidacionTransition,
  liquidacionMachine,
  calculateLineItemsTotal,
  calculateRemainingBalance,
  discountExcess,
  isFullyPaid,
  monthStartUTC,
  periodFilter,
  todayInAR,
  todayIsoInAR,
  InvalidLineAmountError,
  buildLiquidation,
  FirstDueMode,
  defaultBeneficiary,
  defaultCommissionable,
  isLessorActiveAt,
  personName,
  formatReceiptNumber,
  addMonthsClamped,
  amountInWords,
  periodKey,
  formatDateAR,
  formatMoneyAR,
  MessageChannel,
  ScheduleStatus,
  LateAdjustmentBilling,
  MidMonthAdjustmentMode,
} from '@realfy/shared';
import type {
  LineItemInput,
  LiquidationBuilderInput,
  OperationalDefaults,
  PaymentInput,
} from '@realfy/shared';
import { PdfService } from './pdf.service';
import { OperationalDefaultsService } from '../tenants/operational-defaults.service';
import { AuditService } from '../../common/audit/audit.service';
import { auditJson } from '../cash/cash.errors';
import { ContractAdjustmentService } from '../index-data/contract-adjustment.service';
import type {
  AdjustmentApplied,
  AdjustmentAppliedEvent,
  AdjustmentSkipped,
} from '../index-data/contract-adjustment.service';
import { pickTermsAt, resolveRule } from '../contracts/contract-terms';
import { rentAtDate, rentChangeInMonth } from './rent-at';
import { scheduledPeriod } from './generation-window';
import {
  ADJUSTMENT_PENDING,
  adjustmentWindow,
  isEditableStatus,
  lastInstantOfMonth,
  pendingAdjustmentWarning,
} from './adjustment-pending';
import type { LiquidacionWarning } from './adjustment-pending';
import { OutboxService } from '../../common/messaging/outbox.service';
import { liquidacionMessageVars } from './liquidacion-message';
import { ServiceBillsService } from '../services/service-bills.service';
import { PenaltiesService, parseDay } from '../penalties/penalties.service';
import type { PenaltyContext } from '../penalties/penalties.service';
import { ChargesService } from '../charges/charges.service';
import { PaymentSettlementService } from '../cash/payment-settlement.service';
import { withReceiptLabel } from '../cash/receipts.service';
import Decimal from 'decimal.js';
import { nextDocumentNumber } from '../../common/document-sequence/document-sequence';
import { assertTransition } from '../../common/errors/assert-transition';
import { parseOrThrow } from '../../common/validation/zod';
import { ACTIVE_PAYMENTS, activePayments, isOverdue, outstandingBalance, paidAmount } from './receivables';

/** Lo que acompaña a cada cobro: cuenta, recibo y compensaciones (ADR-0012). */
const PAYMENT_INCLUDE = {
  account: { select: { id: true, name: true, kind: true, currency: true } },
  receipt: { select: { id: true, series: true, number: true } },
  compensations: { select: { id: true, fromLessorId: true, toLessorId: true, amount: true, voidedAt: true } },
} as const;

/**
 * Día de un cobro como medianoche UTC (así se guardan las fechas sin hora). Se mira el texto que
 * llega: una fecha sola, o una fecha con la hora 00:00 escrita en UTC (lo que manda la pantalla),
 * es ese día; cualquier otra hora es el día de Argentina de ese instante, aunque caiga justo en la
 * medianoche UTC: `2026-01-07T21:00:00-03:00` es el 7 (DEF-278).
 */
export function paymentDayOf(value: string | Date): string {
  if (typeof value === 'string') {
    const day = /^(\d{4}-\d{2}-\d{2})(?:T00:00(?::00(?:\.0+)?)?(?:Z|[+-]00:?00))?$/.exec(value);
    if (day) return `${day[1]}T00:00:00.000Z`;
    return `${todayIsoInAR(new Date(value))}T00:00:00.000Z`;
  }
  const iso = value.toISOString();
  return iso.endsWith('T00:00:00.000Z') ? iso : `${todayIsoInAR(value)}T00:00:00.000Z`;
}

/**
 * Huella del pedido de un cobro, normalizado (DEF-278): todos los campos, incluidos la cuenta, la
 * custodia, quién recibió, la referencia, las notas y la opción de punitorios tal como se pidió.
 * Un reintento idéntico da la misma huella; la misma clave con otra huella no es un reintento.
 */
export function paymentRequestHash(v: any): string {
  const canonical = {
    amount: new Decimal(v.amount).toFixed(2),
    method: v.method,
    paidAt: paymentDayOf(v.paidAt).slice(0, 10),
    reference: v.reference ?? null,
    notes: v.notes ?? null,
    settlePenalties: Boolean(v.settlePenalties),
    receivedBy: v.receivedBy ?? null,
    accountId: v.accountId ?? null,
    inCustody: Boolean(v.inCustody),
    receivedByUserId: v.receivedByUserId ?? null,
    externalRef: v.externalRef ?? null,
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

/** Primer día del mes de una fecha, a medianoche UTC. */
function monthOf(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

/** Marca de origen de un renglón cargado o editado a mano: el recálculo tras un ajuste no lo toca. */
export const MANUAL_SOURCE = 'Manual';

/**
 * Renglón que sale del alquiler del período (lo rehace el recálculo tras un ajuste): el
 * alquiler y el primer mes diferido que arma el generador, y las bonificaciones de las
 * reglas. Los cargados o editados a mano llevan `sourceType` 'Manual' y no entran. Los
 * renglones Alquiler anteriores a esa marca no se distinguen de los generados y se rehacen
 * (con la auditoría del recálculo guardando lo quitado completo).
 */
function isRentDependentLine(line: { type: string; sourceType: string | null }): boolean {
  if (line.sourceType === 'ContractTermsVersion') return true;
  return line.type === LineItemType.Alquiler && (line.sourceType == null || line.sourceType === 'DeferredFirstMonth');
}

/** Serie de numeración de las liquidaciones (una por inmobiliaria); el nombre `RECIBO_...` es histórico, no numera recibos. */
const RECEIPT_SERIES = 'RECIBO_LIQUIDACION';

export interface GenerationResult {
  contractId: string;
  /** Propiedad del contrato, para nombrar en la pantalla un contrato que no se liquidó. */
  property?: string | null;
  /** `not_billed`: el primer mes no se liquida por la convención pactada (AlFirmar o VencimientoMesSiguiente). */
  status: 'created' | 'skipped' | 'out_of_range' | 'not_billed' | 'failed';
  reason?: string;
  liquidacionId?: string;
  /** `ADJUSTMENT_PENDING`: un ajuste que cambia el alquiler del mes sigue sin aplicar y la liquidación no se aprueba. */
  warnings?: string[];
  /** Avisos de una liquidación creada (alquiler en cero, boletas en otra moneda) con su detalle; sus códigos también van en `warnings`. */
  warningDetails?: GenerationWarning[];
}

/** Aviso de la generación; los códigos son estables. */
export type GenerationWarning =
  | { code: 'RENT_IS_ZERO'; message: string }
  | {
      code: 'UNBILLED_BILL_CURRENCY_MISMATCH';
      message: string;
      allocationId: string;
      billId: string;
      amount: string;
      billCurrency: string;
      contractCurrency: string;
    };

export interface GenerationSummary {
  created: number;
  skipped: number;
  /** Contratos que no rigen en el mes (antes del inicio o después del fin). */
  outOfRange: number;
  /** Primeros meses que no se liquidan por la convención del contrato (se cobran al firmar o con el mes siguiente). */
  notBilled: number;
  failed: number;
  total: number;
  /** Liquidaciones del mes (nuevas o ya generadas, todavía editables) con un ajuste pendiente que las bloquea. */
  adjustmentPending: number;
  /** Liquidaciones creadas con algún aviso (ver `warnings` de cada resultado). */
  withWarnings: number;
  results: GenerationResult[];
  /** Contratos que no se pudieron liquidar, con el motivo (los mismos `failed` de `results`). */
  failures: { contractId: string; property: string | null; reason: string }[];
  /**
   * Ajustes que vencen hasta el fin del mes, aplicados antes de liquidarlo
   * (`applied`), y los que quedaron pendientes, con el motivo y los meses de
   * índice que faltan (`pending`).
   */
  adjustments: { applied: AdjustmentApplied[]; pending: AdjustmentSkipped[] };
}

/** Lo que la generación lee de cada contrato (también cuando lo relee por un cambio a la vez). */
const GENERATION_INCLUDE = {
  property: true,
  lessors: { include: { person: true } },
  termsVersions: { orderBy: { validFrom: 'asc' } },
  adjustments: { where: { appliedAt: { not: null } }, orderBy: { adjustmentDate: 'asc' } },
} as const;

@Injectable()
export class LiquidacionesService implements OnModuleInit {
  private readonly logger = new Logger(LiquidacionesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly pdfService: PdfService,
    private readonly outbox: OutboxService,
    private readonly operationalDefaults: OperationalDefaultsService,
    private readonly audit: AuditService,
    private readonly adjustments: ContractAdjustmentService,
    private readonly serviceBills: ServiceBillsService,
    private readonly penalties: PenaltiesService,
    private readonly charges: ChargesService,
    private readonly paymentCash: PaymentSettlementService,
  ) {}

  onModuleInit(): void {
    this.adjustments.onApplied(async (event) => {
      await this.refreshDraftsAfterAdjustment(event);
      await this.chargeLateAdjustment(event);
    });
  }

  // ─── Auto-Generation ────────────────────────────────

  /** POST /liquidaciones/generate: el mes lo elige quien lo pide. */
  async generate(data: unknown) {
    const validated: { month: number; year: number } = parseOrThrow(GenerateLiquidacionesSchema, data, 'Invalid generation parameters');
    return this.generateForPeriod(validated.year, validated.month);
  }

  /**
   * Genera las liquidaciones de un mes para la inmobiliaria del contexto.
   * Idempotente por contrato y período. Cada contrato se liquida con las
   * reglas y el alquiler vigentes en ese mes (no con los de hoy), respetando
   * su inicio, su fin efectivo y su día de vencimiento; ver `buildLiquidation`.
   */
  async generateForPeriod(year: number, month: number): Promise<GenerationSummary> {
    const tenantId = this.tenantContext.getTenantId()!;

    // Período: primer día del mes, a medianoche UTC.
    const period = monthStartUTC(year, month);
    const monthEnd = new Date(Date.UTC(year, month, 0));

    const defaults = await this.operationalDefaults.get(tenantId);

    // El alquiler del mes incluye los ajustes que vencen dentro de él (DEF-130): la
    // inmobiliaria liquida alrededor del 20 del mes anterior con el ajuste que rige
    // desde el 1, cuyo índice (con el rezago del contrato) ya está publicado. Se
    // aplican antes de leer los contratos, cada uno en su transacción; los que no
    // tienen índice siguen pendientes y se informan (ADR-0011).
    const adjustmentRun = await this.adjustments.applyDueAdjustments(
      tenantId,
      lastInstantOfMonth(period),
      'generation',
    );

    // Contratos que pueden regir en el mes. El generador decide cada caso (un
    // contrato que ya no está Activo solo liquida hasta su fin real).
    const contracts = await this.prisma.client.contract.findMany({
      where: {
        status: { not: ContractStatus.Borrador },
        startDate: { lte: monthEnd },
        OR: [
          { isActive: true, status: ContractStatus.Activo },
          { isActive: true, actualEndDate: { gte: period } },
          // Con la entrega registrada el contrato queda Vencido e inactivo, pero su último mes se liquida hasta la entrega.
          { status: ContractStatus.Vencido, actualEndDate: { gte: period } },
        ],
      },
      include: GENERATION_INCLUDE,
    });

    const results: GenerationResult[] = [];

    for (const contract of contracts) {
      try {
        results.push(await this.generateForContract(tenantId, contract, period, defaults));
      } catch (error) {
        results.push({
          contractId: contract.id,
          property: contract.property?.title ?? null,
          status: 'failed',
          reason: (error as Error).message,
        });
        this.logger.error('Liquidación generation failed for contract', {
          tenantId,
          contractId: contract.id,
          error: (error as Error).message,
        });
      }
    }

    const adjustmentPending = await this.attachWarnings(results);
    const withWarnings = results.filter((r) => r.warningDetails?.length).length;
    const created = results.filter((r) => r.status === 'created').length;
    const skipped = results.filter((r) => r.status === 'skipped').length;
    const outOfRange = results.filter((r) => r.status === 'out_of_range').length;
    const notBilled = results.filter((r) => r.status === 'not_billed').length;
    const failed = results.filter((r) => r.status === 'failed').length;

    this.logger.log('Liquidaciones generated', {
      tenantId,
      month,
      year,
      contractsFound: contracts.length,
      created,
      skipped,
      outOfRange,
      notBilled,
      failed,
      adjustmentsApplied: adjustmentRun.applied.length,
      adjustmentsPending: adjustmentRun.skipped.length,
      blockedByAdjustment: adjustmentPending,
    });

    return {
      created,
      skipped,
      outOfRange,
      notBilled,
      failed,
      total: contracts.length,
      adjustmentPending,
      withWarnings,
      results,
      failures: results
        .filter((r) => r.status === 'failed')
        .map((r) => ({ contractId: r.contractId, property: r.property ?? null, reason: r.reason ?? '' })),
      adjustments: { applied: adjustmentRun.applied, pending: adjustmentRun.skipped },
    };
  }

  private async generateForContract(
    tenantId: string,
    contract: any,
    period: Date,
    defaults: OperationalDefaults,
    reread = true,
  ): Promise<GenerationResult> {
    const existing = await this.prisma.client.liquidacion.findFirst({
      where: { contractId: contract.id, period },
    });
    if (existing) {
      return { contractId: contract.id, status: 'skipped', reason: 'EXISTS', liquidacionId: existing.id };
    }

    const rentPart = await this.rentInput(contract, period, defaults);

    // Correcciones de ajustes provisorios todavía sin facturar: se piden hasta el mes anterior
    // al período, porque el propio período ya sale con el alquiler corregido.
    const pendingTrueUps = await this.adjustments.getPendingTrueUps(
      contract.id,
      periodKey(addMonthsClamped(period, -1)),
    );
    const trueUps = pendingTrueUps.flatMap((t) => {
      const total = new Decimal(t.total);
      if (total.isZero()) return [];
      const label = `Corrección de ajuste provisorio (${t.effectiveFrom} a ${periodKey(addMonthsClamped(period, -1))})`;
      return [
        {
          // Un crédito (el estimado se pasó) es un descuento a favor del inquilino.
          type: total.isNegative() ? LineItemType.Descuento : LineItemType.AjusteRetroactivo,
          description: total.isNegative() ? `${label}, a favor del inquilino` : label,
          amount: total.abs().toFixed(2),
          sourceType: 'ContractAdjustment',
          sourceId: t.adjustmentId,
        },
      ];
    });

    // Boletas de servicios e impuestos que se cobran al inquilino: las partes sin facturar cuyo
    // mes ya llegó. Una boleta cargada después de generada la liquidación del mes entra en la
    // próxima que se genere.
    const serviceAllocations = await this.serviceBills.pendingLines(
      contract.id,
      period,
      contract.rentCurrency,
    );

    // Punitorios devengados en liquidaciones anteriores del contrato que todavía no se cobraron
    // ni se condonaron (FB-07): entran como renglones Multa de este período.
    const penaltyBilling = await this.penalties.pendingLines(tenantId, contract.id, period, todayInAR());

    // Cargos del centro de carga al inquilino (reparaciones, devoluciones, honorarios) listos para este mes.
    const pendingCharges = await this.charges.pendingLines(contract.id, period, contract.rentCurrency);

    const built = buildLiquidation({
      ...rentPart,
      trueUps,
      pendingCharges,
      serviceAllocations,
      penalties: penaltyBilling.lines,
    });

    if (built.skipped) {
      const notBilled = built.skipped === 'ChargedAtSigning' || built.skipped === 'DeferredToNextPeriod';
      return {
        contractId: contract.id,
        status: notBilled ? 'not_billed' : 'out_of_range',
        reason: built.skipped,
      };
    }

    const warningDetails = await this.generationWarnings(contract, period, String(rentPart.rent.monthlyAmount));

    try {
      const created = await runLocked(this.prisma, async (tx: any) => {
        // El contrato se bloquea primero y se relee: una entrega o una rescisión que ganó el bloqueo se respeta.
        const locked = await lockContract(tx, tenantId, contract.id);
        if (
          !locked ||
          [ContractStatus.Rescindido, ContractStatus.Renovado, ContractStatus.Archivado].includes(locked.status) ||
          (locked.actualEndDate && locked.actualEndDate.getTime() < period.getTime())
        ) {
          return null;
        }
        // Si el fin real o el estado cambiaron entre la lectura y el bloqueo (una entrega o una prórroga que ganó),
        // lo armado arriba (prorrateo, alquiler) ya no vale: se vuelve a leer el contrato y se arma de nuevo.
        const endOf = (c: { actualEndDate?: Date | null }) => c.actualEndDate?.getTime() ?? null;
        if (reread && (locked.status !== contract.status || endOf(locked) !== endOf(contract))) return 'stale' as const;
        const row = await tx.liquidacion.create({
        data: {
          tenantId,
          contractId: contract.id,
          period,
          dueDate: built.dueDate,
          status: LiquidacionStatus.Borrador,
          kind: built.kind,
          isProvisional: built.isProvisional,
          subtotal: built.subtotal,
          total: built.total,
          currency: contract.rentCurrency,
          lineItems: {
            create: built.lines.map((l) => ({
              tenantId,
              type: l.type,
              description: l.description,
              amount: l.amount,
              currency: contract.rentCurrency,
              sortOrder: l.sortOrder,
              commissionable: l.commissionable,
              beneficiary: l.beneficiary,
              sourceType: l.sourceType,
              sourceId: l.sourceId,
            })),
          },
        },
        });
        // Las correcciones se marcan facturadas en la misma transacción que crea la
        // liquidación: una corrección entra en una sola liquidación.
        await this.adjustments.markTrueUpBilled(
          pendingTrueUps.map((t) => t.adjustmentId),
          tx,
        );
        // Lo mismo con las partes de boletas: cada una se factura una sola vez.
        await this.serviceBills.markBilled(
          tx,
          // Una parte con diferencia por descuento tiene dos renglones con el mismo id.
          [...new Set(serviceAllocations.flatMap((l) => (l.sourceId ? [l.sourceId] : [])))],
          row.id,
        );
        // Y cada punitorio, una sola vez: la fila queda cobrada en esta liquidación.
        await this.penalties.markSettled(tx, penaltyBilling.rowIds, row.id);
        // Y los cargos del centro de carga: cada uno entra en una sola liquidación.
        await this.charges.markImputed(
          tx,
          pendingCharges.flatMap((l) => (l.sourceId ? [l.sourceId] : [])),
          row.id,
        );
        return row;
      });
      if (created === 'stale') {
        const fresh = await this.prisma.client.contract.findFirst({ where: { id: contract.id }, include: GENERATION_INCLUDE });
        if (!fresh) return { contractId: contract.id, status: 'out_of_range', reason: 'AfterEnd' };
        return this.generateForContract(tenantId, fresh, period, defaults, false);
      }
      if (!created) return { contractId: contract.id, status: 'out_of_range', reason: 'AfterEnd' };
      return { contractId: contract.id, status: 'created', liquidacionId: created?.id, warningDetails };
    } catch (error) {
      // Dos generaciones simultáneas: la otra ganó el unique (contrato, período).
      if ((error as { code?: string }).code === 'P2002') {
        return { contractId: contract.id, status: 'skipped', reason: 'EXISTS' };
      }
      throw error;
    }
  }

  /**
   * Lo que el armado de la liquidación toma del contrato para el alquiler del período:
   * reglas y convenciones vigentes en el mes, alquiler (con los ajustes aplicados y un
   * cambio a mitad de mes), primer mes diferido, descuentos y locadores. Lo comparten la
   * generación y el recálculo de borradores tras un ajuste (DEF-133).
   */
  private async rentInput(
    contract: any,
    period: Date,
    defaults: OperationalDefaults,
  ): Promise<LiquidationBuilderInput> {
    // Las reglas de ese mes: las del primer día del contrato si el mes es el de inicio.
    const startDate: Date = contract.startDate;
    const rulesDate = startDate.getTime() > period.getTime() ? startDate : period;
    const terms = pickTermsAt<any>(contract.termsVersions ?? [], rulesDate);
    const dueDay = resolveRule(defaults, terms, 'dueDay') as number;

    // Convenciones pactadas (versión vigente en el mes) o, si no hay, las de la inmobiliaria.
    const conventions = {
      prorationMode: resolveRule(defaults, terms, 'prorationMode') as any,
      midMonthAdjustmentMode: resolveRule(defaults, terms, 'midMonthAdjustmentMode') as any,
      firstDueMode: resolveRule(defaults, terms, 'firstDueMode') as any,
      fixedDiscountProration: resolveRule(defaults, terms, 'fixedDiscountProration') as any,
    };

    const rentSource = {
      contractRent: contract.rentAmount,
      adjustments: contract.adjustments ?? [],
      termsVersions: contract.termsVersions ?? [],
    };
    const rent = rentAtDate({ ...rentSource, date: period });
    const monthEnd = new Date(Date.UTC(period.getUTCFullYear(), period.getUTCMonth() + 1, 0));
    const midMonthChange = rentChangeInMonth({ ...rentSource, periodStart: period, monthEnd });

    // Con VencimientoMesSiguiente, el mes siguiente al de inicio suma el primer mes: hace falta
    // su alquiler y saber si ese mes ya tiene liquidación (para no cobrarlo dos veces).
    let firstMonth: { monthlyAmount: string; alreadyBilled: boolean } | null = null;
    const startMonthStart = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), 1));
    const isMonthAfterStart =
      period.getUTCFullYear() * 12 + period.getUTCMonth() ===
      startDate.getUTCFullYear() * 12 + startDate.getUTCMonth() + 1;
    if (conventions.firstDueMode === FirstDueMode.VencimientoMesSiguiente && isMonthAfterStart) {
      const startRent = rentAtDate({ ...rentSource, date: startMonthStart });
      const billed = await this.prisma.client.liquidacion.findFirst({
        where: { contractId: contract.id, period: startMonthStart },
      });
      firstMonth = { monthlyAmount: startRent.amount, alreadyBilled: !!billed };
    }

    const lessors = (contract.lessors ?? [])
      .filter((l: any) => isLessorActiveAt(l, lessorsDateFor(period, startDate)))
      .map((l: any) => ({ name: personName(l.person) }));

    return {
      period,
      currency: contract.rentCurrency,
      contract: {
        startDate,
        endDate: contract.endDate,
        actualEndDate: contract.actualEndDate,
        status: contract.status,
      },
      rent: {
        monthlyAmount: rent.amount,
        isProvisional: rent.isProvisional,
        midMonthChange,
      },
      conventions,
      firstMonth,
      terms: {
        dueDay,
        discountPct: terms?.discountPct != null ? terms.discountPct.toString() : null,
        discountAmount: terms?.discountAmount != null ? terms.discountAmount.toString() : null,
      },
      lessors,
    };
  }

  /**
   * Avisos de una liquidación que se crea: alquiler en cero y partes de boletas que no se pueden cobrar acá
   * porque están en otra moneda que el contrato (no se convierten: es una regla de dinero sin definir).
   */
  private async generationWarnings(contract: any, period: Date, rentAmount: string): Promise<GenerationWarning[]> {
    const warnings: GenerationWarning[] = [];
    if (new Decimal(rentAmount).isZero()) {
      warnings.push({ code: 'RENT_IS_ZERO', message: 'el alquiler del mes es 0: la liquidación no cobra alquiler' });
    }
    const otherCurrency = await this.serviceBills.unbilledOtherCurrency(contract.id, period);
    for (const u of otherCurrency) {
      warnings.push({
        code: 'UNBILLED_BILL_CURRENCY_MISMATCH',
        message: `boleta en ${u.billCurrency} sobre contrato en ${u.contractCurrency}: no se trasladó`,
        allocationId: u.allocationId,
        billId: u.billId,
        amount: u.amount,
        billCurrency: u.billCurrency,
        contractCurrency: u.contractCurrency,
      });
    }
    return warnings;
  }

  /**
   * Proceso diario de una inmobiliaria: si hoy está a `leadDays` días o menos
   * del mes siguiente, genera sus liquidaciones. Lo llama el cron dentro del
   * contexto de cada inmobiliaria. Deja una fila de auditoría si generó alguna.
   */
  async generateScheduled(
    today: Date,
    source: 'cron' | 'run-now' = 'cron',
  ): Promise<GenerationSummary | null> {
    const tenantId = this.tenantContext.getTenantId()!;
    const defaults = await this.operationalDefaults.get(tenantId);
    const target = scheduledPeriod(today, defaults.leadDays);
    if (!target) return null;

    const summary = await this.generateForPeriod(target.year, target.month);

    if (summary.created > 0 || summary.failed > 0 || summary.adjustments.applied.length > 0) {
      await this.audit.record(this.prisma.client as any, {
        action: 'CREATE',
        entity: 'Liquidacion',
        entityId: null,
        userId: null,
        after: {
          period: `${target.year}-${String(target.month).padStart(2, '0')}`,
          created: summary.created,
          skipped: summary.skipped,
          outOfRange: summary.outOfRange,
          notBilled: summary.notBilled,
          failed: summary.failed,
          adjustmentsApplied: summary.adjustments.applied.length,
          adjustmentsPending: summary.adjustments.pending.length,
          withWarnings: summary.withWarnings,
        },
        metadata: { source, job: 'liquidaciones-generate' },
      });
    }
    return summary;
  }

  // ─── List ───────────────────────────────────────────

  async findAll(query: unknown) {
    const filters: any = parseOrThrow(LiquidacionFilterSchema, query, 'Invalid filter parameters');

    const where: any = {};
    if (filters.status) where.status = { in: filters.status };
    if (filters.contractId) where.contractId = filters.contractId;
    if (filters.month || filters.year) {
      // Filter by period month/year
      if (filters.month && filters.year) {
        where.period = monthStartUTC(filters.year, filters.month);
      } else if (filters.year) {
        where.period = periodFilter(filters.year);
      } else if (filters.month) {
        // Mes sin año (DEF-268): el más cercano a hoy. Se liquida con anticipación, así que el mes
        // siguiente es de este año; uno más adelante es del año pasado (en enero, "diciembre" es
        // el diciembre que pasó, no el que viene).
        const today = todayInAR();
        const currentMonth = today.getUTCMonth() + 1;
        const year = filters.month > currentMonth + 1 ? today.getUTCFullYear() - 1 : today.getUTCFullYear();
        where.period = monthStartUTC(year, filters.month);
      }
    }

    const skip = (filters.page - 1) * filters.limit;

    const [items, total] = await Promise.all([
      this.prisma.client.liquidacion.findMany({
        where,
        include: {
          contract: {
            include: {
              property: true,
              persons: {
                where: { role: 'Inquilino' },
                select: { role: true, person: { select: { id: true, firstName: true, lastName: true, deletedAt: true } } },
              },
            },
          },
          lineItems: { orderBy: { sortOrder: 'asc' } },
          payments: { where: ACTIVE_PAYMENTS, select: { amount: true } },
          _count: { select: { payments: { where: ACTIVE_PAYMENTS } } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: filters.limit,
      }),
      this.prisma.client.liquidacion.count({ where }),
    ]);

    const warnings = await this.warningsFor(items);
    const today = todayInAR();
    return {
      items: items.map(({ payments, ...item }: any, i: number) => ({
        ...item,
        // Inquilino del contrato, para que el listado no tenga que ir a buscarlo.
        tenantName: personName(getParty<any>(item.contract ?? {}, 'Inquilino')?.person) || null,
        // Lo cobrado y el saldo los calcula el servidor (texto con 2 decimales): la pantalla no resta.
        paidAmount: paidAmount(payments).toFixed(2),
        balance: outstandingBalance({ total: String(item.total ?? '0'), payments }).toFixed(2),
        isOverdue: isOverdue(item, today),
        warnings: warnings[i],
      })),
      total,
      page: filters.page,
      limit: filters.limit,
      totalPages: Math.ceil(total / filters.limit),
      // Totales de cada mes y moneda sobre todo el filtro, no sobre la página.
      summary: await this.periodTotals(where, today),
    };
  }

  /**
   * Totales del libro por mes y moneda, sobre todas las liquidaciones del filtro: lo emitido
   * (sin las anuladas), lo cobrado con cobros vigentes (también los parciales), lo vencido y lo
   * pendiente (el saldo de las demás). Emitido = cobrado + pendiente + vencido.
   */
  private async periodTotals(where: Record<string, unknown>, today: Date) {
    const rows: any[] = await this.prisma.client.liquidacion.findMany({
      where: { AND: [where, { status: { not: LiquidacionStatus.Anulada } }] },
      select: {
        period: true,
        currency: true,
        total: true,
        status: true,
        dueDate: true,
        payments: { where: ACTIVE_PAYMENTS, select: { amount: true } },
      },
    });
    const byKey = new Map<string, { period: string; currency: string; count: number; issued: Decimal; collected: Decimal; pending: Decimal; overdue: Decimal }>();
    for (const row of rows) {
      const period = periodKey(row.period);
      const key = `${period}|${row.currency}`;
      const acc = byKey.get(key) ?? {
        period,
        currency: row.currency,
        count: 0,
        issued: new Decimal(0),
        collected: new Decimal(0),
        pending: new Decimal(0),
        overdue: new Decimal(0),
      };
      const balance = outstandingBalance({ total: row.total.toString(), payments: row.payments });
      acc.count += 1;
      acc.issued = acc.issued.plus(row.total.toString());
      acc.collected = acc.collected.plus(paidAmount(row.payments));
      if (row.status === LiquidacionStatus.Pagada) {
        // Pagada: sin saldo, aunque los cobros no lleguen al total por un redondeo viejo.
      } else if (isOverdue(row, today)) acc.overdue = acc.overdue.plus(balance);
      else acc.pending = acc.pending.plus(balance);
      byKey.set(key, acc);
    }
    return [...byKey.values()]
      .sort((a, b) => b.period.localeCompare(a.period) || a.currency.localeCompare(b.currency))
      .map((t) => ({
        period: t.period,
        currency: t.currency,
        count: t.count,
        issued: t.issued.toFixed(2),
        collected: t.collected.toFixed(2),
        pending: t.pending.toFixed(2),
        overdue: t.overdue.toFixed(2),
      }));
  }

  // ─── Detail ─────────────────────────────────────────

  async findOne(id: string) {
    const liquidacion = await this.prisma.client.liquidacion.findFirst({
      where: { id },
      include: {
        lineItems: { orderBy: { sortOrder: 'asc' } },
        payments: { orderBy: { paidAt: 'asc' }, include: PAYMENT_INCLUDE },
        contract: {
          include: {
            property: true,
            persons: { include: { person: true } },
            lessors: { include: { person: true } },
          },
        },
      },
    });

    if (!liquidacion) {
      throw new NotFoundException({
        error: 'LIQUIDACION_NOT_FOUND',
        message: 'La liquidación ya no existe.',
      });
    }

    const [warnings] = await this.warningsFor([liquidacion]);
    const payments = liquidacion.payments ?? [];
    return {
      ...liquidacion,
      warnings,
      // Lo cobrado con cobros vigentes y el saldo, como texto con 2 decimales: la pantalla no resta.
      paidAmount: paidAmount(payments).toFixed(2),
      balance: outstandingBalance({ total: String(liquidacion.total ?? '0'), payments }).toFixed(2),
      isOverdue: isOverdue(liquidacion, todayInAR()),
      payments: payments.map(withReceiptLabel),
      receiptNumber: liquidacion.receiptSeq != null ? formatReceiptNumber(liquidacion.receiptSeq) : null,
      // Descuentos mayores que el subtotal: la pantalla avisa que el excedente se pierde.
      discountExcess: discountExcess(
        (liquidacion.lineItems ?? []).map((li: any) => ({ type: li.type, amount: li.amount.toString() })),
      ),
    };
  }

  // ─── Line Item CRUD ─────────────────────────────────

  async addLineItem(liquidacionId: string, data: unknown) {
    const validated: any = parseOrThrow(CreateLiquidacionLineItemSchema, data, 'Invalid line item data');

    const tenantId = this.tenantContext.getTenantId()!;

    // El renglón y los totales van juntos, con la fila bloqueada: una transición simultánea
    // espera, y un fallo no deja totales viejos (DEF-266).
    const lineItem = await this.prisma.client.$transaction(async (tx: any) => {
      await this.lockLiquidacion(tx, tenantId, liquidacionId);
      const liquidacion = await this.ensureEditable(liquidacionId, tx);

      // Get max sort order
      const maxSort = await tx.liquidacionLineItem.findFirst({
        where: { liquidacionId },
        orderBy: { sortOrder: 'desc' },
        select: { sortOrder: true },
      });

      const created = await tx.liquidacionLineItem.create({
        data: {
          tenantId,
          liquidacionId,
          type: validated.type,
          description: validated.description,
          amount: validated.amount,
          currency: validated.currency ?? liquidacion.currency,
          commissionable: validated.commissionable ?? defaultCommissionable(validated.type),
          beneficiary: validated.beneficiary ?? defaultBeneficiary(validated.type),
          sortOrder: (maxSort?.sortOrder ?? 0) + 1,
          sourceType: MANUAL_SOURCE,
        },
      });

      await this.recalculateTotals(liquidacionId, tx);
      return created;
    });

    this.logger.log('Line item added', {
      liquidacionId,
      lineItemId: lineItem.id,
      type: validated.type,
      amount: validated.amount,
    });

    return this.findOne(liquidacionId);
  }

  /** `liquidacionId` es el de la URL: un renglón de otra liquidación responde 404 (DEF-267). */
  async updateLineItem(lineItemId: string, data: unknown, liquidacionId?: string) {
    const validated: any = parseOrThrow(UpdateLiquidacionLineItemSchema, data, 'Invalid line item data');
    const tenantId = this.tenantContext.getTenantId()!;

    const lineItem = await this.prisma.client.$transaction(async (tx: any) => {
      const found = await tx.liquidacionLineItem.findFirst({
        where: { id: lineItemId, ...(liquidacionId ? { liquidacionId } : {}) },
      });
      if (found) await this.lockLiquidacion(tx, tenantId, found.liquidacionId);
      // Se vuelve a leer con la fila bloqueada: otro pedido pudo haberlo quitado mientras tanto.
      const current = found ? await tx.liquidacionLineItem.findFirst({ where: { id: lineItemId } }) : null;

      if (!current) {
        throw new NotFoundException({
          error: 'LINE_ITEM_NOT_FOUND',
          message: 'Ese renglón ya no existe.',
        });
      }

      await this.ensureEditable(current.liquidacionId, tx);

      // Si cambia el tipo y no se indica el destino ni la comisión, rigen los del tipo nuevo.
      const patch = { ...validated };
      if (validated.type && validated.type !== current.type) {
        patch.commissionable ??= defaultCommissionable(validated.type);
        patch.beneficiary ??= defaultBeneficiary(validated.type);
      }
      // Un renglón de alquiler generado que se edita a mano pasa a ser del usuario: un ajuste posterior no lo pisa.
      if (
        isRentDependentLine(current) &&
        (validated.amount !== undefined || validated.description !== undefined || validated.type !== undefined)
      ) {
        patch.sourceType = MANUAL_SOURCE;
        patch.sourceId = null;
      }

      await tx.liquidacionLineItem.update({
        where: { id: lineItemId },
        data: patch,
      });

      await this.recalculateTotals(current.liquidacionId, tx);
      return current;
    });

    this.logger.log('Line item updated', {
      lineItemId,
      liquidacionId: lineItem.liquidacionId,
      fieldsUpdated: Object.keys(validated),
    });

    return this.findOne(lineItem.liquidacionId);
  }

  /** `ofLiquidacionId` es el de la URL: un renglón de otra liquidación responde 404 (DEF-267). */
  async removeLineItem(lineItemId: string, ofLiquidacionId?: string) {
    const tenantId = this.tenantContext.getTenantId()!;
    // Todo se lee dentro de la transacción: lo que queda en la auditoría es lo que se borró.
    const liquidacionId = await this.prisma.client.$transaction(async (tx: any) => {
      const found = await tx.liquidacionLineItem.findFirst({
        where: { id: lineItemId, ...(ofLiquidacionId ? { liquidacionId: ofLiquidacionId } : {}) },
      });
      if (found) await this.lockLiquidacion(tx, tenantId, found.liquidacionId);
      // Se vuelve a leer con la fila bloqueada: dos quitas simultáneas dan 404 y no un 500.
      const lineItem = found ? await tx.liquidacionLineItem.findFirst({ where: { id: lineItemId } }) : null;
      if (!lineItem) {
        throw new NotFoundException({
          error: 'LINE_ITEM_NOT_FOUND',
          message: 'Ese renglón ya no existe.',
        });
      }
      await this.ensureEditable(lineItem.liquidacionId, tx);

      await tx.liquidacionLineItem.delete({ where: { id: lineItemId } });
      const surplusLineItems: unknown[] = [];
      if (lineItem.type === LineItemType.Multa && lineItem.sourceType === 'Penalty' && lineItem.sourceId) {
        // Los punitorios de ese renglón vuelven a quedar pendientes para la próxima liquidación.
        await this.penalties.release(tx, lineItem.liquidacionId, lineItem.sourceId);
      }
      if (lineItem.sourceType === 'PendingCharge' && lineItem.sourceId) {
        await this.charges.releaseFromLiquidation(tx, { ids: [lineItem.sourceId] });
      }
      if (lineItem.sourceType === 'ContractAdjustment' && lineItem.sourceId) {
        await this.adjustments.releaseTrueUps([lineItem.sourceId], tx);
      }
      if (lineItem.sourceType === 'ServiceBillAllocation' && lineItem.sourceId) {
        await this.serviceBills.release(tx, { ids: [lineItem.sourceId] });
        // El renglón de la diferencia por descuento anual de esa parte sale junto con el principal.
        const surplusWhere = {
          liquidacionId: lineItem.liquidacionId,
          sourceType: 'ServiceBillAllocationSurplus',
          sourceId: lineItem.sourceId,
        };
        surplusLineItems.push(...(await tx.liquidacionLineItem.findMany({ where: surplusWhere })));
        await tx.liquidacionLineItem.deleteMany({ where: surplusWhere });
      }
      await this.audit.record(tx, {
        action: 'DELETE',
        entity: 'LiquidacionLineItem',
        entityId: lineItemId,
        before: auditJson(lineItem),
        metadata: {
          operation: 'liquidacion.line-item.remove',
          parent: { entity: 'Liquidacion', id: lineItem.liquidacionId },
          released: lineItem.sourceId ? { sourceType: lineItem.sourceType, sourceId: lineItem.sourceId } : null,
          cascadedLineItems: auditJson(surplusLineItems),
        },
      });
      // Los totales se recalculan antes del commit: la baja y los totales nuevos van juntos.
      await this.recalculateTotals(lineItem.liquidacionId, tx);
      return lineItem.liquidacionId as string;
    });

    this.logger.log('Line item removed', {
      lineItemId,
      liquidacionId,
    });

    return this.findOne(liquidacionId);
  }

  // ─── State Transitions ──────────────────────────────

  async transition(id: string, data: unknown) {
    const validated: any = parseOrThrow(TransitionLiquidacionSchema, data, 'Invalid transition data');
    const tenantId = this.tenantContext.getTenantId()!;
    const toStatus = validated.status as LiquidacionStatus;

    // La fila se bloquea y el estado se valida sobre la lectura bloqueada (DEF-276): una
    // transición manual que corre a la vez que el cobro que salda no pisa Pagada.
    const { fromStatus, updateData } = await this.prisma.client.$transaction((tx: any) =>
      this.transitionInTx(tx, tenantId, id, toStatus),
    );

    this.logger.log('Liquidación transitioned', {
      liquidacionId: id,
      fromStatus,
      toStatus,
      receiptSeq: updateData.receiptSeq,
      userId: this.tenantContext.getUserId(),
    });

    const updated = await this.findOne(id);

    // On transition to Enviada: generate PDF and send email
    if (toStatus === LiquidacionStatus.Enviada) {
      await this.sendPdfEmail(updated);
    }

    return updated;
  }

  /**
   * Una transición dentro de la transacción del que llama: bloquea la fila, valida sobre la
   * lectura bloqueada y escribe. La usan la transición manual y la aprobación en lote, que hace
   * Borrador -> Revisión -> Aprobada en una sola transacción (DEF-278).
   */
  private async transitionInTx(tx: any, tenantId: string, id: string, toStatus: LiquidacionStatus) {
    const updateData: any = { status: toStatus };
    await this.lockLiquidacion(tx, tenantId, id);
    const liquidacion = await tx.liquidacion.findFirst({ where: { id }, include: { lineItems: true } });
    if (!liquidacion) {
      throw new NotFoundException({
        error: 'LIQUIDACION_NOT_FOUND',
        message: 'La liquidación ya no existe.',
      });
    }
    const fromStatus = liquidacion.status as LiquidacionStatus;
    assertTransition(liquidacionMachine, fromStatus, toStatus);

    // Pagada no es una decisión de nadie (DEF-250): la fija el registro de los cobros cuando
    // cubren el total. Marcarla a mano dejaría la liquidación saldada sin recibo, caja ni
    // cuenta del locador, y como es terminal ya no se podría cobrar. La única excepción es
    // «Cerrar sin cobro» de una liquidación sin nada que cobrar (`closeWithoutPayment`).
    if (toStatus === LiquidacionStatus.Pagada) {
      throw new ConflictException({
        error: 'LIQUIDACION_PAID_ONLY_BY_PAYMENTS',
        message: 'Una liquidación pasa a pagada sola, cuando sus cobros cubren el total: registrá el cobro.',
      });
    }

    // Con un ajuste del mes sin aplicar el alquiler no es el que rige: no se aprueba (DEF-132).
    if (toStatus === LiquidacionStatus.Aprobada) {
      const [pending] = (await this.warningsFor([liquidacion]))[0];
      if (pending) {
        throw new ConflictException({
          error: ADJUSTMENT_PENDING,
          message: `El ajuste de alquiler del ${pending.adjustmentDate} todavía no se aplicó: aplicalo antes de aprobar la liquidación.`,
          adjustmentDate: pending.adjustmentDate,
          scheduleId: pending.scheduleId,
        });
      }
    }

    if (toStatus === LiquidacionStatus.Anulada) {
      await this.annulInTx(tx, id, 'liquidacion.annul');
      return { fromStatus, updateData };
    }

    // On transition to Enviada: trigger PDF + email
    if (toStatus === LiquidacionStatus.Enviada) {
      updateData.sentAt = new Date();
    }

    // El recibo se numera al aprobar (o al enviar, si se salteó ese paso): un
    // borrador que se descarta no gasta número. El número no se reasigna.
    const needsReceipt =
      (toStatus === LiquidacionStatus.Aprobada || toStatus === LiquidacionStatus.Enviada) &&
      liquidacion.receiptSeq == null;
    if (needsReceipt) {
      updateData.receiptSeq = await nextDocumentNumber(tx, tenantId, RECEIPT_SERIES);
    }
    await tx.liquidacion.update({ where: { id }, data: updateData });

    // Descuentos mayores que el subtotal: el total queda en cero y el excedente no se traslada a
    // otro período. Se aprueba igual, avisado en la pantalla, y queda en la auditoría.
    const excess = toStatus === LiquidacionStatus.Aprobada ? discountExcess(liquidacion.lineItems ?? []) : null;
    if (excess) {
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Liquidacion',
        entityId: id,
        before: { status: fromStatus },
        after: { status: toStatus },
        metadata: { operation: 'liquidacion.approve', discountExcess: excess },
      });
    }
    return { fromStatus, updateData };
  }

  /**
   * «Cerrar sin cobro» (DEF-278): una liquidación enviada o vencida de total cero no tiene nada que
   * cobrar y ningún cobro la salda (un cobro de $0 no existe). Es la transición Enviada/Vencida ->
   * Pagada de la máquina de estados con su propio motivo: queda Pagada sin pago ni recibo, marcada
   * como cerrada sin cobro (no es puntual ni tardía en ninguna métrica) y con auditoría. Una
   * aprobada se envía primero por el camino normal. Si aun con total cero devenga algo para la
   * inmobiliaria o los entes (por ejemplo, gastos administrativos fijos), se rechaza: nadie los
   * pagaría y nadie quedaría debiéndolos.
   */
  async closeWithoutPayment(id: string) {
    const tenantId = this.tenantContext.getTenantId()!;
    await this.prisma.client.$transaction(async (tx: any) => {
      await this.lockLiquidacion(tx, tenantId, id);
      const liquidacion = await tx.liquidacion.findFirst({ where: { id }, include: { lineItems: true } });
      if (!liquidacion) {
        throw new NotFoundException({ error: 'LIQUIDACION_NOT_FOUND', message: 'La liquidación ya no existe.' });
      }
      const status = liquidacion.status as LiquidacionStatus;
      if (status !== LiquidacionStatus.Enviada && status !== LiquidacionStatus.Vencida) {
        throw new ConflictException({
          error: 'CANNOT_CLOSE_WITHOUT_PAYMENT',
          message: 'Solo se cierra sin cobro una liquidación enviada o vencida: una aprobada se envía primero.',
        });
      }
      assertTransition(liquidacionMachine, status, LiquidacionStatus.Pagada);
      if (new Decimal(liquidacion.total.toString()).gt(0)) {
        throw new ConflictException({
          error: 'LIQUIDACION_HAS_BALANCE',
          message: 'La liquidación tiene un total a cobrar: se salda registrando el cobro.',
        });
      }
      const charges = await this.paymentCash.chargesWithoutPayment(tx, tenantId, liquidacion);
      if (charges) {
        throw new ConflictException({
          error: 'CLOSE_WITHOUT_PAYMENT_HAS_CHARGES',
          message: `Con total cero la liquidación igual devenga $ ${formatMoneyAR(charges.agency)} para la inmobiliaria y $ ${formatMoneyAR(charges.ente)} para los entes: nadie los pagaría. Corregí los renglones o la comisión del contrato, o anulá la liquidación.`,
          charges,
        });
      }
      const closedAt = new Date();
      const excess = discountExcess(liquidacion.lineItems ?? []);
      await tx.liquidacion.update({
        where: { id },
        data: { status: LiquidacionStatus.Pagada, paidAt: null, closedWithoutPaymentAt: closedAt },
      });
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Liquidacion',
        entityId: id,
        before: { status },
        after: { status: LiquidacionStatus.Pagada, closedWithoutPaymentAt: closedAt },
        metadata: {
          operation: 'liquidacion.close-without-payment',
          reason: 'Sin nada que cobrar: total cero.',
          total: liquidacion.total.toString(),
          discountExcess: excess,
        },
      });
    });
    return this.findOne(id);
  }

  // ─── Payments ───────────────────────────────────────

  async registerPayment(liquidacionId: string, data: unknown) {
    const validated: any = parseOrThrow(CreatePaymentSchema, data, 'Invalid payment data');
    const tenantId = this.tenantContext.getTenantId()!;
    // El cobro es de un día de Argentina (DEF-278): una fecha con hora se pasa a su día local.
    validated.paidAt = paymentDayOf(validated.paidAt);

    // La regla de punitorios se resuelve antes de bloquear la fila: pago tardío o cobro con punitorios.
    const paidDay = parseDay(new Date(validated.paidAt).toISOString().slice(0, 10));
    const head = await this.prisma.client.liquidacion.findFirst({
      where: { id: liquidacionId },
      select: { contractId: true, dueDate: true },
    });
    const penaltyCtx =
      head && (validated.settlePenalties || paidDay.getTime() > head.dueDate.getTime())
        ? await this.penalties.loadContext(tenantId, head.contractId, paidDay)
        : null;

    // Validar el saldo, crear el pago y pasar a Pagada es una sola unidad: la
    // fila de la liquidación se bloquea (SELECT ... FOR UPDATE) hasta el commit,
    // así que dos pagos simultáneos se serializan y el segundo ve el saldo que
    // dejó el primero. El SQL crudo no pasa por la extensión de inmobiliaria,
    // por eso filtra por tenantId a mano (ADR-0006).
    const result = await this.prisma.client
      .$transaction((tx: any) => this.applyPaymentInTx(tx, tenantId, liquidacionId, validated, penaltyCtx, paidDay))
      .catch(async (error: unknown) => {
        // Dos reintentos simultáneos con la misma clave: el segundo choca con el índice único y
        // devuelve el cobro que registró el primero.
        if ((error as { code?: string }).code === 'P2002' && validated.clientRequestId) {
          const replay = await this.replayPayment(this.prisma.client, liquidacionId, validated);
          if (replay) return replay;
        }
        throw error;
      });
    if ('replay' in result) {
      this.logger.log('Payment request replayed', { liquidacionId, paymentId: result.payment.id });
      const detail = await this.findOne(liquidacionId);
      return { ...detail, registeredPayment: withReceiptLabel(result.payment), idempotentReplay: true };
    }
    const { payment, remaining, fullyPaid, totalPaid, penaltySettled } = result;

    if (fullyPaid) {
      this.logger.log('Liquidación auto-transitioned to Pagada', {
        liquidacionId,
        paymentId: payment.id,
        totalPaid,
      });
    }

    this.logger.log('Payment registered', {
      liquidacionId,
      paymentId: payment.id,
      amount: validated.amount,
      method: validated.method,
      remainingBalance: remaining.toFixed(2),
      fullyPaid,
    });

    const detail = await this.findOne(liquidacionId);
    const withPayment = { ...detail, registeredPayment: withReceiptLabel(payment) };
    return penaltySettled ? { ...withPayment, penaltySettled } : withPayment;
  }

  /**
   * Un pago de una liquidación dentro de la transacción del que llama: bloquea la fila, valida el
   * estado y el saldo, cobra los punitorios si se pidió, crea el pago, reparte (caja, recibo y cuenta
   * corriente de los locadores) y pasa la liquidación a Pagada si queda saldada. Lo usan el cobro
   * normal y la aplicación del depósito en la liquidación de egreso.
   */
  async applyPaymentInTx(
    tx: any,
    tenantId: string,
    liquidacionId: string,
    validated: any,
    penaltyCtx: PenaltyContext | null,
    paidDay: Date,
  ) {
    const locked: { id: string }[] = await tx.$queryRaw(
      Prisma.sql`SELECT id FROM liquidaciones WHERE id = ${liquidacionId} AND "tenantId" = ${tenantId} FOR UPDATE`,
    );
    if (locked.length === 0) {
      throw new NotFoundException({
        error: 'LIQUIDACION_NOT_FOUND',
        message: 'La liquidación ya no existe.',
      });
    }

    // Un reintento del mismo cobro (misma clave del formulario) no registra otro: devuelve el primero.
    if (validated.clientRequestId) {
      const replay = await this.replayPayment(tx, liquidacionId, validated);
      if (replay) return replay;
    }

    const liquidacion = await tx.liquidacion.findFirst({
      where: { id: liquidacionId },
      // Solo los cobros vigentes saldan: uno anulado no cuenta para el saldo ni para la fecha de pago.
      include: { payments: { where: ACTIVE_PAYMENTS }, lineItems: true },
    });

    if (!liquidacion) {
      throw new NotFoundException({
        error: 'LIQUIDACION_NOT_FOUND',
        message: 'La liquidación ya no existe.',
      });
    }

    // Payments are only allowed when status is Enviada or Vencida
    const status = liquidacion.status as LiquidacionStatus;
    if (status !== LiquidacionStatus.Enviada && status !== LiquidacionStatus.Vencida) {
      throw new BadRequestException({
        error: 'INVALID_STATUS_FOR_PAYMENT',
        message: 'Solo se registra un cobro en una liquidación enviada o vencida.',
      });
    }

    // Cobro con punitorios: lo devengado a la fecha del pago, sin lo condonado ni lo ya cobrado en
    // otra liquidación, entra como renglón Multa y el pago tiene que cubrir el total.
    let penaltySettled: { amount: string; days: number } | null = null;
    // Lo que el cobro agrega y salda de punitorios: la anulación lo revierte (DEF-275).
    let penaltyLineItemId: string | null = null;
    let settledPenaltyIds: string[] | null = null;
    if (validated.settlePenalties && penaltyCtx) {
      const { result } = await this.penalties.accrue(tx, liquidacion, penaltyCtx, paidDay, 'payment');
      const rows: { id: string; amount: unknown }[] = await tx.penalty.findMany({
        where: { liquidacionId, status: 'active', settledLiquidacionId: null },
        select: { id: true, amount: true },
      });
      const due = rows.reduce((acc, r) => acc.plus(String(r.amount)), new Decimal(0));
      if (due.gt(0)) {
        const last = await tx.liquidacionLineItem.findFirst({
          where: { liquidacionId },
          orderBy: { sortOrder: 'desc' },
          select: { sortOrder: true },
        });
        const multa = await tx.liquidacionLineItem.create({
          data: {
            tenantId,
            liquidacionId,
            type: LineItemType.Multa,
            description: `Punitorios por mora hasta el ${formatDateAR(paidDay)} (${result.daysOverdue} días)`,
            amount: due.toFixed(2),
            currency: liquidacion.currency,
            sortOrder: (last?.sortOrder ?? -1) + 1,
            commissionable: defaultCommissionable(LineItemType.Multa),
            beneficiary: defaultBeneficiary(LineItemType.Multa),
            sourceType: 'Penalty',
            sourceId: liquidacionId,
          },
        });
        await this.penalties.markSettled(tx, rows.map((r) => r.id), liquidacionId);
        const updated = await this.recalculateTotals(liquidacionId, tx);
        liquidacion.total = updated.total;
        liquidacion.lineItems = [...(liquidacion.lineItems ?? []), multa];
        penaltySettled = { amount: due.toFixed(2), days: result.daysOverdue };
        penaltyLineItemId = multa.id;
        settledPenaltyIds = rows.map((r) => r.id);
      }
    }

    // Un pago no puede superar lo que falta saldar: el excedente no tiene a qué
    // imputarse y dejaría la liquidación con saldo negativo.
    const priorPayments: PaymentInput[] = liquidacion.payments.map((p: any) => ({
      amount: p.amount.toString(),
    }));
    const balanceBefore = calculateRemainingBalance(liquidacion.total.toString(), priorPayments);
    if (new Decimal(validated.amount).gt(balanceBefore)) {
      throw new BadRequestException({
        error: 'PAYMENT_EXCEEDS_BALANCE',
        message: `El importe supera el saldo pendiente ($ ${formatMoneyAR(balanceBefore.toFixed(2))}).`,
        remainingBalance: balanceBefore.toFixed(2),
      });
    }

    // Con `RentaPrimero` (por defecto) el pago tiene que cubrir todo; con `PunitorioPrimero` puede
    // ser parcial y cubre primero el punitorio.
    const penaltyFirst = penaltyCtx?.rule.partialPaymentAllocation === 'PunitorioPrimero';
    if (penaltySettled && !penaltyFirst && !new Decimal(validated.amount).eq(balanceBefore)) {
      throw new BadRequestException({
        error: 'PAYOFF_REQUIRES_FULL_AMOUNT',
        message: `Un cobro que incluye punitorios tiene que cubrir el total ($ ${formatMoneyAR(balanceBefore.toFixed(2))}).`,
        expectedAmount: balanceBefore.toFixed(2),
      });
    }

    if (validated.externalRef) {
      const duplicate = await tx.payment.findFirst({ where: { externalRef: validated.externalRef }, select: { id: true } });
      if (duplicate) {
        throw new ConflictException({
          error: 'PAYMENT_EXTERNAL_REF_EXISTS',
          message: `Ya hay un cobro registrado con la referencia ${validated.externalRef}.`,
        });
      }
    }

    const inserted = await tx.payment.create({
      data: {
        tenantId,
        liquidacionId,
        amount: validated.amount,
        method: validated.method,
        reference: validated.reference ?? null,
        notes: validated.notes ?? null,
        paidAt: new Date(validated.paidAt),
        currency: liquidacion.currency,
        externalRef: validated.externalRef ?? null,
        clientRequestId: validated.clientRequestId ?? null,
        requestHash: validated.clientRequestId ? paymentRequestHash(validated) : null,
        penaltyLineItemId,
        ...(settledPenaltyIds ? { settledPenaltyIds } : {}),
      },
    });

    // Caja y recibo en la misma transacción: quién recibió, reparto, movimientos y
    // recibo numerado una sola vez (ADR-0012).
    const created = await this.paymentCash.record(tx, {
      tenantId,
      liquidacion,
      payment: inserted,
      paidBefore: priorPayments.reduce((acc, p) => acc.plus(String(p.amount)), new Decimal(0)).toFixed(2),
      input: {
        receivedBy: validated.receivedBy ?? null,
        accountId: validated.accountId ?? null,
        inCustody: validated.inCustody ?? null,
        receivedByUserId: validated.receivedByUserId ?? null,
      },
    });

    // Check if fully paid using shared engine
    const allPayments: PaymentInput[] = [...priorPayments, { amount: validated.amount }];
    const isPaid = isFullyPaid(liquidacion.total.toString(), allPayments);
    const left = calculateRemainingBalance(liquidacion.total.toString(), allPayments);

    // Un pago tardío que salda la liquidación fija el devengo hasta su fecha: lo que no se cobró
    // en el momento queda como punitorio pendiente para la próxima liquidación.
    if (isPaid && !penaltySettled && penaltyCtx && paidDay.getTime() > liquidacion.dueDate.getTime()) {
      await this.penalties.accrue(tx, liquidacion, penaltyCtx, paidDay, 'payment');
    }

    if (isPaid) {
      // Auto-transition to Pagada. La fecha de saldado es la del último pago que
      // la completó, no el momento en que se cargó en el sistema: una cobranza
      // del día 5 registrada el día 20 se saldó el 5, y de esa fecha dependen la
      // puntualidad, el puntaje del inquilino y el resumen de cierre.
      const settledOn = [
        ...liquidacion.payments.map((p: { paidAt: Date }) => p.paidAt),
        created.paidAt,
      ].reduce((latest, date) => (date > latest ? date : latest));

      await tx.liquidacion.update({
        where: { id: liquidacionId },
        data: {
          status: LiquidacionStatus.Pagada,
          paidAt: settledOn,
        },
      });
    }

    return {
      payment: created,
      remaining: left,
      fullyPaid: isPaid,
      totalPaid: new Decimal(liquidacion.total.toString()).minus(left).toFixed(2),
      penaltySettled,
    };
  }

  /**
   * El cobro ya registrado con esa clave del formulario, si existe. Con la clave de otra
   * liquidación responde 409: la clave no se reutiliza.
   */
  private async replayPayment(db: any, liquidacionId: string, validated: any) {
    const prior = await db.payment.findFirst({ where: { clientRequestId: validated.clientRequestId }, include: PAYMENT_INCLUDE });
    if (!prior) return null;
    if (prior.liquidacionId !== liquidacionId) {
      throw new ConflictException({
        error: 'PAYMENT_REQUEST_REUSED',
        message: 'Esa clave de cobro ya se usó en otra liquidación.',
      });
    }
    // Un reintento con la clave de un cobro que después se anuló no es un éxito: el cobro ya no
    // cuenta y hay que registrarlo de nuevo, con otra clave (la pantalla la genera).
    if (prior.voidedAt) {
      throw new ConflictException({
        error: 'PAYMENT_VOIDED',
        message: 'El cobro con esa clave se anuló: registralo de nuevo (con una clave nueva).',
        paymentId: prior.id,
      });
    }
    // La misma clave con otro contenido no es un reintento (DEF-278): se compara la huella del pedido.
    if (prior.requestHash && prior.requestHash !== paymentRequestHash(validated)) {
      throw new ConflictException({
        error: 'IDEMPOTENCY_KEY_REUSED',
        message: 'Esa clave de cobro ya se usó con otro contenido (importe, medio, fecha, cuenta, quién recibió, referencia, notas o punitorios).',
      });
    }
    return { replay: true as const, payment: prior };
  }

  async findPayments(liquidacionId: string) {
    const liquidacion = await this.prisma.client.liquidacion.findFirst({
      where: { id: liquidacionId },
    });

    if (!liquidacion) {
      throw new NotFoundException({
        error: 'LIQUIDACION_NOT_FOUND',
        message: 'La liquidación ya no existe.',
      });
    }

    const payments = await this.prisma.client.payment.findMany({
      where: { liquidacionId },
      orderBy: { paidAt: 'asc' },
      include: PAYMENT_INCLUDE,
    });
    return payments.map(withReceiptLabel);
  }

  // ─── PDF Generation ─────────────────────────────────

  async generatePdf(id: string): Promise<Buffer> {
    const liquidacion = await this.findOne(id);
    return this.renderLiquidacion(liquidacion);
  }

  /**
   * PDF de la liquidación (nunca un recibo: el recibo es el de cada cobro): número y estado, total en letras,
   * "por cuenta y orden", renglones por destino y, si hay cobros vigentes, cada cobro con su recibo y el saldo.
   */
  private async renderLiquidacion(liquidacion: any): Promise<Buffer> {
    const tenantId = this.tenantContext.getTenantId()!;
    const tenant = await this.prisma.client.tenant.findFirst({
      where: { id: tenantId },
    });

    const lessorNames = (liquidacion.contract?.lessors ?? [])
      .filter((l: any) => isLessorActiveAt(l, lessorsDateFor(liquidacion.period, liquidacion.contract?.startDate)))
      .map((l: any) => personName(l.person));

    // Solo los cobros vigentes: un cobro anulado no figura en el documento (DEF-277).
    const vigentes: any[] = activePayments(liquidacion.payments ?? []);
    return this.pdfService.generateLiquidacion(
      {
        id: liquidacion.id,
        period: liquidacion.period,
        subtotal: liquidacion.subtotal.toString(),
        total: liquidacion.total.toString(),
        currency: liquidacion.currency,
        dueDate: liquidacion.dueDate,
        kind: liquidacion.kind,
        isProvisional: liquidacion.isProvisional,
        status: liquidacion.status,
        liquidacionNumber: liquidacion.receiptNumber ?? null,
        closedWithoutPayment: Boolean(liquidacion.closedWithoutPaymentAt),
        amountInWords: amountInWords(liquidacion.total.toString(), liquidacion.currency),
        balance: outstandingBalance({ total: liquidacion.total.toString(), payments: vigentes }).toFixed(2),
        lessorNames,
      },
      {
        name: tenant?.name ?? 'Inmobiliaria',
        cuit: (tenant as any)?.cuit ?? null,
        logoUrl: (tenant as any)?.logoUrl ?? null,
      },
      { property: liquidacion.contract?.property ?? null },
      (liquidacion.lineItems ?? []).map((li: any) => ({
        type: li.type,
        description: li.description,
        amount: li.amount.toString(),
        beneficiary: li.beneficiary,
        commissionable: li.commissionable,
      })),
      vigentes.map((p: any) => ({
        method: p.method,
        amount: p.amount.toString(),
        paidAt: p.paidAt,
        reference: p.reference,
        receiptLabel: p.receipt?.label ?? null,
      })),
    );
  }

  // ─── Bulk Operations ────────────────────────────────

  async bulkApprove(ids: string[]) {
    if (!ids || ids.length === 0) {
      throw new BadRequestException({
        error: 'VALIDATION_ERROR',
        message: 'Elegí al menos una liquidación.',
      });
    }

    return this.processBulkApprove(ids);
  }

  async bulkSend(ids: string[]) {
    if (!ids || ids.length === 0) {
      throw new BadRequestException({
        error: 'VALIDATION_ERROR',
        message: 'Elegí al menos una liquidación.',
      });
    }

    return this.processBulkSend(ids);
  }

  // ─── Delete / Annul ─────────────────────────────────

  async remove(id: string) {
    const liquidacion = await this.prisma.client.liquidacion.findFirst({
      where: { id },
    });

    if (!liquidacion) {
      throw new NotFoundException({
        error: 'LIQUIDACION_NOT_FOUND',
        message: 'La liquidación ya no existe.',
      });
    }

    const status = liquidacion.status as LiquidacionStatus;

    // If in Borrador or Revision, hard delete; otherwise annul
    if (
      status === LiquidacionStatus.Borrador ||
      status === LiquidacionStatus.Revision
    ) {
      // Las partes de boletas que traía vuelven a quedar pendientes para la próxima.
      await this.prisma.client.$transaction(async (tx: any) => {
        // Un borrador con pagos o punitorios no se borra: se perderían con sus compensaciones.
        if ((await tx.payment.count({ where: { liquidacionId: id } })) > 0) {
          throw new ConflictException({
            error: 'LIQUIDACION_HAS_PAYMENTS',
            message: 'La liquidación tiene pagos registrados: no se puede eliminar.',
          });
        }
        if ((await tx.penalty.count({ where: { liquidacionId: id } })) > 0) {
          throw new ConflictException({
            error: 'LIQUIDACION_HAS_PENALTIES',
            message: 'La liquidación tiene punitorios generados: no se puede eliminar.',
          });
        }
        // Lo que se borra se lee en la transacción: el borrador y sus renglones quedan completos en la auditoría.
        const draft = await tx.liquidacion.findFirst({ where: { id } });
        const lineItems = await tx.liquidacionLineItem.findMany({
          where: { liquidacionId: id },
          orderBy: { sortOrder: 'asc' },
        });
        await this.releaseSources(tx, id, 'deleted', status);
        // La clave foránea ya no borra en cascada: los renglones salen con el borrador.
        await tx.liquidacionLineItem.deleteMany({ where: { liquidacionId: id } });
        await tx.liquidacion.delete({ where: { id } });
        await this.audit.record(tx, {
          action: 'DELETE',
          entity: 'Liquidacion',
          entityId: id,
          before: { ...(auditJson(draft) as object), lineItems: auditJson(lineItems) },
          metadata: { operation: 'liquidacion.draft.remove', fromStatus: status },
        });
      });
      this.logger.log('Liquidación deleted', { liquidacionId: id, status });
      return { deleted: true, id };
    }

    // For other states, transition to Anulada
    if (!validateLiquidacionTransition(status, LiquidacionStatus.Anulada)) {
      throw new BadRequestException({
        error: 'CANNOT_ANNUL',
        message: 'Esta liquidación no se puede anular en su estado actual.',
      });
    }

    await this.annul(id, 'liquidacion.annul');

    this.logger.log('Liquidación annulled', {
      liquidacionId: id,
      fromStatus: status,
    });

    return this.findOne(id);
  }

  /**
   * Anula una liquidación (DEF-251) en su propia transacción: bloquea la fila y delega en
   * `annulInTx`. Hay que anular primero cada cobro (`POST /liquidaciones/:id/payments/:paymentId/void`).
   */
  private async annul(id: string, operation: string) {
    const tenantId = this.tenantContext.getTenantId()!;
    await this.prisma.client.$transaction(async (tx: any) => {
      await this.lockLiquidacion(tx, tenantId, id);
      await this.annulInTx(tx, id, operation);
    });
  }

  /**
   * Anulación dentro de una transacción ya abierta, con la fila ya bloqueada (`lockLiquidacion`):
   * vuelve a leer el estado, comprueba la transición y que no queden cobros vigentes, libera lo
   * que la liquidación había tomado y deja la auditoría. No abre otra transacción.
   */
  async annulInTx(tx: any, id: string, operation: string) {
    const current = await tx.liquidacion.findFirst({ where: { id }, select: { id: true, status: true } });
    if (!current) {
      throw new NotFoundException({ error: 'LIQUIDACION_NOT_FOUND', message: 'La liquidación ya no existe.' });
    }
    const fromStatus = current.status as LiquidacionStatus;
    assertTransition(liquidacionMachine, fromStatus, LiquidacionStatus.Anulada);
    await this.assertNoActivePaymentsInTx(tx, id);
    await tx.liquidacion.update({ where: { id }, data: { status: LiquidacionStatus.Anulada } });
    await this.releaseSources(tx, id, 'annulled', fromStatus);
    await this.audit.record(tx, {
      action: 'UPDATE',
      entity: 'Liquidacion',
      entityId: id,
      before: { status: fromStatus },
      after: { status: LiquidacionStatus.Anulada },
      metadata: { operation },
    });
  }

  /**
   * 409 `LIQUIDACION_HAS_ACTIVE_PAYMENTS` con la lista de cobros si la liquidación tiene alguno
   * vigente: el dinero que entró (caja, recibo y cuenta del locador) no se deja huérfano. Corre en
   * la transacción de quien llama, después de bloquear la fila.
   */
  async assertNoActivePaymentsInTx(tx: any, id: string) {
    const active: any[] = await tx.payment.findMany({
      where: { liquidacionId: id, ...ACTIVE_PAYMENTS },
      orderBy: [{ paidAt: 'asc' }, { createdAt: 'asc' }],
      include: { receipt: { select: { id: true, series: true, number: true } }, account: { select: { name: true } } },
    });
    if (active.length === 0) return;
    throw new ConflictException({
      error: 'LIQUIDACION_HAS_ACTIVE_PAYMENTS',
      message: `La liquidación tiene ${active.length === 1 ? 'un cobro vigente' : `${active.length} cobros vigentes`}: anulá primero ${active.length === 1 ? 'ese cobro' : 'esos cobros'} y después la liquidación.`,
      payments: active.map((p: any) => ({
        id: p.id,
        amount: new Decimal(p.amount.toString()).toFixed(2),
        currency: p.currency,
        paidAt: p.paidAt,
        receipt: withReceiptLabel(p).receipt ?? null,
      })),
    });
  }

  /**
   * Bloquea la fila de la liquidación hasta el fin de la transacción (el SQL crudo filtra la
   * inmobiliaria a mano). Es el único bloqueo de la liquidación: lo usan las transiciones, los
   * renglones, la anulación y la anulación de un cobro.
   */
  async lockLiquidacion(tx: any, tenantId: string, id: string) {
    const locked: { id: string }[] = await tx.$queryRaw(
      Prisma.sql`SELECT id FROM liquidaciones WHERE id = ${id} AND "tenantId" = ${tenantId} FOR UPDATE`,
    );
    if (locked.length === 0) {
      throw new NotFoundException({ error: 'LIQUIDACION_NOT_FOUND', message: 'La liquidación ya no existe.' });
    }
  }

  // ─── Recálculo de borradores tras un ajuste ─────────

  /**
   * Un ajuste aplicado después de generar el mes (DEF-133): las liquidaciones del contrato
   * todavía editables (Borrador o Revisión) desde el mes del ajuste pasan al alquiler nuevo.
   * Se recalculan en el lugar los renglones que dependen del alquiler (alquiler, primer mes
   * diferido y bonificaciones de las reglas); los demás (cargos, boletas, punitorios,
   * correcciones y lo cargado a mano) se conservan. Sobre un borrador no hay cobro
   * retroactivo: sale con el alquiler que rige. Devuelve cuántas cambió.
   */
  async refreshDraftsAfterAdjustment(event: AdjustmentAppliedEvent): Promise<number> {
    const from = monthOf(event.adjustmentDate);
    const drafts = await this.prisma.client.liquidacion.findMany({
      where: {
        contractId: event.contractId,
        period: { gte: from },
        status: { in: [LiquidacionStatus.Borrador, LiquidacionStatus.Revision] },
      },
      include: { lineItems: { orderBy: { sortOrder: 'asc' } } },
      orderBy: { period: 'asc' },
    });
    if (drafts.length === 0) return 0;

    const contract = await this.loadContractForRent(event.contractId);
    if (!contract) return 0;
    const defaults = await this.operationalDefaults.get(event.tenantId);

    let refreshed = 0;
    for (const draft of drafts) {
      const built = buildLiquidation(await this.rentInput(contract, draft.period, defaults));
      if (built.skipped) continue;
      const manualRent = draft.lineItems.filter(
        (l: any) => l.type === LineItemType.Alquiler && l.sourceType === MANUAL_SOURCE,
      );
      if (manualRent.length > 0) {
        // El alquiler lo cargó o lo corrigió una persona: no se regenera nada y queda constancia.
        await this.audit.record(this.prisma.client as any, {
          action: 'UPDATE',
          entity: 'Liquidacion',
          entityId: draft.id,
          tenantId: event.tenantId,
          metadata: {
            operation: 'refresh-after-adjustment-skipped',
            reason: 'manual-rent-line',
            adjustmentId: event.adjustmentId,
            adjustmentDate: event.adjustmentDate.toISOString().slice(0, 10),
            period: periodKey(draft.period),
            manualLineItemIds: manualRent.map((l: any) => l.id),
          },
        });
        continue;
      }
      const kept = draft.lineItems.filter((l: any) => !isRentDependentLine(l));
      const before = draft.lineItems.filter((l: any) => isRentDependentLine(l));
      const unchanged =
        before.length === built.lines.length &&
        before.every((l: any, i: number) => new Decimal(l.amount.toString()).eq(built.lines[i].amount)) &&
        draft.isProvisional === built.isProvisional;
      if (unchanged) continue;

      await this.prisma.client.$transaction(async (tx: any) => {
        await tx.liquidacionLineItem.deleteMany({
          where: { liquidacionId: draft.id, id: { in: before.map((l: any) => l.id) } },
        });
        await tx.liquidacionLineItem.createMany({
          data: built.lines.map((l) => ({
            tenantId: event.tenantId,
            liquidacionId: draft.id,
            type: l.type,
            description: l.description,
            amount: l.amount,
            currency: draft.currency,
            sortOrder: l.sortOrder,
            commissionable: l.commissionable,
            beneficiary: l.beneficiary,
            sourceType: l.sourceType,
            sourceId: l.sourceId,
          })),
        });
        // Los renglones que se conservan van después, en el orden que tenían.
        for (const [i, line] of kept.entries()) {
          await tx.liquidacionLineItem.update({
            where: { id: line.id },
            data: { sortOrder: built.lines.length + i },
          });
        }
        await tx.liquidacion.update({
          where: { id: draft.id },
          data: { kind: built.kind, isProvisional: built.isProvisional },
        });
        const totals = await this.recalculateTotals(draft.id, tx);
        const created = await tx.liquidacionLineItem.findMany({
          where: { liquidacionId: draft.id, id: { notIn: kept.map((l: any) => l.id) } },
          orderBy: { sortOrder: 'asc' },
        });
        await this.audit.record(tx, {
          action: 'UPDATE',
          entity: 'Liquidacion',
          entityId: draft.id,
          tenantId: event.tenantId,
          before: { total: draft.total.toString(), lineItems: auditJson(before) },
          after: { total: totals.total.toString(), lineItems: auditJson(created) },
          metadata: {
            operation: 'refresh-after-adjustment',
            adjustmentId: event.adjustmentId,
            adjustmentDate: event.adjustmentDate.toISOString().slice(0, 10),
            period: periodKey(draft.period),
          },
        });
      });
      refreshed++;
    }
    this.logger.log('Drafts refreshed after adjustment', {
      contractId: event.contractId,
      adjustmentId: event.adjustmentId,
      refreshed,
    });
    return refreshed;
  }

  /**
   * Recalcula, dentro de la transacción de quien llama, el alquiler de las liquidaciones editables (Borrador o
   * Revisión) del contrato desde `fromPeriod`, con el contrato tal como quedó en esa transacción: la entrega
   * registrada acorta el último mes y el prorrateo se aplica al borrador que ya estaba generado. Un borrador cuyo
   * alquiler se cargó a mano no se toca y se informa. Devuelve los períodos recalculados y los que quedaron como estaban.
   */
  async recalculateDraftRent(
    tx: any,
    tenantId: string,
    contractId: string,
    fromPeriod: Date,
    operation: string,
  ): Promise<{ recalculated: string[]; kept: string[] }> {
    const drafts = await tx.liquidacion.findMany({
      where: {
        contractId,
        period: { gte: fromPeriod },
        status: { in: [LiquidacionStatus.Borrador, LiquidacionStatus.Revision] },
      },
      include: { lineItems: { orderBy: { sortOrder: 'asc' } } },
      orderBy: { period: 'asc' },
    });
    const out = { recalculated: [] as string[], kept: [] as string[] };
    if (drafts.length === 0) return out;
    const contract = await tx.contract.findFirst({ where: { id: contractId }, include: GENERATION_INCLUDE });
    if (!contract) return out;
    const defaults = await this.operationalDefaults.get(tenantId);
    for (const draft of drafts) {
      // Orden de bloqueos: contrato (ya tomado por quien llama) y después la liquidación; si otra operación la pasó de
      // estado mientras tanto, ya no se edita.
      await this.lockLiquidacion(tx, tenantId, draft.id);
      // Los renglones se leen DESPUÉS del bloqueo: uno agregado a la vez no queda duplicado ni se pierde.
      const current = await tx.liquidacion.findFirst({
        where: { id: draft.id },
        select: { status: true, total: true, lineItems: { orderBy: { sortOrder: 'asc' } } },
      });
      if (!current || ![LiquidacionStatus.Borrador, LiquidacionStatus.Revision].includes(current.status)) {
        out.kept.push(periodKey(draft.period));
        continue;
      }
      draft.lineItems = current.lineItems ?? draft.lineItems;
      draft.total = current.total ?? draft.total;
      const built = buildLiquidation(await this.rentInput(contract, draft.period, defaults));
      const manualRent = draft.lineItems.some((l: any) => l.type === LineItemType.Alquiler && l.sourceType === MANUAL_SOURCE);
      if (built.skipped || manualRent) {
        out.kept.push(periodKey(draft.period));
        continue;
      }
      const kept = draft.lineItems.filter((l: any) => !isRentDependentLine(l));
      const before = draft.lineItems.filter((l: any) => isRentDependentLine(l));
      await tx.liquidacionLineItem.deleteMany({ where: { liquidacionId: draft.id, id: { in: before.map((l: any) => l.id) } } });
      await tx.liquidacionLineItem.createMany({
        data: built.lines.map((l) => ({
          tenantId,
          liquidacionId: draft.id,
          type: l.type,
          description: l.description,
          amount: l.amount,
          currency: draft.currency,
          sortOrder: l.sortOrder,
          commissionable: l.commissionable,
          beneficiary: l.beneficiary,
          sourceType: l.sourceType,
          sourceId: l.sourceId,
        })),
      });
      for (const [i, line] of kept.entries()) {
        await tx.liquidacionLineItem.update({ where: { id: line.id }, data: { sortOrder: built.lines.length + i } });
      }
      await tx.liquidacion.update({ where: { id: draft.id }, data: { kind: built.kind, isProvisional: built.isProvisional } });
      const totals = await this.recalculateTotals(draft.id, tx);
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Liquidacion',
        entityId: draft.id,
        tenantId,
        before: { total: draft.total.toString(), lineItems: auditJson(before) },
        after: { total: totals.total.toString() },
        metadata: { operation, period: periodKey(draft.period) },
      });
      out.recalculated.push(periodKey(draft.period));
    }
    return out;
  }

  /**
   * Un ajuste aplicado después de emitir la liquidación de un mes en que ya regía (DEF-134).
   * Con la convención `Retroactivo` (de fábrica; pactable por contrato, `lateAdjustmentBilling`)
   * la diferencia de cada mes emitido queda como cargo `AjusteRetroactivo` para la próxima
   * liquidación. La diferencia es el alquiler del mes (con sus bonificaciones, prorrateo y
   * convención de mitad de mes) con el ajuste menos el mismo cálculo sin él. Con
   * `SinRetroactivo` el ajuste rige desde la próxima y no se cobra nada. Devuelve cuántos cargos dejó.
   */
  async chargeLateAdjustment(event: AdjustmentAppliedEvent): Promise<number> {
    const emitted = await this.prisma.client.liquidacion.findMany({
      where: {
        contractId: event.contractId,
        period: { gte: monthOf(event.adjustmentDate) },
        status: {
          notIn: [LiquidacionStatus.Borrador, LiquidacionStatus.Revision, LiquidacionStatus.Anulada],
        },
      },
      select: { id: true, period: true },
      orderBy: { period: 'asc' },
    });
    if (emitted.length === 0) return 0;
    const contract = await this.loadContractForRent(event.contractId);
    if (!contract) return 0;
    const defaults = await this.operationalDefaults.get(event.tenantId);
    const terms = pickTermsAt<any>(contract.termsVersions ?? [], event.adjustmentDate);
    if (resolveRule(defaults, terms, 'lateAdjustmentBilling') !== LateAdjustmentBilling.Retroactivo) return 0;

    const adjustment = contract.adjustments.find((a: { id: string }) => a.id === event.adjustmentId);
    if (!adjustment) return 0;
    // El mismo contrato como estaba antes del ajuste: sin él y con el alquiler anterior.
    const without = {
      ...contract,
      rentAmount: adjustment.previousAmount,
      adjustments: contract.adjustments.filter((a: { id: string }) => a.id !== event.adjustmentId),
    };
    let charged = 0;
    for (const liq of emitted) {
      const delta = (await this.rentNet(contract, liq.period, defaults)).minus(
        await this.rentNet(without, liq.period, defaults),
      );
      if (delta.isZero()) continue;
      const id = await this.charges.recordAdjustmentDifference({
        tenantId: event.tenantId,
        contract,
        adjustmentId: event.adjustmentId,
        description: `diferencia del ajuste del ${formatDateAR(event.adjustmentDate)} no incluida en la liquidación de ${periodKey(liq.period)}`,
        amount: delta.toFixed(2),
      });
      if (id) charged++;
    }
    return charged;
  }

  /** Alquiler neto del período (alquiler menos bonificaciones de las reglas), o 0 si el contrato no rige. */
  private async rentNet(contract: any, period: Date, defaults: OperationalDefaults): Promise<Decimal> {
    const built = buildLiquidation(await this.rentInput(contract, period, defaults));
    if (built.skipped) return new Decimal(0);
    return built.lines.reduce(
      (acc, l) => (l.type === LineItemType.Descuento ? acc.minus(l.amount) : acc.plus(l.amount)),
      new Decimal(0),
    );
  }

  /** El contrato con lo que hace falta para armar su alquiler (locadores, reglas y ajustes aplicados). */
  private loadContractForRent(contractId: string) {
    return this.prisma.client.contract.findFirst({
      where: { id: contractId },
      include: {
        lessors: { include: { person: true } },
        termsVersions: { orderBy: { validFrom: 'asc' } },
        adjustments: { where: { appliedAt: { not: null } }, orderBy: { adjustmentDate: 'asc' } },
      },
    });
  }

  // ─── Advertencias ───────────────────────────────────

  /**
   * Advertencias de cada liquidación. Solo las editables (Borrador o Revisión) pueden
   * tenerlas: `ADJUSTMENT_PENDING` si el contrato tiene un ajuste sin aplicar (pendiente o
   * calculado) que empieza a regir en el período según su convención de ajuste a mitad de
   * mes (`adjustmentWindow`). Se calcula al leer, así que desaparece sola al aplicarse el ajuste.
   */
  async warningsFor(
    rows: { contractId: string; period: Date; status: string }[],
  ): Promise<LiquidacionWarning[][]> {
    const editable = rows.filter((r) => isEditableStatus(r.status));
    if (editable.length === 0) return rows.map(() => []);
    const latest = Math.max(...editable.map((r) => lastInstantOfMonth(r.period).getTime()));
    // El mes anterior al primero: el comienzo más temprano de una ventana.
    const earliest = Math.min(
      ...editable.map((r) => adjustmentWindow(r.period, MidMonthAdjustmentMode.DesdePeriodoSiguiente).after.getTime()),
    );
    const schedules = await this.prisma.client.adjustmentSchedule.findMany({
      where: {
        contractId: { in: [...new Set(editable.map((r) => r.contractId))] },
        status: { in: [ScheduleStatus.Pending, ScheduleStatus.Calculated] },
        nextAdjustmentDate: { gt: new Date(earliest), lte: new Date(latest) },
        // Los mismos contratos cuyos ajustes aplica el proceso diario.
        contract: { status: ContractStatus.Activo, isActive: true },
      },
      select: { id: true, contractId: true, nextAdjustmentDate: true },
      orderBy: { nextAdjustmentDate: 'asc' },
    });
    if (schedules.length === 0) return rows.map(() => []);

    const defaults = await this.operationalDefaults.get(this.tenantContext.getTenantId()!);
    const versions = await this.prisma.client.contractTermsVersion.findMany({
      where: { contractId: { in: [...new Set(schedules.map((s: { contractId: string }) => s.contractId))] } },
      select: { contractId: true, validFrom: true, midMonthAdjustmentMode: true },
    });
    return rows.map((row) => {
      if (!isEditableStatus(row.status)) return [];
      const terms = pickTermsAt(
        versions.filter((v: { contractId: string }) => v.contractId === row.contractId),
        row.period,
      );
      const mode = resolveRule(defaults, terms, 'midMonthAdjustmentMode') as string;
      const warning = pendingAdjustmentWarning(schedules, row.contractId, adjustmentWindow(row.period, mode));
      return warning ? [warning] : [];
    });
  }

  /** Completa las advertencias de los resultados de una generación y devuelve cuántas quedaron bloqueadas. */
  private async attachWarnings(results: GenerationResult[]): Promise<number> {
    const ids = results.flatMap((r) => (r.liquidacionId ? [r.liquidacionId] : []));
    if (ids.length === 0) return 0;
    const rows = await this.prisma.client.liquidacion.findMany({
      where: { id: { in: ids } },
      select: { id: true, contractId: true, period: true, status: true },
    });
    const warnings = await this.warningsFor(rows);
    const byId = new Map<string, string[]>(
      rows.map((row: { id: string }, i: number) => [row.id, warnings[i].map((w) => w.code)]),
    );
    let blocked = 0;
    for (const result of results) {
      const codes = result.liquidacionId ? byId.get(result.liquidacionId) ?? [] : [];
      if (result.liquidacionId) result.warnings = [...codes, ...(result.warningDetails ?? []).map((w) => w.code)];
      if (codes.length > 0) blocked++;
    }
    return blocked;
  }

  // ─── Private Helpers ────────────────────────────────

  /**
   * Devuelve a pendiente lo que la liquidación había tomado: las partes de boletas,
   * los cargos del centro de carga, los punitorios y las correcciones de ajustes provisorios.
   * Corre en la transacción de quien anula o borra, y deja una fila de auditoría.
   */
  private async releaseSources(tx: any, liquidacionId: string, reason: 'annulled' | 'deleted', fromStatus: string) {
    const trueUpLines = await tx.liquidacionLineItem.findMany({
      where: { liquidacionId, sourceType: 'ContractAdjustment' },
      select: { sourceId: true },
    });
    const trueUps = await this.adjustments.releaseTrueUps(
      trueUpLines.flatMap((l: { sourceId: string | null }) => (l.sourceId ? [l.sourceId] : [])),
      tx,
    );
    const billParts = await this.serviceBills.release(tx, { liquidacionId });
    const charges = await this.charges.releaseFromLiquidation(tx, { liquidacionId });
    // Una liquidación anulada o borrada no cobra: sus punitorios vuelven a quedar pendientes.
    const penalties = await this.penalties.release(tx, liquidacionId);
    await this.audit.record(tx, {
      action: 'UPDATE',
      entity: 'Liquidacion',
      entityId: liquidacionId,
      metadata: { operation: `release-on-${reason}`, fromStatus, released: { trueUps, billParts, charges, penalties } },
    });
  }

  private async ensureEditable(liquidacionId: string, db: any = this.prisma.client) {
    const liquidacion = await db.liquidacion.findFirst({
      where: { id: liquidacionId },
    });

    if (!liquidacion) {
      throw new NotFoundException({
        error: 'LIQUIDACION_NOT_FOUND',
        message: 'La liquidación ya no existe.',
      });
    }

    const status = liquidacion.status as LiquidacionStatus;
    if (
      status !== LiquidacionStatus.Borrador &&
      status !== LiquidacionStatus.Revision
    ) {
      throw new BadRequestException({
        error: 'NOT_EDITABLE',
        message: 'Los renglones solo se cambian con la liquidación en borrador o en revisión.',
      });
    }

    return liquidacion;
  }

  /** Recalcula subtotal y total desde los renglones, en la transacción de quien llama. */
  recalculateTotalsInTx(tx: any, liquidacionId: string) {
    return this.recalculateTotals(liquidacionId, tx);
  }

  private async recalculateTotals(liquidacionId: string, db: any = this.prisma.client) {
    const lineItems = await db.liquidacionLineItem.findMany({
      where: { liquidacionId },
    });

    const inputs: LineItemInput[] = lineItems.map((li: any) => ({
      type: li.type as LineItemType,
      amount: li.amount.toString(),
    }));

    let result: ReturnType<typeof calculateLineItemsTotal>;
    try {
      result = calculateLineItemsTotal(inputs);
    } catch (err) {
      if (err instanceof InvalidLineAmountError) {
        throw new BadRequestException({
          error: err.code,
          message: err.message,
        });
      }
      throw err;
    }

    return db.liquidacion.update({
      where: { id: liquidacionId },
      data: {
        subtotal: result.subtotal.toFixed(2),
        total: result.total.toFixed(2),
      },
    });
  }

  /**
   * Encola el mail de la liquidación al inquilino en la bandeja de salida
   * (ADR-0013); el PDF se genera al despacharlo. Una vez por liquidación: si
   * vuelve a pasar por Enviada no se repite. Nunca hace fallar la transición.
   */
  private async sendPdfEmail(liquidacion: any) {
    try {
      const inquilino = liquidacion.contract ? getParty<any>(liquidacion.contract, 'Inquilino') : undefined;
      // A una persona eliminada no se le escribe (ADR-0020): la transición sigue y queda en el registro.
      if (inquilino?.person?.deletedAt) {
        this.logger.log('Inquilino deleted — skipping email', {
          liquidacionId: liquidacion.id,
          contractId: liquidacion.contractId,
        });
        return;
      }
      if (!inquilino?.person?.email) {
        this.logger.warn('No inquilino email found — skipping email', {
          liquidacionId: liquidacion.id,
          contractId: liquidacion.contractId,
        });
        return;
      }
      const tenant = await this.prisma.client.tenant.findFirst({
        where: { id: this.tenantContext.getTenantId()! },
        select: { name: true },
      });
      await this.outbox.enqueue(this.prisma.client, {
        channel: MessageChannel.Email,
        templateKey: 'liquidacion',
        vars: liquidacionMessageVars(
          { period: liquidacion.period, total: liquidacion.total.toString() },
          tenant?.name ?? 'Inmobiliaria',
        ),
        personId: inquilino.person.id ?? inquilino.personId ?? null,
        to: inquilino.person.email,
        relatedType: 'Liquidacion',
        relatedId: liquidacion.id,
        idempotencyKey: `Liquidacion:${liquidacion.id}:Email`,
        createdByUserId: this.tenantContext.getUserId() ?? null,
      });
    } catch (error) {
      // Una dirección inválida no hace fallar la transición.
      this.logger.error('Failed to queue PDF email', {
        liquidacionId: liquidacion.id,
        error: (error as Error).message,
      });
    }
  }

  /**
   * Aprobar en lote (DEF-252): un borrador pasa por revisión y queda aprobado (Borrador ->
   * Revisión -> Aprobada, los dos pasos que admite la máquina); una en revisión se aprueba. Lo
   * hace quien puede aprobar (Admin o Gerente), así que el paso por revisión no saltea a nadie.
   * Cada liquidación va en una transacción: si no llega a Aprobada, queda como estaba. Cada fila
   * informa si salió o por qué no.
   */
  private async processBulkApprove(ids: string[]) {
    const tenantId = this.tenantContext.getTenantId()!;
    return this.processBulk(ids, 'approve', async (id) => {
      await this.prisma.client.$transaction(async (tx: any) => {
        await this.lockLiquidacion(tx, tenantId, id);
        const row = await tx.liquidacion.findFirst({
          where: { id },
          select: { status: true, lineItems: { select: { type: true, amount: true } } },
        });
        if (!row) {
          throw new NotFoundException({ error: 'LIQUIDACION_NOT_FOUND', message: 'La liquidación ya no existe.' });
        }
        if (row.status !== LiquidacionStatus.Borrador && row.status !== LiquidacionStatus.Revision) {
          throw new ConflictException({
            error: 'BULK_INVALID_STATUS',
            message: 'Solo se aprueban en lote los borradores y las liquidaciones en revisión.',
          });
        }
        // Con descuentos mayores que el subtotal la aprobación pide confirmar que el excedente se
        // pierde: no se aprueba en lote, se aprueba desde el detalle.
        const excess = discountExcess(row.lineItems ?? []);
        if (excess) {
          throw new ConflictException({
            error: 'BULK_DISCOUNT_EXCESS',
            message: `Los descuentos superan el subtotal en $ ${formatMoneyAR(excess)}: aprobala desde el detalle, que pide confirmar que el excedente se pierde.`,
            discountExcess: excess,
          });
        }
        // Borrador -> Revisión -> Aprobada en una sola transacción: si no llega a Aprobada (por
        // ejemplo, con un ajuste pendiente), no cambia nada y no queda a mitad de camino.
        if (row.status === LiquidacionStatus.Borrador) {
          await this.transitionInTx(tx, tenantId, id, LiquidacionStatus.Revision);
        }
        await this.transitionInTx(tx, tenantId, id, LiquidacionStatus.Aprobada);
      });
    });
  }

  /** Enviar en lote: solo las aprobadas (enviar numera el recibo y le escribe al inquilino). */
  private async processBulkSend(ids: string[]) {
    return this.processBulk(ids, 'send', async (id) => {
      const row = await this.prisma.client.liquidacion.findFirst({ where: { id }, select: { status: true } });
      if (row && row.status !== LiquidacionStatus.Aprobada) {
        throw new ConflictException({
          error: 'BULK_INVALID_STATUS',
          message: 'Solo se envían en lote las liquidaciones aprobadas.',
        });
      }
      await this.transition(id, { status: LiquidacionStatus.Enviada });
    });
  }

  /** Recorre la selección: una fila que falla no corta las demás y vuelve con su código y motivo. */
  private async processBulk(ids: string[], action: 'approve' | 'send', run: (id: string) => Promise<void>) {
    const results: { id: string; ok: boolean; error?: string; message?: string }[] = [];
    for (const id of [...new Set(ids)]) {
      try {
        await run(id);
        results.push({ id, ok: true });
      } catch (error) {
        const body = (error as { getResponse?: () => unknown }).getResponse?.() as
          | { error?: string; message?: string }
          | undefined;
        results.push({
          id,
          ok: false,
          error: body?.error ?? 'UNEXPECTED_ERROR',
          message: body?.message ?? (error as Error).message,
        });
        this.logger.error(`Bulk ${action} failed for item`, { liquidacionId: id, error: (error as Error).message });
      }
    }
    const processed = results.filter((r) => r.ok).length;
    const failures = results
      .filter((r) => !r.ok)
      .map(({ id, error, message }) => ({ id, error: error!, message: message! }));
    this.logger.log(`Bulk ${action} completed`, { processed, failed: failures.length, total: results.length });
    return { processed, failed: failures.length, total: results.length, failures };
  }
}
