import { lockContract, runLocked } from '../contracts/contract-editable-fields';
import { billingEndDate, closedBillingEnd } from '../contracts/contract-end';
import {
  Injectable,
  Logger,
  OnModuleInit,
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { isLockConflict } from '../../common/errors/lock-errors';
import { generationConcurrency } from './generation-concurrency';
import { byCode } from '../../common/compare';
import { OLD_LATE_CHARGE_MONTH } from '../charges/old-rent-charge';
import { markLegacyPendingStale } from '../../common/legacy-review/legacy-pending-stale';
import { Prisma } from '@prisma/client';
import { softDeleteData } from '../../common/prisma/soft-delete';
import { PrismaService } from '../../common/prisma/prisma.service';
import { getParty, lessorsDateFor } from '../contracts/contract-parties';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import {
  propertyLabel,
  GenerateLiquidacionesSchema,
  CreateLiquidacionLineItemSchema,
  UpdateLiquidacionLineItemSchema,
  TransitionLiquidacionSchema,
  ConfirmRentLinesSchema,
  RecalculateDraftsSchema,
  SettleRentDifferenceSchema,
  ChargeRentDifferenceSchema,
  SettleCoveredRentDifferencesSchema,
  RentDifferenceReviewQuerySchema,
  MoveOutStatus,
  SYSTEM_ONLY_CHARGE_KINDS,
  PendingChargeStatus,
  PendingChargeKind,
  ChargeTarget,
  LineBeneficiary,
  Money,
  sumMoney,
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
  RentLineOrigin,
  isModuleLine,
} from '@realfy/shared';
import type {
  BuiltLine,
  BuiltLiquidation,
  LineItemInput,
  LiquidationBuilderInput,
  OperationalDefaults,
  PaymentInput,
} from '@realfy/shared';
import { PdfService } from './pdf.service';
import { OperationalDefaultsService } from '../tenants/operational-defaults.service';
import { AuditService } from '../../common/audit/audit.service';
import { auditJson } from '../cash/cash.errors';
import { ContractAdjustmentService, type LegacyPending } from '../index-data/contract-adjustment.service';
import type {
  AdjustmentApplied,
  AdjustmentAppliedEvent,
  AdjustmentSkipped,
} from '../index-data/contract-adjustment.service';
import { pickTermsAt, resolveRule } from '../contracts/contract-terms';
import { rentAtDate, rentChangeInMonth } from './rent-at';
import { scheduledPeriod } from './generation-window';
import {
  CONTRACT_CURRENCY_CHANGED,
  LINES_CHANGED_AFTER_APPROVAL,
  MANUAL_DISCOUNT,
  MANUAL_SOURCE,
  RENT_CHECK_FAILED,
  RENT_LINES_NOT_CONFORMING,
  failedRentCheckView,
  entryOf,
  expectedEntries,
  expectedHash,
  hasValidConfirmation,
  isApprovable,
  isGeneratedRentLine,
  isRentLine,
  linesHash,
  natureToKeep,
  netOf,
  rentCheckView,
  rentOriginOf,
  rentStateOf,
  totalOf,
  LINE_TYPE_CLASS,
} from './rent-lines';
import type { RentEntry, RentState } from './rent-lines';
import { rentDifferences } from './rent-differences';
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
import { dayParam } from '../../common/errors/error-params';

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

/** Lo que hace falta del contrato para armar su alquiler: locadores, reglas y ajustes aplicados. */
const RENT_CONTRACT_INCLUDE = {
  lessors: { include: { person: true } },
  termsVersions: { orderBy: { validFrom: 'asc' } },
  adjustments: { where: { appliedAt: { not: null } }, orderBy: { adjustmentDate: 'asc' } },
} as const;

/** El mismo contrato como estaba antes de un ajuste: sin él y con el alquiler anterior. */
function contractWithout(contract: any, adjustmentId: string): any {
  const adjustment = (contract?.adjustments ?? []).find((a: { id: string }) => a.id === adjustmentId);
  if (!adjustment) return null;
  return {
    ...contract,
    rentAmount: adjustment.previousAmount,
    adjustments: contract.adjustments.filter((a: { id: string }) => a.id !== adjustmentId),
  };
}

/** Lo que dispara un recálculo: un ajuste aplicado, o el mantenimiento. */
type RefreshTrigger =
  | { kind: 'adjustment'; adjustmentId: string; adjustmentDate: Date }
  | { kind: 'maintenance'; origin?: Record<string, string> }
  /** Un cambio del contrato que recalcula sus borradores dentro de su transacción (la entrega y deshacerla). */
  | { kind: 'operation'; operation: string };

/** Lo que el recálculo de un borrador quita y agrega, con el total antes y después. */
export interface RefreshPlan {
  id: string;
  contractId: string;
  period: string;
  removed: RentEntry[];
  added: RentEntry[];
  totalBefore: string;
  totalAfter: string;
}

/** El lugar de un renglón en el alquiler del mes: el alquiler, el primer mes diferido o la bonificación. */
function slotOf(line: { type: string; sourceType?: string | null; rentOrigin?: string | null }): RentLineOrigin {
  const origin = rentOriginOf(line);
  if (origin) return origin;
  return natureToKeep(line) === MANUAL_DISCOUNT ? RentLineOrigin.ContractDiscount : RentLineOrigin.Rent;
}

/** `refreshed`: rehizo los renglones; `adopted`: anotó la referencia de un borrador anterior sin tocarlo. */
type RefreshResult = 'refreshed' | 'unchanged' | 'adopted' | 'skipped';

/** Lo que guarda el proceso diario en `tenants.legacyReviewPending`, con los contratos que otro módulo marcó como viejos. */
type StoredLegacyPending = LegacyPending & { computedAt: string; staleContracts?: string[]; staleSince?: string };

/** Por qué el mantenimiento no trató un borrador. */
export type RefreshSkipReason = 'NOT_EDITABLE' | 'NOT_BILLED' | 'CURRENCY_MISMATCH';

const REFRESH_SKIP_DETAIL: Record<RefreshSkipReason, string> = {
  NOT_EDITABLE: 'ya no es un borrador ni está en revisión (cambió de estado o se eliminó mientras corría): no hay nada que recalcular',
  NOT_BILLED: 'el contrato ya no liquida ese mes (rescindido, vencido o fuera de su vigencia): se anula el borrador o se vuelve a generar a mano',
  CURRENCY_MISMATCH: 'el contrato cambió de moneda después de generar el borrador: se restablece, se confirma o se vuelve a generar a mano',
};

/** Un borrador que el mantenimiento no trató, con el motivo. */
export interface RefreshSkipped {
  id: string;
  contractId: string | null;
  period: string | null;
  reason: RefreshSkipReason;
  detail: string;
}

const skippedDraft = (id: string, reason: RefreshSkipReason, draft?: { contractId: string; period: Date } | null) => ({
  result: 'skipped' as const,
  skip: { id, contractId: draft?.contractId ?? null, period: draft ? periodKey(draft.period) : null, reason, detail: REFRESH_SKIP_DETAIL[reason] },
});

/** Estados en los que una liquidación todavía no se emitió (o ya no vale): su alquiler no cuenta como cobrado. */
const UNBILLED_STATUSES = new Set<string>([LiquidacionStatus.Borrador, LiquidacionStatus.Revision, LiquidacionStatus.Anulada]);

/** Una confirmación que deja de valer se borra junto con el cambio que la invalidó. */
const CLEARED_CONFIRMATION = {
  rentConfirmationHash: null,
  rentConfirmationReason: null,
  rentConfirmedById: null,
  rentConfirmedAt: null,
  rentConfirmationCollectsDifference: false,
};

/** Serie de numeración de las liquidaciones (una por inmobiliaria); el nombre `RECIBO_...` es histórico, no numera recibos. */
const RECEIPT_SERIES = 'RECIBO_LIQUIDACION';

/** Segundos que se sugiere esperar antes de reintentar un cobro que no entró por saturación. */
const PAYMENT_RETRY_AFTER_SECONDS = 2;

/**
 * El cobro no entró por saturación: la transacción venció (P2028), no hubo conexión libre en el pool (P2024) o la
 * base cortó la espera de un cerrojo. Reutiliza `isLockConflict`; a diferencia del resto de la API, un cobro responde
 * 503 `PAYMENT_BUSY` y no 409 `LOCK_CONFLICT`: no se registró nada y reintentar con la misma clave es seguro.
 */
function isPaymentBusy(error: unknown): boolean {
  const e = error as { code?: string; meta?: { code?: string } };
  return isLockConflict(error) || e.code === 'P2028' || e.code === 'P2024' || e.meta?.code === '40001';
}

function paymentBusy(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    error: 'PAYMENT_BUSY',
    retryAfterSeconds: PAYMENT_RETRY_AFTER_SECONDS,
    message: 'El sistema está registrando muchos cobros: no se registró este, reintentá en unos segundos.',
  });
}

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
  /** Meses aprobados antes del cambio que los ajustes de esta generación dejaron para revisar a mano. */
  legacyToReview?: { count: number; contracts: { contractId: string; periods: string[] }[] };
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
/** Cargos de diferencia que cuentan como cobrados: pendientes, cobrados por adelantado o imputados (en una liquidación o en el egreso). */
const CHARGED_STATUSES = new Set<string>([PendingChargeStatus.Pendiente, PendingChargeStatus.CobradoAnticipado, PendingChargeStatus.Imputado]);

const appliedBy = (a: { appliedAt: Date | null }, at: Date | null) => !at || (!!a.appliedAt && new Date(a.appliedAt).getTime() <= at.getTime());

/**
 * La corrección que rige un mes: el definitivo cuyo provisorio es el último cambio de alquiler hasta
 * ese mes. Cambian el alquiler los ajustes aplicados (no los definitivos) y los convenios que lo
 * fijan; un convenio del mismo mes que el provisorio lo pisa. Vistos como se aprobó el mes: un ajuste
 * o un convenio cargados después de aprobarlo no le cambian la corrección (sí un provisorio que ya
 * tiene su definitivo). Sin liquidación aprobada, se mira todo. Null si ningún definitivo rige el mes.
 */
export function coveringFinal(adjustments: any[], terms: any[], period: Date, approvedAt: Date | null, retro = true) {
  const finalOf = new Map<string, any>(adjustments.filter((a) => a.trueUpOfId).map((a) => [a.trueUpOfId as string, a]));
  let latest: { at: number; rank: number; adjustment?: any } | null = null;
  const consider = (at: number, rank: number, adjustment?: any) => {
    if (!latest || at > latest.at || (at === latest.at && rank >= latest.rank)) latest = { at, rank, adjustment };
  };
  for (const a of adjustments) {
    if (a.trueUpOfId) continue;
    const at = monthOf(new Date(a.adjustmentDate)).getTime();
    if (at > period.getTime()) continue;
    // Con cobro retroactivo, un provisorio corregido cuenta aunque se haya aplicado después de aprobar
    // el mes (su cargo tardío ya lo cobró); sin él, ese provisorio no le toca al mes.
    const corrected = retro && a.isProvisional && finalOf.has(a.id);
    if (!corrected && !appliedBy(a, approvedAt)) continue;
    consider(at, 0, a);
  }
  for (const t of terms) {
    if (t.rentOverride == null) continue;
    const at = monthOf(new Date(t.validFrom)).getTime();
    if (at > period.getTime()) continue;
    if (approvedAt && new Date(t.createdAt).getTime() > approvedAt.getTime()) continue;
    consider(at, 1);
  }
  const found = latest as { adjustment?: any } | null;
  const provisional = found?.adjustment;
  if (!provisional?.isProvisional) return null;
  const final = finalOf.get(provisional.id);
  return final ? { final, provisional } : null;
}


interface OldItem {
  kind: 'line' | 'charge';
  id: string;
  /** La liquidación donde está el renglón (o null para un cargo). */
  liquidacionId: string | null;
  /** `YYYY-MM` de esa liquidación. */
  documentPeriod: string | null;
  description: string;
  amount: string;
  status?: string;
}

/**
 * Lo cobrado por el mecanismo anterior (renglones de corrección y cargos de ajuste tardío sin mes),
 * atribuido al mes que le corresponde cuando se puede saber:
 * - el renglón de una corrección, a los meses entre la fecha del ajuste y el mes anterior al de su
 *   liquidación (no anulada), a razón de definitivo − provisorio por mes, si el importe coincide con
 *   esa cuenta;
 * - el cargo tardío, al mes que dice su descripción.
 * Lo demás queda como «posible» desde el mes de su ajuste: se muestra y no se descuenta.
 */
function attributeOldCorrections(adjustments: any[], lines: any[], charges: any[]) {
  const byId = new Map<string, any>(adjustments.map((a) => [a.id, a]));
  const attributed = new Map<string, (Omit<OldItem, 'amount'> & { amount: Money })[]>();
  const possible: (OldItem & { from: string | null })[] = [];
  const add = (period: string, item: Omit<OldItem, 'amount'> & { amount: Money }) => attributed.set(period, [...(attributed.get(period) ?? []), item]);
  for (const l of lines) {
    if (l.forPeriod) continue;
    const signed = new Money(String(l.amount)).times(l.type === LineItemType.Descuento ? -1 : 1);
    const item: OldItem = {
      kind: 'line',
      id: l.id,
      liquidacionId: l.liquidacion.id,
      documentPeriod: periodKey(l.liquidacion.period),
      description: l.description,
      amount: signed.toFixed(2),
    };
    const final = byId.get(l.sourceId);
    const provisional = final?.trueUpOfId ? byId.get(final.trueUpOfId) : null;
    const months: string[] = [];
    if (final && provisional) {
      for (let p = monthOf(new Date(final.adjustmentDate)); p.getTime() < new Date(l.liquidacion.period).getTime(); p = addMonthsClamped(p, 1)) months.push(periodKey(p));
    }
    const perMonth = final && provisional ? new Money(final.newAmount.toString()).minus(provisional.newAmount.toString()) : null;
    if (perMonth && months.length > 0 && perMonth.times(months.length).toFixed(2) === signed.toFixed(2)) {
      for (const m of months) add(m, { ...item, amount: perMonth });
    } else {
      possible.push({ ...item, from: final ? periodKey(monthOf(new Date(final.adjustmentDate))) : null });
    }
  }
  for (const c of charges) {
    if (c.forPeriod || !CHARGED_STATUSES.has(c.status)) continue;
    const item: OldItem = { kind: 'charge', id: c.id, liquidacionId: null, documentPeriod: null, description: c.description, amount: new Money(String(c.amount)).toFixed(2), status: c.status };
    const month = OLD_LATE_CHARGE_MONTH.exec(c.description ?? '')?.[1];
    if (month) add(month, { ...item, amount: new Money(String(c.amount)) });
    else {
      const adjustment = byId.get(c.sourceId);
      possible.push({ ...item, from: adjustment ? periodKey(monthOf(new Date(adjustment.adjustmentDate))) : null });
    }
  }
  return { attributed, possible };
}

/**
 * Los contratos que la generación de un mes liquida: no borradores, ya empezados, y activos o con un
 * fin real desde ese mes (un contrato que terminó liquida hasta su fin). La prueba del mantenimiento
 * usa el mismo filtro.
 */
export function generatedContracts(period: Date, monthEnd: Date) {
  return {
    status: { not: ContractStatus.Borrador },
    startDate: { lte: monthEnd },
    OR: [
      { isActive: true, status: ContractStatus.Activo },
      { isActive: true, actualEndDate: { gte: period } },
      // Con la entrega registrada el contrato queda Vencido e inactivo, pero su último mes se liquida hasta la entrega.
      { status: ContractStatus.Vencido, actualEndDate: { gte: period } },
      // Lo mismo un rescindido: su último mes se liquida hasta la rescisión (el armado lo topea con `billingEndDate`).
      { status: ContractStatus.Rescindido, actualEndDate: { gte: period } },
    ],
  };
}

/**
 * El contrato como estaba al aprobar un mes ya emitido, en cuanto a su fin: una entrega o una rescisión
 * registrada DESPUÉS de aprobarlo (fin dentro de ese mes y el contrato cerrado después) no lo prorratea,
 * porque ese mes salió por el mes entero y la entrega lo deja como estaba; así la cuenta mide solo la
 * diferencia del índice. Con la entrega registrada antes de aprobarlo, el mes salió prorrateado y se
 * compara prorrateado con esa misma fecha.
 */
function endAsApproved(contract: any, period: Date, approvedAt: Date | null) {
  // El fin que se factura: también el de una rescisión (la de antes, topeada en el día de su cierre).
  const end = contract ? billingEndDate(contract) : null;
  const closed = contract?.closedAt ? new Date(contract.closedAt) : null;
  if (!approvedAt || !end || !closed) return contract;
  if (monthOf(end).getTime() !== period.getTime() || closed.getTime() <= approvedAt.getTime()) return contract;
  const full = new Date(Date.UTC(period.getUTCFullYear(), period.getUTCMonth() + 1, 0));
  // Con la fecha de rescisión en el mismo día, el tope de un rescindido de antes no vuelve a cortar el mes.
  return { ...contract, actualEndDate: full, ...(contract.status === ContractStatus.Rescindido ? { terminationDate: full } : {}) };
}

/**
 * Los ajustes de un mes como se aprobó: los aplicados hasta entonces y la cadena de su tramo (el
 * provisorio que lo cubría y su definitivo). Un provisorio aplicado después de aprobarlo no entra.
 */
function adjustmentsAsApproved(adjustments: any[], approvedAt: Date | null, chain: { final: any; provisional: any }) {
  return adjustments.filter((a) => a.id === chain.final.id || a.id === chain.provisional.id || appliedBy(a, approvedAt));
}

/** Las versiones de reglas con que se aprobó un mes (un convenio posterior no cuenta), o todas si no hay. */
function termsAsOf(terms: any[], approvedAt: Date | null, period: Date) {
  if (!approvedAt) return terms;
  const asOf = terms.filter((t) => new Date(t.createdAt).getTime() <= approvedAt.getTime());
  return asOf.length > 0 && pickTermsAt<any>(asOf, period) ? asOf : terms;
}

/** Un elemento que falló en un proceso por lotes: su código (o mensaje) y los datos del error para traducirlo. */
export interface BatchFailure {
  id: string;
  error: string;
  params?: unknown;
  detail?: unknown;
}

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
      // El cobro de la diferencia de lo emitido corre aunque falle el recálculo de algún borrador.
      try {
        await this.refreshDraftsAfterAdjustment(event);
      } finally {
        try {
          await this.chargeLateAdjustment(event);
        } finally {
          // Un ajuste aplicado tarde puede dejar meses anteriores al cambio para revisar: el conteo guardado
          // de ese contrato queda viejo hasta que se vuelva a contar (lo hace la próxima lectura).
          await markLegacyPendingStale(this.prisma.baseClient, event.tenantId, event.contractId).catch((err: Error) =>
            this.logger.error('Could not mark the stored months left to review as stale', err.stack),
          );
        }
      }
    });
    this.adjustments.useRentDifferences((contractId, upTo) => this.rentDifferenceReport(contractId, upTo));
    this.adjustments.useLegacyReview((contractId) => this.rentDifferenceReview(contractId));
    this.adjustments.useLegacyPending(() => this.refreshLegacyPending());
  }

  /** Deja constancia de los borradores o liquidaciones que un proceso no pudo tratar (los demás siguieron). */
  private async recordFailures(operation: string, tenantId: string, entityId: string | null, failed: BatchFailure[]) {
    if (failed.length === 0) return;
    this.logger.error(`${operation}: some items failed`, { failed });
    await this.audit.record(this.prisma.client as any, {
      action: 'UPDATE',
      entity: 'Liquidacion',
      entityId,
      tenantId,
      metadata: { operation, failed },
    });
  }

  /** El código (o el mensaje) con que falló un elemento de un proceso por lotes, con los datos (`params`) y el detalle que trae el error. */
  private failureOf(id: string, error: unknown): BatchFailure {
    const body = (error as { getResponse?: () => unknown }).getResponse?.() as { error?: string; params?: unknown; detail?: unknown } | undefined;
    return {
      id,
      error: body?.error ?? (error as Error).message,
      ...(body?.params === undefined ? {} : { params: body.params }),
      ...(body?.detail === undefined ? {} : { detail: body.detail }),
    };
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
  async generateForPeriod(
    year: number,
    month: number,
    onProgress?: (processed: number, total: number) => void,
  ): Promise<GenerationSummary> {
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
      where: generatedContracts(period, monthEnd),
      include: GENERATION_INCLUDE,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    // El avance que ve quien pidió la generación (la corrida en segundo plano); un fallo al informarlo no la detiene.
    let processed = 0;
    const reportProgress = () => {
      try {
        onProgress?.(processed, contracts.length);
      } catch (error) {
        this.logger.warn('Could not report the generation progress', { error: (error as Error).message });
      }
    };
    reportProgress();

    // Los que ya tienen su liquidación del mes se saltean con una sola consulta, sin leer nada más.
    const existingRows = await this.prisma.client.liquidacion.findMany({
      where: { period, contractId: { in: contracts.map((c: any) => c.id) } },
      select: { id: true, contractId: true },
    });
    const existingByContract = new Map<string, string>(existingRows.map((r: any) => [r.contractId, r.id]));

    // Cada contrato se liquida en su transacción y con su cerrojo: se procesan de a pocos a la vez y el
    // resultado conserva el orden de los contratos.
    const results: GenerationResult[] = new Array(contracts.length);
    let next = 0;
    const worker = async () => {
      while (next < contracts.length) {
        const index = next++;
        const contract = contracts[index];
        const existingId = existingByContract.get(contract.id);
        if (existingId) {
          results[index] = { contractId: contract.id, status: 'skipped', reason: 'EXISTS', liquidacionId: existingId };
          processed++;
          reportProgress();
          continue;
        }
        try {
          results[index] = await this.generateForContract(tenantId, contract, period, defaults);
        } catch (error) {
          results[index] = {
            contractId: contract.id,
            property: contract.property?.title ?? null,
            status: 'failed',
            reason: (error as Error).message,
          };
          this.logger.error('Liquidación generation failed for contract', {
            tenantId,
            contractId: contract.id,
            error: (error as Error).message,
          });
        }
        processed++;
        reportProgress();
      }
    };
    await Promise.all(Array.from({ length: Math.min(generationConcurrency(), contracts.length) }, worker));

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
      // Los meses anteriores al cambio que los ajustes de esta generación tocan no se cobran solos.
      legacyToReview: await this.adjustments.legacyLeftToReview(adjustmentRun.applied),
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

    const parts = { ...rentPart, pendingCharges, serviceAllocations, penalties: penaltyBilling.lines };
    const preview = buildLiquidation({ ...parts, trueUps: [] });

    if (preview.skipped) {
      const notBilled = preview.skipped === 'ChargedAtSigning' || preview.skipped === 'DeferredToNextPeriod';
      return {
        contractId: contract.id,
        status: notBilled ? 'not_billed' : 'out_of_range',
        reason: preview.skipped,
      };
    }

    const warningDetails = await this.generationWarnings(contract, period, String(rentPart.rent.monthlyAmount));

    try {
      const created = await runLocked(this.prisma, async (tx: any) => {
        // El contrato se bloquea primero y se relee: una entrega o una rescisión que ganó el bloqueo se respeta.
        const locked = await lockContract(tx, tenantId, contract.id);
        if (
          !locked ||
          [ContractStatus.Renovado, ContractStatus.Archivado].includes(locked.status) ||
          (locked.status === ContractStatus.Rescindido && !locked.actualEndDate) ||
          (billingEndDate(locked) && billingEndDate(locked)!.getTime() < period.getTime())
        ) {
          return null;
        }
        // Si el fin real o el estado cambiaron entre la lectura y el bloqueo (una entrega o una prórroga que ganó),
        // lo armado arriba (prorrateo, alquiler) ya no vale: se vuelve a leer el contrato y se arma de nuevo.
        const endOf = (c: { actualEndDate?: Date | null }) => c.actualEndDate?.getTime() ?? null;
        if (reread && (locked.status !== contract.status || endOf(locked) !== endOf(contract))) return 'stale' as const;
        // Con el contrato bloqueado: las diferencias de meses anteriores (corrección de un provisorio)
        // se cuentan y se escriben adentro, así dos generaciones simultáneas del mismo contrato no
        // cobran dos veces la misma, y un saldo no se cruza con el cobro.
        const trueUps = await this.rentDifferenceLines(contract, period, defaults, tx);
        const built = buildLiquidation({ ...parts, trueUps });
        if (built.skipped) throw new Error(`La liquidación de ${periodKey(period)} dejó de corresponder mientras se generaba`);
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
          // Lo que corresponde por contrato con lo que se armó: el recálculo tras un ajuste lo compara.
          expectedRentHash: expectedHash(expectedEntries(built.lines, period, contract.rentCurrency)),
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
              rentOrigin: l.rentOrigin,
              forPeriod: l.forPeriod,
            })),
          },
        },
        });
        // Las partes de boletas: cada una se factura una sola vez.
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
    db: any = this.prisma.client,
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
      const billed = await db.liquidacion.findFirst({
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
        // El fin que se factura (en un rescindido de antes, topeado en el día de su cierre).
        actualEndDate: billingEndDate(contract),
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
    const rentChecks = await this.rentChecksFor(items);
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
        rentCheck: rentChecks[i],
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
    const [rentCheck] = await this.rentChecksFor([liquidacion]);
    const payments = liquidacion.payments ?? [];
    return {
      ...liquidacion,
      warnings,
      rentCheck,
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

  /**
   * Alta, edición y quita de renglones: cada una en una transacción con la fila de la liquidación
   * bloqueada y el estado comprobado adentro, así un cambio y una aprobación simultáneos se
   * ordenan y ningún renglón entra a una liquidación que ya no es editable.
   */
  async addLineItem(liquidacionId: string, data: unknown) {
    const validated: any = parseOrThrow(CreateLiquidacionLineItemSchema, data, 'Invalid line item data');
    const tenantId = this.tenantContext.getTenantId()!;

    // El renglón y los totales van juntos, con la fila bloqueada: una transición simultánea
    // espera, y un fallo no deja totales viejos (DEF-266).
    const lineItem = await this.prisma.client.$transaction(async (tx: any) => {
      const liquidacion = await this.lockEditable(tx, tenantId, liquidacionId);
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
          // Un alquiler o una bonificación cargados a mano siguen contando como tales aunque después se les cambie el tipo.
          rentOrigin: natureToKeep({ type: validated.type, sourceType: MANUAL_SOURCE }),
        },
      });
      await this.afterLinesChanged(tx, liquidacionId);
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
      const current = await this.lockLineItem(tx, tenantId, lineItemId, liquidacionId);
      // Lo que aporta otro módulo (una boleta, un punitorio, un cargo, una diferencia de alquiler) se
      // calcula allá: no se cambia de tipo ni de importe acá. Se puede quitar, y eso libera su origen.
      const retyped = validated.type !== undefined && validated.type !== current.type;
      const reamounted = validated.amount !== undefined && !new Money(String(validated.amount)).eq(String(current.amount));
      if (isModuleLine(current) && (retyped || reamounted)) {
        throw new ConflictException({
          error: 'LINE_ITEM_FROM_OTHER_MODULE',
          message: 'Este renglón lo trae otro módulo (una boleta, un punitorio, un cargo o una corrección): no se cambia su tipo ni su importe acá. Quitalo y corregilo donde se originó.',
          lineItemId,
          sourceType: current.sourceType,
        });
      }

      // Si cambia el tipo y no se indica el destino ni la comisión, rigen los del tipo nuevo.
      const patch = { ...validated };
      if (validated.type && validated.type !== current.type) {
        patch.commissionable ??= defaultCommissionable(validated.type);
        patch.beneficiary ??= defaultBeneficiary(validated.type);
      }
      // Un renglón que cuenta como alquiler o bonificación conserva esa naturaleza al editarse: sigue
      // en la comparación con el contrato aunque se le cambie el tipo o el importe. Uno que salió del
      // alquiler pasa además a editado a mano: el recálculo tras un ajuste ya no lo reemplaza.
      const edits =
        validated.amount !== undefined || validated.description !== undefined || validated.type !== undefined;
      // La naturaleza se evalúa sobre el renglón tal como queda: uno que pasa a ser alquiler entra.
      const nature = edits ? (natureToKeep(current) ?? natureToKeep({ ...current, ...patch })) : null;
      if (nature) patch.rentOrigin = nature;
      if (edits && rentOriginOf(current)) {
        patch.sourceType = MANUAL_SOURCE;
        patch.sourceId = null;
      }

      await tx.liquidacionLineItem.update({ where: { id: lineItemId }, data: patch });
      await this.afterLinesChanged(tx, current.liquidacionId);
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
    // Todo se lee dentro de la transacción, con la fila bloqueada: lo que queda en la auditoría es lo que se borró.
    const liquidacionId = await this.prisma.client.$transaction(async (tx: any) => {
      const lineItem = await this.lockLineItem(tx, tenantId, lineItemId, ofLiquidacionId);
      const cascaded = await this.detachLineItem(tx, lineItem);
      await this.audit.record(tx, {
        action: 'DELETE',
        entity: 'LiquidacionLineItem',
        entityId: lineItemId,
        before: auditJson(lineItem),
        metadata: {
          operation: 'liquidacion.line-item.remove',
          parent: { entity: 'Liquidacion', id: lineItem.liquidacionId },
          released:
            lineItem.sourceId && lineItem.sourceType !== MANUAL_SOURCE
              ? { sourceType: lineItem.sourceType, sourceId: lineItem.sourceId }
              : null,
          cascadedLineItems: auditJson(cascaded),
        },
      });
      // Los totales (y la marca del alquiler) se recalculan antes del commit: la baja y lo nuevo van juntos.
      await this.afterLinesChanged(tx, lineItem.liquidacionId);
      return lineItem.liquidacionId as string;
    });

    this.logger.log('Line item removed', {
      lineItemId,
      liquidacionId,
    });

    return this.findOne(liquidacionId);
  }

  /**
   * Quita un renglón y devuelve a pendiente lo que había tomado (punitorios, cargos, partes de
   * boletas con su diferencia por descuento). Devuelve los renglones que salieron en cascada. Una
   * corrección de un ajuste provisorio no toma nada: al quitarla, su mes vuelve a quedar pendiente
   * porque deja de estar cobrado. Corre en la transacción de quien lo llama.
   */
  private async detachLineItem(tx: any, lineItem: any): Promise<unknown[]> {
    // deleteMany: un renglón que ya salió en cascada con otro (la diferencia de una boleta) no hace fallar la quita.
    await tx.liquidacionLineItem.deleteMany({ where: { id: lineItem.id, liquidacionId: lineItem.liquidacionId } });
    const cascaded: unknown[] = [];
    if (lineItem.type === LineItemType.Multa && lineItem.sourceType === 'Penalty' && lineItem.sourceId) {
      // Los punitorios de ese renglón vuelven a quedar pendientes para la próxima liquidación.
      await this.penalties.release(tx, lineItem.liquidacionId, lineItem.sourceId);
    }
    if (lineItem.sourceType === 'PendingCharge' && lineItem.sourceId) {
      await this.charges.releaseFromLiquidation(tx, { ids: [lineItem.sourceId] });
    }
    if (lineItem.sourceType === 'ServiceBillAllocation' && lineItem.sourceId) {
      await this.serviceBills.release(tx, { ids: [lineItem.sourceId] });
      // El renglón de la diferencia por descuento anual de esa parte sale junto con el principal.
      const surplusWhere = {
        liquidacionId: lineItem.liquidacionId,
        sourceType: 'ServiceBillAllocationSurplus',
        sourceId: lineItem.sourceId,
      };
      cascaded.push(...(await tx.liquidacionLineItem.findMany({ where: surplusWhere })));
      await tx.liquidacionLineItem.deleteMany({ where: surplusWhere });
    }
    return cascaded;
  }

  /**
   * Busca el renglón (de la liquidación de la URL, si viene), bloquea su liquidación, comprueba que
   * siga editable y lo vuelve a leer con la fila bloqueada: dos pedidos simultáneos sobre el mismo
   * renglón dan 404 y no un 500, y lo que se cambia es lo que hay ahora.
   */
  private async lockLineItem(tx: any, tenantId: string, lineItemId: string, ofLiquidacionId?: string) {
    const notFound = () =>
      new NotFoundException({ error: 'LINE_ITEM_NOT_FOUND', message: 'Ese renglón ya no existe.' });
    const found = await tx.liquidacionLineItem.findFirst({
      where: { id: lineItemId, ...(ofLiquidacionId ? { liquidacionId: ofLiquidacionId } : {}) },
    });
    if (!found) throw notFound();
    await this.lockEditable(tx, tenantId, found.liquidacionId);
    const current = await tx.liquidacionLineItem.findFirst({ where: { id: lineItemId } });
    if (!current) throw notFound();
    return current;
  }

  // ─── Alquiler frente al contrato ────────────────────

  /**
   * «Restablecer lo calculado»: reemplaza los renglones de alquiler y bonificación del borrador por
   * los que corresponden hoy por contrato y conserva los demás (cargos, servicios, punitorios,
   * correcciones). Con la fila bloqueada y auditado con lo que había y lo que quedó.
   */
  async restoreRentLines(liquidacionId: string) {
    await this.prisma.client.$transaction(async (tx: any) => {
      const liquidacion = await this.lockEditable(tx, this.tenantContext.getTenantId()!, liquidacionId);
      const { lines, state, built, contract } = await this.rentStateIn(tx, liquidacion);
      this.assertSameCurrency(liquidacion, contract, state);
      if (state.comparison.conforming) {
        throw new ConflictException({
          error: 'RENT_LINES_CONFORM',
          message: 'El alquiler y las bonificaciones del borrador ya son los que corresponden por contrato.',
        });
      }
      const removed = lines.filter(isRentLine);
      for (const line of removed) await this.detachLineItem(tx, line);
      const kept = await tx.liquidacionLineItem.findMany({ where: { liquidacionId }, orderBy: { sortOrder: 'asc' } });
      const added = await this.writeExpectedLines(tx, liquidacion, built, state.expected, kept);
      const totals = await this.recalculateTotals(liquidacionId, tx);
      await tx.liquidacion.update({ where: { id: liquidacionId }, data: CLEARED_CONFIRMATION });
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Liquidacion',
        entityId: liquidacionId,
        before: { total: liquidacion.total.toString(), lineItems: auditJson(removed) },
        after: { total: totals.total.toString(), lineItems: auditJson(added) },
        metadata: {
          operation: 'liquidacion.rent-lines.restore',
          period: periodKey(liquidacion.period),
          surplus: state.comparison.surplus,
          missing: state.comparison.missing,
        },
      });
    });
    this.logger.log('Rent line items restored', { liquidacionId, userId: this.tenantContext.getUserId() });
    return this.findOne(liquidacionId);
  }

  /**
   * «Confirmar estos importes»: deja constancia de que una persona vio que el alquiler o las
   * bonificaciones del borrador no son los del contrato y los aceptó, con su motivo. La
   * confirmación queda atada a la huella del estado que esa persona vio (`fingerprint`, la del
   * detalle): si el borrador o lo que corresponde por contrato cambian, deja de valer sola.
   */
  async confirmRentLines(liquidacionId: string, data: unknown) {
    const validated: { reason: string; fingerprint: string; collectDifference: boolean } = parseOrThrow(
      ConfirmRentLinesSchema,
      data,
      'Invalid confirmation',
    );
    await this.prisma.client.$transaction(async (tx: any) => {
      const liquidacion = await this.lockConfirmable(tx, this.tenantContext.getTenantId()!, liquidacionId);
      const { state, contract } = await this.rentStateIn(tx, liquidacion);
      this.assertSameCurrency(liquidacion, contract, state);
      if (state.comparison.conforming) {
        throw new ConflictException({
          error: 'RENT_LINES_CONFORM',
          message: 'El alquiler y las bonificaciones del borrador ya son los que corresponden por contrato: no hay nada que confirmar.',
        });
      }
      if (validated.fingerprint !== state.fingerprint) {
        throw new ConflictException({
          error: 'RENT_LINES_CHANGED',
          message: 'El borrador cambió desde que lo abriste. Revisá la diferencia de nuevo antes de confirmarla.',
          ...this.rentConflictDetail(liquidacionId, state),
        });
      }
      // «Cobrar la diferencia con el definitivo en la próxima liquidación» solo vale para un provisorio
      // ya corregido; sin marcarla, el importe confirmado es la decisión sobre ese mes.
      if (validated.collectDifference && !state.provisionalCorrection) {
        throw new BadRequestException({
          error: 'COLLECT_DIFFERENCE_NOT_APPLICABLE',
          message: 'Cobrar la diferencia con el definitivo solo se elige al confirmar un ajuste provisorio ya corregido.',
        });
      }
      const confirmedAt = new Date();
      await tx.liquidacion.update({
        where: { id: liquidacionId },
        data: {
          rentConfirmationHash: state.fingerprint,
          rentConfirmationReason: validated.reason,
          rentConfirmedById: this.tenantContext.getUserId() ?? null,
          rentConfirmedAt: confirmedAt,
          rentConfirmationCollectsDifference: validated.collectDifference,
        },
      });
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Liquidacion',
        entityId: liquidacionId,
        after: { rentConfirmationReason: validated.reason, rentConfirmedAt: confirmedAt.toISOString() },
        metadata: {
          operation: 'liquidacion.rent-lines.confirm',
          period: periodKey(liquidacion.period),
          fingerprint: state.fingerprint,
          status: liquidacion.status,
          provisionalCorrection: state.provisionalCorrection,
          collectDifference: validated.collectDifference,
          expected: state.expected,
          actual: state.actual,
          surplus: state.comparison.surplus,
          missing: state.comparison.missing,
          total: { current: state.currentTotal, restored: state.restoredTotal },
        },
      });
    });
    this.logger.log('Rent line items confirmed', { liquidacionId, userId: this.tenantContext.getUserId() });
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
    const liquidacion = await tx.liquidacion.findFirst({ where: { id }, include: { lineItems: { orderBy: { sortOrder: 'asc' } } } });
    if (!liquidacion) {
      throw new NotFoundException({
        error: 'LIQUIDACION_NOT_FOUND',
        message: 'La liquidación ya no existe.',
      });
    }
    const fromStatus = liquidacion.status as LiquidacionStatus;
    assertTransition(liquidacionMachine, fromStatus, toStatus);
    await this.assertWithinContractEnd(tx, id, toStatus);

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

    // El alquiler frente al contrato, sobre los renglones leídos con la fila bloqueada: un alta, una
    // edición o un recálculo en curso terminan antes, y lo que se aprueba es lo que se comprobó. Al
    // aprobar deja la huella de los renglones; al enviar, compara contra ella.
    Object.assign(updateData, await this.assertRentLinesForTransition(tx, liquidacion, toStatus));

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
          error: 'CLOSE_WITHOUT_PAYMENT_HAS_CHARGES', params: { agencyMoney: String(charges.agency), enteMoney: String(charges.ente), currency: 'ARS' },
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

  private async loadPenaltyContext(tenantId: string, liquidacionId: string, validated: any, paidDay: Date) {
    const head = await this.prisma.client.liquidacion.findFirst({
      where: { id: liquidacionId },
      select: { contractId: true, dueDate: true },
    });
    return head && (validated.settlePenalties || paidDay.getTime() > head.dueDate.getTime())
      ? this.penalties.loadContext(tenantId, head.contractId, paidDay)
      : null;
  }

  async registerPayment(liquidacionId: string, data: unknown) {
    const validated: any = parseOrThrow(CreatePaymentSchema, data, 'Invalid payment data');
    const tenantId = this.tenantContext.getTenantId()!;
    // El cobro es de un día de Argentina (DEF-278): una fecha con hora se pasa a su día local.
    validated.paidAt = paymentDayOf(validated.paidAt);

    // La regla de punitorios se resuelve antes de bloquear la fila: pago tardío o cobro con punitorios.
    const paidDay = parseDay(new Date(validated.paidAt).toISOString().slice(0, 10));
    // Con el pool sin conexión libre (P2024) estas lecturas fallan antes de registrar nada: 503, no 500.
    const penaltyCtx = await this.loadPenaltyContext(tenantId, liquidacionId, validated, paidDay).catch(
      (error: unknown) => {
        if (isPaymentBusy(error)) throw paymentBusy();
        throw error;
      },
    );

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
        // Con la base saturada la transacción vence o la base corta la espera: nunca un 500, el
        // cobro no se registró y reintentar es seguro (la clave del formulario evita duplicarlo).
        if (isPaymentBusy(error)) {
          this.logger.warn('Payment transaction busy', { liquidacionId, code: (error as { code?: string }).code });
          throw paymentBusy();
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
      Prisma.sql`-- incluye eliminados: bloqueo por id; quien lo toma vuelve a leer la liquidación con el filtro.
      SELECT id FROM liquidaciones WHERE id = ${liquidacionId} AND "tenantId" = ${tenantId} FOR UPDATE`,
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
        error: 'PAYMENT_EXCEEDS_BALANCE', params: { balanceMoney: balanceBefore.toFixed(2), currency: 'ARS' },
        message: `El importe supera el saldo pendiente ($ ${formatMoneyAR(balanceBefore.toFixed(2))}).`,
        remainingBalance: balanceBefore.toFixed(2),
      });
    }

    // Con `RentaPrimero` (por defecto) el pago tiene que cubrir todo; con `PunitorioPrimero` puede
    // ser parcial y cubre primero el punitorio.
    const penaltyFirst = penaltyCtx?.rule.partialPaymentAllocation === 'PunitorioPrimero';
    if (penaltySettled && !penaltyFirst && !new Decimal(validated.amount).eq(balanceBefore)) {
      throw new BadRequestException({
        error: 'PAYOFF_REQUIRES_FULL_AMOUNT', params: { balanceMoney: balanceBefore.toFixed(2), currency: 'ARS' },
        message: `Un cobro que incluye punitorios tiene que cubrir el total ($ ${formatMoneyAR(balanceBefore.toFixed(2))}).`,
        expectedAmount: balanceBefore.toFixed(2),
      });
    }

    if (validated.externalRef) {
      const duplicate = await tx.payment.findFirst({ where: { externalRef: validated.externalRef }, select: { id: true } });
      if (duplicate) {
        throw new ConflictException({
          error: 'PAYMENT_EXTERNAL_REF_EXISTS', params: { ref: validated.externalRef },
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
      const settledOn = liquidacion.payments
        .map((p: { paidAt: Date }) => p.paidAt)
        .reduce((latest: Date, date: Date) => (date > latest ? date : latest), created.paidAt);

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

    // Un borrador (o una liquidación en revisión) se elimina de forma lógica (ADR-0020); el resto se anula.
    if (
      status === LiquidacionStatus.Borrador ||
      status === LiquidacionStatus.Revision
    ) {
      const tenantId = this.tenantContext.getTenantId()!;
      // Las partes de boletas que traía vuelven a quedar pendientes para la próxima.
      await this.prisma.client.$transaction(async (tx: any) => {
        await this.lockLiquidacion(tx, tenantId, id);
        // Lo que se elimina se lee en la transacción, ya bloqueada: el estado no cambió desde la primera lectura.
        const draft = await tx.liquidacion.findFirst({ where: { id } });
        if (!draft) {
          throw new NotFoundException({
            error: 'LIQUIDACION_NOT_FOUND',
            message: 'La liquidación ya no existe.',
          });
        }
        if (draft.status !== LiquidacionStatus.Borrador && draft.status !== LiquidacionStatus.Revision) {
          throw new ConflictException({
            error: 'LIQUIDACION_NOT_DRAFT',
            message: 'La liquidación ya no es un borrador: no se puede eliminar, solo anular.',
          });
        }
        // Un borrador con pagos o punitorios no se elimina: quedarían sin su liquidación.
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
        const lineItems = await tx.liquidacionLineItem.findMany({
          where: { liquidacionId: id },
          orderBy: { sortOrder: 'asc' },
        });
        await this.releaseSources(tx, id, 'deleted', draft.status as LiquidacionStatus);
        // La fila y sus renglones quedan con la marca: no cuentan en ningún listado ni total y el mes se puede generar de nuevo.
        await tx.liquidacion.update({ where: { id }, data: softDeleteData(this.tenantContext.getUserId()) });
        await this.audit.record(tx, {
          action: 'DELETE',
          entity: 'Liquidacion',
          entityId: id,
          before: { ...(auditJson(draft) as object), lineItems: auditJson(lineItems) },
          metadata: { operation: 'liquidacion.draft.remove', fromStatus: draft.status },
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
      error: 'LIQUIDACION_HAS_ACTIVE_PAYMENTS', params: { count: active.length },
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

  // ─── Diferencias de alquiler de un ajuste provisorio ─

  /**
   * El bloqueo del contrato de siempre (`lockContract`, primer paso de la transacción, con su tiempo
   * de espera y `CONTRACT_BUSY`), para las decisiones sobre la diferencia de un mes (saldar, deshacer
   * el saldo, convertirla en un cargo): no se cruzan con una generación ni entre ellas. Después, si
   * hace falta, la liquidación: el orden es siempre contrato y después liquidación.
   */
  private async lockContractOrFail(tx: any, tenantId: string, contractId: string) {
    if (!(await lockContract(tx, tenantId, contractId))) {
      throw new NotFoundException({ error: 'CONTRACT_NOT_FOUND', message: 'El contrato ya no existe.' });
    }
  }

  /**
   * La cuenta, mes por mes, de la corrección de los ajustes provisorios del contrato, para los meses
   * anteriores a `upTo`. Cada definitivo (`trueUpOfId`) cubre solo los meses entre la fecha de su
   * ajuste y el siguiente cambio de alquiler: otro ajuste aplicado (no un definitivo) o un convenio
   * que fija el alquiler; tampoco opina sobre un mes que el contrato no factura. Por cada mes: lo que
   * corresponde hoy por el definitivo (con las reglas vigentes al aprobarlo: un convenio posterior no
   * genera diferencias por esta vía), la base con que se aprobó, lo ya cobrado como diferencia de ese
   * mes y si se dio por saldado. Sin cobro retroactivo de lo emitido, un mes aprobado antes de que se
   * aplicara el provisorio no se corrige. `rentDifferences` decide lo que falta (función pura).
   */
  private async rentDifferenceMonths(
    contract: any,
    upTo: Date,
    defaults: OperationalDefaults,
    db: any = this.prisma.client,
    preview: any[] = [],
    previewCharges: any[] = [],
  ) {
    const adjustments: any[] = [
      ...(await db.contractAdjustment.findMany({
        where: { contractId: contract.id, appliedAt: { not: null } },
        orderBy: [{ adjustmentDate: 'asc' }, { periodNumber: 'asc' }],
      })),
      // La prueba del mantenimiento suma los ajustes vencidos que la generación aplicaría antes.
      ...preview,
    ];
    const finals = adjustments.filter((a) => a.trueUpOfId);
    if (finals.length === 0) return [];
    // El definitivo más temprano (hay al menos uno: el arreglo vacío ya volvió).
    const from = monthOf(finals.map((f) => f.adjustmentDate).reduce((a, b) => (b < a ? b : a), finals[0].adjustmentDate));
    if (from.getTime() >= upTo.getTime()) return [];
    const range = { gte: from, lt: upTo };
    const [liqs, lines, charges, settlements] = await Promise.all([
      db.liquidacion.findMany({ where: { contractId: contract.id, period: range }, include: { lineItems: true } }),
      db.liquidacionLineItem.findMany({
        where: {
          forPeriod: range,
          sourceType: 'ContractAdjustment',
          liquidacion: { contractId: contract.id, status: { not: LiquidacionStatus.Anulada }, deletedAt: null },
        },
      }),
      db.pendingCharge.findMany({ where: { contractId: contract.id, forPeriod: range } }).then((rows: any[]) => [...rows, ...previewCharges]),
      db.rentDifferenceSettlement.findMany({ where: { contractId: contract.id, period: range }, orderBy: { createdAt: 'asc' } }),
    ]);
    const same = (a: Date | null, b: Date) => !!a && a.getTime() === b.getTime();
    const signed = (l: { type: string; amount: unknown }) => new Money(String(l.amount)).times(l.type === LineItemType.Descuento ? -1 : 1);
    const terms: any[] = contract.termsVersions ?? [];
    const months = [];
    for (let p = from; p.getTime() < upTo.getTime(); p = addMonthsClamped(p, 1)) {
      const own = liqs.find((l: any) => same(l.period, p));
      const liq = own && !UNBILLED_STATUSES.has(own.status) ? own : null;
      const approvedAt: Date | null = liq ? (liq.approvedAt ?? liq.sentAt ?? liq.createdAt) : null;
      const retro = resolveRule(defaults, pickTermsAt<any>(terms, p), 'lateAdjustmentBilling') === LateAdjustmentBilling.Retroactivo;
      // La corrección que rige el mes, vista como se aprobó (un ajuste aplicado después no la corta).
      // Sin cobro retroactivo, un provisorio aplicado después de aprobar el mes no lo cubre: el mes
      // sigue en el tramo anterior, o fuera de la cuenta si no había otro.
      const cover = coveringFinal(adjustments, terms, p, approvedAt, retro);
      if (!cover) continue;
      const asApproved = termsAsOf(terms, approvedAt, p);
      // Con cobro retroactivo, lo que corresponde es el contrato de hoy (lo que un ajuste tardío ya cobró
      // como cargo de ese mes se descuenta como cobrado); sin él, los ajustes posteriores a la
      // aprobación no cuentan para ese mes.
      const visible = retro ? adjustments : adjustmentsAsApproved(adjustments, approvedAt, cover);
      // Un mes ya emitido se cuenta aunque el contrato haya terminado después (rescindido o vencido);
      // uno sin liquidación solo espera si el contrato todavía lo factura.
      const forMonth = { ...(liq ? endAsApproved(contract, p, approvedAt) : contract), termsVersions: asApproved, adjustments: visible, ...(liq ? { status: ContractStatus.Activo } : {}) };
      const built = buildLiquidation(await this.rentInput(forMonth, p, defaults, db));
      if (built.skipped) continue;
      const expected = {
        rent: sumMoney(built.lines.filter((l) => l.rentOrigin === RentLineOrigin.Rent || l.rentOrigin === RentLineOrigin.DeferredFirstMonth).map((l) => l.amount)).toFixed(2),
        discounts: sumMoney(built.lines.filter((l) => l.rentOrigin === RentLineOrigin.ContractDiscount).map((l) => l.amount)).toFixed(2),
      };
      // Un mes aprobado antes del cambio (sin base guardada) queda fuera de la cuenta automática: nunca se
      // cobra ni se acredita solo; figura en «a revisar a mano» (`rentDifferencesToReview`).
      if (liq && liq.approvedRentNet == null) continue;
      const base: Money | null = liq ? new Money(String(liq.approvedRentNet)) : null;
      const monthCharges = charges.filter((c: any) => same(c.forPeriod, p));
      const charged = [
        ...lines.filter((l: any) => same(l.forPeriod, p)).map(signed),
        ...monthCharges.filter((c: any) => CHARGED_STATUSES.has(c.status)).map((c: any) => new Money(String(c.amount))),
      ].reduce((acc, v) => acc.plus(v), new Money(0));
      const history = settlements.filter((x: any) => same(x.period, p));
      const settlement = history.find((x: any) => !x.revokedAt) ?? null;
      // Un cargo de diferencia anulado antes de que la anulación quedara como saldo (sin fila que lo nombre).
      const legacyCancelled =
        monthCharges.find((c: any) => c.status === PendingChargeStatus.Anulado && !history.some((x: any) => x.pendingChargeId === c.id)) ?? null;
      months.push({
        adjustment: cover.final,
        liquidacionId: (liq ?? own)?.id ?? null,
        settlement,
        history,
        cancelledChargeId: settlement ? null : (legacyCancelled?.id ?? null),
        input: {
          period: periodKey(p),
          expected,
          base: base ? base.toFixed(2) : null,
          charged: charged.toFixed(2),
          settled: !!settlement || !!legacyCancelled,
          annulled: !liq && own?.status === LiquidacionStatus.Anulada,
        },
      });
    }
    const outcome = rentDifferences(months.map((m) => m.input));
    return months.map((m, i) => ({
      ...outcome[i],
      charged: m.input.charged,
      adjustment: m.adjustment,
      liquidacionId: m.liquidacionId,
      settlement: m.settlement,
      history: m.history,
      cancelledChargeId: m.cancelledChargeId,
    }));
  }

  /** Alquiler menos bonificaciones de las reglas que el generador armaría para el contrato dado. */
  private async netOf(contract: any, period: Date, defaults: OperationalDefaults, db: any): Promise<Money> {
    const built = buildLiquidation(await this.rentInput(contract, period, defaults, db));
    if (built.skipped) return new Money(0);
    const sum = (origins: RentLineOrigin[]) => sumMoney(built.lines.filter((l) => l.rentOrigin && origins.includes(l.rentOrigin)).map((l) => l.amount));
    return sum([RentLineOrigin.Rent, RentLineOrigin.DeferredFirstMonth]).minus(sum([RentLineOrigin.ContractDiscount]));
  }

  /** Alquiler menos bonificaciones de los renglones propios del mes (los que no son diferencias de otro). */
  private ownRentNet(lineItems: any[]): Money {
    const own = (cls: string) =>
      sumMoney(
        (lineItems ?? [])
          .filter((l: any) => !l.forPeriod && isRentLine(l) && LINE_TYPE_CLASS[l.type as LineItemType] === cls)
          .map((l: any) => String(l.amount)),
      );
    return own('rent').minus(own('discount'));
  }

  /** Los renglones de diferencia que entran en la liquidación de `period`: uno por mes con algo pendiente. */
  private async rentDifferenceLines(contract: any, period: Date, defaults: OperationalDefaults, db: any = this.prisma.client) {
    const months = await this.rentDifferenceMonths(contract, period, defaults, db);
    return months
      .filter((m) => m.status === 'pending')
      .map((m) => {
        const amount = new Money(m.amount);
        const label = `Corrección del ajuste provisorio de ${m.period.split('-').reverse().join('/')}`;
        return {
          // Un crédito (el estimado se pasó, o se cobró de más) es un descuento a favor del inquilino.
          type: amount.isNegative() ? LineItemType.Descuento : LineItemType.AjusteRetroactivo,
          description: amount.isNegative() ? `${label}, a favor del inquilino` : label,
          amount: amount.abs().toFixed(2),
          sourceType: 'ContractAdjustment',
          sourceId: m.adjustment.id,
          forPeriod: new Date(`${m.period}-01T00:00:00.000Z`),
        };
      });
  }

  /**
   * Las correcciones de ajustes provisorios de un contrato con su cuenta por mes (lo que lee
   * `GET /contracts/:id/adjustments?pendingTrueUp=true`): por cada ajuste definitivo, los meses
   * hasta `upTo` (`YYYY-MM`, por defecto el mes en curso) con lo que falta cobrar (`pending`), los
   * que esperan una liquidación emitida (`waiting`), los que tienen la liquidación anulada después de
   * cobrarse algo por ellos (`annulled`) y los saldados (`settled`, con quién, cuándo y por qué), y el
   * total pendiente. `nextBillable` dice si el contrato todavía tiene una próxima liquidación donde
   * cobrarlo: sin ella, la diferencia se convierte en un cargo o se da por saldada.
   */
  async rentDifferenceReport(contractId: string, upTo?: string, db: any = this.prisma.client) {
    const contract = await this.loadContractForRent(contractId, db);
    if (!contract) return [];
    const defaults = await this.operationalDefaults.get(this.tenantContext.getTenantId()!);
    // Sin `upTo`, hasta el mes en curso o la última liquidación generada, si es posterior.
    let asked = upTo ? new Date(`${upTo}-01T00:00:00.000Z`) : monthOf(todayInAR());
    if (!upTo) {
      const last = await db.liquidacion.findFirst({ where: { contractId }, orderBy: { period: 'desc' }, select: { period: true } });
      if (last && last.period.getTime() > asked.getTime()) asked = last.period;
    }
    const until = addMonthsClamped(asked, 1);
    const inLedger: any[] = (await this.rentDifferenceMonths(contract, until, defaults, db)).filter(
      (m) =>
        m.status === 'pending' ||
        m.status === 'waiting' ||
        m.status === 'settled' ||
        (m.status === 'annulled' && !new Money(m.charged).isZero()),
    );
    const months = [...inLedger, ...(await this.settledOutsideTheLedger(contractId, new Set(inLedger.map((m) => m.period)), db))];
    if (months.length === 0) return [];
    const finals = [...new Map(months.map((m) => [m.adjustment.id, m.adjustment])).values()];
    const [provisionals, nextBillable, users] = await Promise.all([
      db.contractAdjustment.findMany({ where: { id: { in: finals.map((f: any) => f.trueUpOfId).filter(Boolean) } } }),
      this.hasNextLiquidacion(contract, defaults, db),
      this.namesOf(
        months.flatMap((m) => m.history.flatMap((x: any) => [x.settledById, x.revokedById].filter(Boolean) as string[])),
        db,
      ),
    ]);
    return finals.flatMap((final: any) => {
      const own = months.filter((m) => m.adjustment.id === final.id);
      if (own.length === 0) return [];
      const provisional = provisionals.find((p: { id: string }) => p.id === final.trueUpOfId);
      const pending = own.filter((m) => m.status === 'pending');
      return [
        {
          adjustmentId: final.id,
          provisionalAdjustmentId: final.trueUpOfId,
          contractId,
          periodNumber: final.periodNumber,
          effectiveFrom: periodKey(final.adjustmentDate),
          provisionalRent: provisional ? provisional.newAmount.toString() : null,
          officialRent: final.newAmount.toString(),
          monthlyDelta: provisional ? new Money(final.newAmount.toString()).minus(provisional.newAmount.toString()).toFixed(2) : null,
          nextBillable,
          months: own.map((m) => ({
            period: m.period,
            status: m.status,
            delta: m.amount,
            expected: m.expected,
            base: m.base,
            charged: m.charged,
            liquidacionId: m.liquidacionId,
            settlement: m.settlement
              ? {
                  reason: m.settlement.reason,
                  settledAt: m.settlement.createdAt,
                  settledBy: m.settlement.settledById ? { id: m.settlement.settledById, name: users.get(m.settlement.settledById) ?? null } : null,
                  ...(m.settlement.pendingChargeId ? { cancelledChargeId: m.settlement.pendingChargeId } : {}),
                }
              : m.cancelledChargeId
                ? { reason: null, cancelledChargeId: m.cancelledChargeId, settledAt: null, settledBy: null }
                : null,
            // Los saldos deshechos del mes: quién lo saldó y quién lo deshizo, cuándo y por qué.
            history: m.history
              .filter((x: any) => x.revokedAt)
              .map((x: any) => ({
                reason: x.reason,
                settledAt: x.createdAt,
                settledBy: x.settledById ? { id: x.settledById, name: users.get(x.settledById) ?? null } : null,
                revokedAt: x.revokedAt,
                revokedBy: x.revokedById ? { id: x.revokedById, name: users.get(x.revokedById) ?? null } : null,
                revokeReason: x.revokeReason,
              })),
          })),
          total: pending.reduce((acc, m) => acc.plus(m.amount), new Money(0)).toFixed(2),
        },
      ];
    });
  }

  /**
   * Los saldos vigentes que nacieron de anular un cargo de diferencia de un mes que la cuenta no
   * recorre (un cargo tardío fuera de un tramo): se muestran como saldados, con el ajuste que dejó el
   * cargo, para poder deshacerlos (lo que reactiva el cargo).
   */
  private async settledOutsideTheLedger(contractId: string, inLedger: Set<string>, db: any) {
    const rows: any[] = await db.rentDifferenceSettlement.findMany({
      where: { contractId, revokedAt: null, pendingChargeId: { not: null } },
      orderBy: { period: 'asc' },
    });
    const out = [];
    for (const row of rows) {
      const period = periodKey(row.period);
      if (inLedger.has(period)) continue;
      const charge = await db.pendingCharge.findFirst({ where: { id: row.pendingChargeId } });
      const adjustment = charge?.sourceId ? await db.contractAdjustment.findFirst({ where: { id: charge.sourceId, contractId } }) : null;
      if (!adjustment) continue;
      out.push({ period, status: 'settled', amount: '0.00', expected: null, base: null, charged: '0.00', adjustment, liquidacionId: null, settlement: row, history: [], cancelledChargeId: null });
    }
    return out;
  }

  /** Si al contrato le queda una próxima liquidación: el mes siguiente a la última generada todavía se factura. */
  private async hasNextLiquidacion(contract: any, defaults: OperationalDefaults, db: any) {
    if (contract.status === ContractStatus.Rescindido || contract.status === ContractStatus.Archivado) return false;
    const last = await db.liquidacion.findFirst({ where: { contractId: contract.id }, orderBy: { period: 'desc' }, select: { period: true } });
    const next = last ? addMonthsClamped(last.period, 1) : monthOf(todayInAR());
    return !buildLiquidation(await this.rentInput(contract, next, defaults, db)).skipped;
  }

  private async namesOf(ids: string[], db: any): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const users: { id: string; firstName: string; lastName: string }[] = await db.user.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, firstName: true, lastName: true },
    });
    return new Map(users.map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()]));
  }

  /**
   * Bloquea el contrato y lee la cuenta de un mes dentro de la transacción: lo que comparten las
   * decisiones sobre la diferencia de un mes.
   */
  private async lockedMonth(tx: any, contractId: string, period: string) {
    const tenantId = this.tenantContext.getTenantId()!;
    await this.lockContractOrFail(tx, tenantId, contractId);
    const contract = await this.loadContractForRent(contractId, tx);
    if (!contract) throw new NotFoundException({ error: 'CONTRACT_NOT_FOUND', message: 'El contrato ya no existe.' });
    const defaults = await this.operationalDefaults.get(tenantId);
    const p = new Date(`${period}-01T00:00:00.000Z`);
    const month = (await this.rentDifferenceMonths(contract, addMonthsClamped(p, 1), defaults, tx)).find((m) => m.period === period);
    const review = month ? null : ((await this.legacyReview(contract, defaults, tx)).find((r) => r.period === period) ?? null);
    return { contract, month, review, p };
  }

  /**
   * Un cargo nuevo (o reactivado) de un contrato sin próxima liquidación y con el egreso ya
   * confirmado no tiene dónde cobrarse, y la cuenta lo daría por cobrado: no se crea.
   */
  private async assertCollectable(tx: any, contract: any) {
    const defaults = await this.operationalDefaults.get(this.tenantContext.getTenantId()!);
    if (await this.hasNextLiquidacion(contract, defaults, tx)) return;
    const moveOut = await tx.moveOutSettlement.findFirst({ where: { contractId: contract.id, status: MoveOutStatus.Confirmada }, select: { id: true } });
    if (!moveOut) return;
    throw new ConflictException({
      error: 'NO_PLACE_TO_COLLECT',
      message:
        'El contrato ya no tiene una próxima liquidación y su egreso ya se confirmó: un cargo nuevo no se cobraría en ningún lado. Si el inquilino lo pagó, registrá el cobro por fuera del sistema y dalo por saldado con ese motivo; si no corresponde cobrarlo, dalo por saldado con su motivo.',
    });
  }

  /**
   * Saldar en 0, de a varios y con un motivo común, meses a revisar a mano cuya sugerencia es 0
   * porque lo cobró el mecanismo anterior (`coveredByOld`). Admin o Gerente.
   */
  async settleCoveredRentDifferences(data: unknown) {
    const input: { contractId: string; periods: string[]; reason: string } = parseOrThrow(SettleCoveredRentDifferencesSchema, data, 'Invalid settlement');
    const tenantId = this.tenantContext.getTenantId()!;
    await runLocked(this.prisma, async (tx: any) => {
      await this.lockContractOrFail(tx, tenantId, input.contractId);
      const contract = await this.loadContractForRent(input.contractId, tx);
      if (!contract) throw new NotFoundException({ error: 'CONTRACT_NOT_FOUND', message: 'El contrato ya no existe.' });
      const review = await this.legacyReview(contract, await this.operationalDefaults.get(tenantId), tx);
      const periods = [...new Set(input.periods)];
      const notCovered = periods.filter((p) => !review.some((r) => r.period === p && r.coveredByOld));
      if (notCovered.length) {
        throw new ConflictException({
          error: 'NOT_COVERED', params: { months: notCovered },
          message: `Estos meses no están cubiertos por lo cobrado antes del cambio (o ya se resolvieron): ${notCovered.join(', ')}. Revisalos de a uno.`,
          periods: notCovered,
        });
      }
      for (const period of periods) {
        const row = await tx.rentDifferenceSettlement.create({
          data: {
            tenantId,
            contractId: contract.id,
            active: true,
            period: new Date(`${period}-01T00:00:00.000Z`),
            reason: input.reason,
            settledById: this.tenantContext.getUserId() ?? null,
          },
        });
        await this.audit.record(tx, {
          action: 'CREATE',
          entity: 'RentDifferenceSettlement',
          entityId: row.id,
          after: auditJson(row),
          metadata: { operation: 'liquidacion.rent-difference.settle-covered', review: review.find((r) => r.period === period) },
        });
      }
    });
    this.logger.log('Covered rent differences settled', { contractId: input.contractId, periods: input.periods.length });
    await this.patchStoredLegacyPending([input.contractId]);
    return this.rentDifferenceReview(input.contractId);
  }

  /** El informe completo tras una decisión (no cortado en el mes decidido). */
  private async reportAfter(contractId: string, period: string) {
    await this.patchStoredLegacyPending([contractId]);
    const last = await this.prisma.client.liquidacion.findFirst({ where: { contractId }, orderBy: { period: 'desc' }, select: { period: true } });
    // El más tardío de los tres meses (`YYYY-MM` se ordena como texto).
    const latest = [periodKey(todayInAR()), last ? periodKey(last.period) : period].reduce((a, b) => (b > a ? b : a), period);
    return this.rentDifferenceReport(contractId, latest);
  }

  /**
   * «Dar por saldada la diferencia de <mes>»: un mes cubierto por la corrección de un ajuste
   * provisorio que espera una liquidación emitida (por ejemplo, anterior a la carga del contrato en
   * el sistema) o que tiene una diferencia que no se va a cobrar. Con motivo y auditado; Admin o
   * Gerente. Desde entonces ese mes no genera ni consume diferencia. Con el contrato bloqueado: no se
   * cruza con una generación ni con otro saldo (el segundo responde 409).
   */
  async settleRentDifference(data: unknown) {
    const input: { contractId: string; period: string; reason: string } = parseOrThrow(SettleRentDifferenceSchema, data, 'Invalid settlement');
    await runLocked(this.prisma, async (tx: any) => {
      const { contract, month, review, p } = await this.lockedMonth(tx, input.contractId, input.period);
      // Un mes de la cuenta con algo pendiente o en espera, o uno anterior al cambio que está para revisar a mano.
      if (!review && (!month || (month.status !== 'pending' && month.status !== 'waiting'))) {
        throw new ConflictException({ error: 'NOTHING_TO_SETTLE', params: { period: input.period, reason: 'none' }, message: `El mes ${input.period} no tiene una diferencia de alquiler pendiente.` });
      }
      const row = await tx.rentDifferenceSettlement.create({
        data: {
          tenantId: this.tenantContext.getTenantId()!,
          contractId: contract.id,
          active: true,
          period: p,
          reason: input.reason,
          settledById: this.tenantContext.getUserId() ?? null,
        },
      });
      await this.audit.record(tx, {
        action: 'CREATE',
        entity: 'RentDifferenceSettlement',
        entityId: row.id,
        after: auditJson(row),
        metadata: { operation: 'liquidacion.rent-difference.settle', month: month ? this.monthAudit(month) : null, review },
      });
    }).catch((error: unknown) => {
      // Dos saldos simultáneos del mismo mes: el segundo llega al índice único.
      if ((error as { code?: string }).code === 'P2002') {
        throw new ConflictException({ error: 'NOTHING_TO_SETTLE', params: { period: input.period, reason: 'settled' }, message: `El mes ${input.period} ya está saldado.` });
      }
      throw error;
    });
    this.logger.log('Rent difference settled', { contractId: input.contractId, period: input.period });
    return this.reportAfter(input.contractId, input.period);
  }

  /**
   * «Deshacer el saldo» de un mes, con motivo y auditado: solo Admin. El saldo no se borra: queda
   * deshecho (quién, cuándo y por qué) en el historial del mes, y el mes vuelve a la cuenta.
   */
  async unsettleRentDifference(data: unknown) {
    const input: { contractId: string; period: string; reason: string } = parseOrThrow(SettleRentDifferenceSchema, data, 'Invalid settlement');
    await runLocked(this.prisma, async (tx: any) => {
      await this.lockContractOrFail(tx, this.tenantContext.getTenantId()!, input.contractId);
      const row = await tx.rentDifferenceSettlement.findFirst({
        where: { contractId: input.contractId, period: new Date(`${input.period}-01T00:00:00.000Z`), revokedAt: null },
      });
      if (!row) {
        throw new ConflictException({ error: 'NOT_SETTLED', params: { period: input.period }, message: `El mes ${input.period} no está saldado.` });
      }
      // Deshacerlo reactivaría el cargo anulado: tiene que quedar dónde cobrarlo.
      if (row.pendingChargeId) {
        const contract = await this.loadContractForRent(input.contractId, tx);
        if (contract) await this.assertCollectable(tx, contract);
      }
      const revoked = await tx.rentDifferenceSettlement.update({
        where: { id: row.id },
        data: { revokedAt: new Date(), revokedById: this.tenantContext.getUserId() ?? null, revokeReason: input.reason, active: null },
      });
      // El saldo que nació de anular un cargo de diferencia lo reactiva: el mes queda como antes de anular.
      if (row.pendingChargeId) {
        await tx.pendingCharge.updateMany({
          where: { id: row.pendingChargeId, status: PendingChargeStatus.Anulado },
          data: { status: PendingChargeStatus.Pendiente },
        });
      }
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'RentDifferenceSettlement',
        entityId: row.id,
        before: auditJson(row),
        after: auditJson(revoked),
        metadata: { operation: 'liquidacion.rent-difference.unsettle', reason: input.reason },
      });
    });
    this.logger.log('Rent difference unsettled', { contractId: input.contractId, period: input.period });
    return this.reportAfter(input.contractId, input.period);
  }

  /**
   * Convierte la diferencia pendiente de un mes en un cargo al inquilino (creado por el sistema, con
   * su mes): el camino cuando el contrato ya no tiene una próxima liquidación (termina, se rescinde o
   * se entrega) y el egreso lo toma como cualquier cargo pendiente. Admin o Gerente, con motivo.
   */
  async chargeRentDifference(data: unknown) {
    const input: { contractId: string; period: string; reason: string; amount?: string } = parseOrThrow(ChargeRentDifferenceSchema, data, 'Invalid charge');
    await runLocked(this.prisma, async (tx: any) => {
      const { contract, month, review, p } = await this.lockedMonth(tx, input.contractId, input.period);
      let amount: Money;
      let sourceId: string | null;
      if (month?.status === 'pending') {
        // Un mes de la cuenta: el importe es el que calcula la cuenta.
        amount = new Money(month.amount);
        sourceId = month.adjustment.id;
      } else if (review) {
        // Un mes anterior al cambio: lo decide una persona, con el importe sugerido o el que corresponda.
        if (!input.amount) {
          throw new BadRequestException({ error: 'AMOUNT_REQUIRED', message: 'Para un mes anterior al cambio hay que indicar el importe del cargo (la sugerencia es solo una sugerencia).' });
        }
        amount = new Money(input.amount);
        sourceId = review.adjustmentId;
      } else {
        throw new ConflictException({ error: 'NOTHING_TO_CHARGE', params: { period: input.period }, message: `El mes ${input.period} no tiene una diferencia de alquiler pendiente.` });
      }
      await this.assertCollectable(tx, contract);
      const period = input.period;
      const label = `Corrección del ajuste provisorio de ${period.split('-').reverse().join('/')}`;
      const row = await tx.pendingCharge.create({
        data: {
          tenantId: this.tenantContext.getTenantId()!,
          propertyId: contract.propertyId,
          contractId: contract.id,
          chargedTo: ChargeTarget.Inquilino,
          kind: PendingChargeKind.AjusteRetroactivo,
          description: amount.isNegative() ? `${label}, a favor del inquilino` : label,
          amount: amount.toFixed(2),
          currency: contract.rentCurrency,
          beneficiary: LineBeneficiary.Locador,
          incurredAt: todayInAR(),
          status: PendingChargeStatus.Pendiente,
          requiresUpfront: false,
          sourceType: 'ContractAdjustment',
          sourceId,
          forPeriod: p,
          notes: input.reason,
          createdById: this.tenantContext.getUserId() ?? null,
        },
      });
      await this.audit.record(tx, {
        action: 'CREATE',
        entity: 'PendingCharge',
        entityId: row.id,
        after: auditJson(row),
        metadata: { operation: 'liquidacion.rent-difference.charge', reason: input.reason, month: month ? this.monthAudit(month) : null, review },
      });
    });
    this.logger.log('Rent difference charged', { contractId: input.contractId, period: input.period });
    return this.reportAfter(input.contractId, input.period);
  }

  private monthAudit(month: any) {
    return {
      period: month.period,
      status: month.status,
      amount: month.amount,
      expected: month.expected,
      base: month.base,
      charged: month.charged,
      adjustment: month.adjustment.id,
    };
  }

  /**
   * Lo que la próxima generación de cada contrato cobraría o acreditaría como corrección de un
   * provisorio, por contrato y mes, con de dónde sale: para revisarlo antes de generar (lo lista la
   * prueba del mantenimiento). No escribe nada.
   */
  private async nextRentDifferences() {
    const tenantId = this.tenantContext.getTenantId()!;
    const defaults = await this.operationalDefaults.get(tenantId);
    const finals: { contractId: string }[] = await this.prisma.client.contractAdjustment.findMany({
      where: { trueUpOfId: { not: null }, appliedAt: { not: null } },
      select: { contractId: true },
    });
    const items = [];
    const toReview: { kind: string; contractId: string | null; id: string; period: string | null; detail: string }[] = [];
    for (const contractId of [...new Set(finals.map((f) => f.contractId))]) {
      const loaded = await this.loadContractForRent(contractId);
      if (!loaded) continue;
      const last = await this.prisma.client.liquidacion.findFirst({ where: { contractId }, orderBy: { period: 'desc' }, select: { period: true } });
      const next = last ? addMonthsClamped(last.period, 1) : monthOf(todayInAR());
      // Como la generación: solo los contratos que liquida ese mes (con el mismo filtro), y antes de
      // liquidar aplica los ajustes vencidos hasta el fin del mes (acá, en prueba: se calculan y no
      // se escriben; solo en un contrato activo), con el cargo tardío de lo emitido que dejarían.
      const monthEnd = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0));
      if (!(await this.prisma.client.contract.findFirst({ where: { id: contractId, ...generatedContracts(next, monthEnd) }, select: { id: true } }))) continue;
      const preview = await this.previewDueAdjustment(loaded, next, defaults);
      if (preview.failed) toReview.push({ kind: 'ADJUSTMENT_PREVIEW_FAILED', contractId, id: contractId, period: periodKey(next), detail: preview.failed });
      const contract = { ...loaded, adjustments: [...(loaded.adjustments ?? []), ...preview.adjustments] };
      if (buildLiquidation(await this.rentInput(contract, next, defaults)).skipped) continue;
      const months = await this.rentDifferenceMonths(contract, next, defaults, this.prisma.client, preview.adjustments, preview.charges);
      for (const m of months) {
        if (m.status !== 'pending') continue;
        items.push({
          contractId,
          billedIn: periodKey(next),
          period: m.period,
          amount: m.amount,
          expected: m.expected,
          base: m.base,
          charged: m.charged,
          adjustmentId: m.adjustment.id,
          liquidacionId: m.liquidacionId,
        });
      }
    }
    toReview.push(...(await this.rentDifferencesToReview()));
    return { items, toReview };
  }

  /**
   * Los ajustes vencidos que la generación de `next` aplicaría antes de liquidar (todos, en orden),
   * calculados sin escribir, con los cargos tardíos de lo emitido que dejaría cada uno.
   */
  private async previewDueAdjustment(contract: any, next: Date, defaults: OperationalDefaults): Promise<{ adjustments: any[]; charges: any[]; failed?: string }> {
    const { adjustments, skipped } = await this.adjustments.previewDueSchedules(contract.id, lastInstantOfMonth(next));
    // Como la generación: el que no se puede calcular queda pendiente y se informa; los demás siguen.
    const failed = skipped.length ? skipped.map((x) => `${x.appliedPeriod}: ${x.reason}`).join('; ') : undefined;
    const charges = [];
    let before = contract;
    for (const adjustment of adjustments) {
      const after = { ...before, rentAmount: adjustment.newAmount, adjustments: [...(before.adjustments ?? []), adjustment] };
      const terms = pickTermsAt<any>(contract.termsVersions ?? [], adjustment.adjustmentDate);
      if (resolveRule(defaults, terms, 'lateAdjustmentBilling') === LateAdjustmentBilling.Retroactivo) {
        const emitted = await this.prisma.client.liquidacion.findMany({
          where: {
            contractId: contract.id,
            period: { gte: monthOf(adjustment.adjustmentDate) },
            status: { notIn: [...UNBILLED_STATUSES] as LiquidacionStatus[] },
            approvedRentNet: { not: null },
          },
          select: { id: true, period: true },
        });
        for (const liq of emitted) {
          const delta = await this.lateDelta(liq, after, before, defaults);
          if (delta && !delta.isZero()) charges.push({ id: `prueba-${adjustment.id}-${liq.id}`, forPeriod: liq.period, amount: delta.toFixed(2), status: PendingChargeStatus.Pendiente });
        }
      }
      before = after;
    }
    return { adjustments, charges, failed };
  }

  /** Lo que la prueba del mantenimiento pide revisar a mano: los meses anteriores al cambio de cada contrato. */
  private async rentDifferencesToReview(only?: string[]) {
    const tenantId = this.tenantContext.getTenantId()!;
    const defaults = await this.operationalDefaults.get(tenantId);
    const out = [];
    for (const contractId of await this.legacyCandidates(only)) {
      const contract = await this.loadContractForRent(contractId);
      if (contract) out.push(...(await this.legacyReview(contract, defaults)));
    }
    return out;
  }

  /**
   * Los contratos que pueden tener un mes anterior al cambio para revisar, en una sola consulta: los que
   * tienen un mes emitido sin la base y, para ese mes, un definitivo aplicado o un ajuste (de ese mes o
   * anterior) aplicado después de emitirlo. Son las dos únicas razones por las que `legacyReview` lista
   * un mes (sin un tramo de un definitivo ni un ajuste tardío, lo del mecanismo anterior no alcanza), así
   * que el resto del historial, que no cambia nunca, no se vuelve a recorrer.
   */
  private async legacyCandidates(only?: string[]): Promise<string[]> {
    const tenantId = this.tenantContext.getTenantId()!;
    const rows: { contractId: string }[] = await this.prisma.client.$queryRaw(Prisma.sql`
      SELECT DISTINCT l."contractId"
      FROM liquidaciones l
      WHERE l."tenantId" = ${tenantId}
        AND l."deletedAt" IS NULL
        AND l."approvedRentNet" IS NULL
        AND l.status NOT IN ('Borrador', 'Revision', 'Anulada')
        ${only ? Prisma.sql`AND l."contractId" IN (${Prisma.join(only.length ? only : [''])})` : Prisma.empty}
        AND EXISTS (
          SELECT 1 FROM contract_adjustments a
          WHERE a."contractId" = l."contractId" AND a."tenantId" = ${tenantId} AND a."appliedAt" IS NOT NULL
            AND (a."trueUpOfId" IS NOT NULL
                 OR (date_trunc('month', a."adjustmentDate") <= l.period AND a."appliedAt" > COALESCE(l."sentAt", l."createdAt")))
        )
      ORDER BY l."contractId"`);
    return rows.map((r) => r.contractId);
  }

  /**
   * `GET /liquidaciones/rent-differences/pending-review`: todos los meses anteriores al cambio que
   * siguen sin resolver en la inmobiliaria, por contrato y con la dirección de la propiedad (los
   * mismos `LEGACY_MONTH` de la prueba del mantenimiento). Lo muestran la pantalla de generar y el
   * aviso diario.
   */
  async pendingLegacyReview(only?: string[]): Promise<LegacyPending> {
    const months = (await this.rentDifferencesToReview(only)).filter((m) => m.kind === 'LEGACY_MONTH');
    const periods = new Map<string, string[]>();
    for (const m of months) periods.set(m.contractId, [...(periods.get(m.contractId) ?? []), m.period]);
    const rows: { id: string; property: any }[] = periods.size
      ? await this.prisma.client.contract.findMany({
          where: { id: { in: [...periods.keys()] } },
          select: { id: true, property: { select: { title: true, street: true, number: true, floor: true, apartment: true } } },
        })
      : [];
    const label = new Map(rows.map((r) => [r.id, propertyLabel(r.property)]));
    const contracts = [...periods].map(([contractId, list]) => ({ contractId, property: label.get(contractId) ?? '', periods: [...list].sort(byCode) }));
    contracts.sort((a, b) => byCode(a.property, b.property) || byCode(a.contractId, b.contractId));
    return { count: months.length, contracts };
  }

  /**
   * `GET /liquidaciones/rent-differences/pending-review[?refresh=true]`: lo que guardó el proceso diario
   * (con `computedAt`), sin recorrer nada; con `refresh`, o si todavía no hay nada guardado, lo cuenta
   * ahora y lo guarda.
   */
  async storedLegacyPending(refresh: unknown) {
    if (refresh !== 'true' && refresh !== '1') {
      const stored = await this.readStoredLegacyPending();
      // Lo que otro módulo marcó como viejo durante el día se vuelve a contar antes de mostrar nada.
      if (stored?.staleContracts?.length) return (await this.patchStoredLegacyPending([])) ?? this.refreshLegacyPending();
      if (stored) return stored;
    }
    return this.refreshLegacyPending();
  }

  private async readStoredLegacyPending(): Promise<StoredLegacyPending | null> {
    const tenant = await this.prisma.baseClient.tenant.findUnique({ where: { id: this.tenantContext.getTenantId()! }, select: { legacyReviewPending: true } });
    return (tenant?.legacyReviewPending as unknown as StoredLegacyPending | null) ?? null;
  }

  /** Cuenta los meses sin resolver de la inmobiliaria del contexto y lo guarda con la fecha (lo usa el proceso diario). */
  async refreshLegacyPending(): Promise<StoredLegacyPending> {
    const before = await this.readStoredLegacyPending();
    const stored = { ...(await this.pendingLegacyReview()), computedAt: new Date().toISOString() };
    await this.saveLegacyPending(stored, before);
    return stored;
  }

  /**
   * Guarda el conteo sin tocar `updatedAt` de la inmobiliaria (no es un cambio de su configuración). Solo
   * lo reemplaza si nadie lo cambió mientras se contaba; si alguien marcó un contrato como viejo en el medio
   * (`markLegacyPendingStale`), guarda lo contado pero conserva esas marcas, y la próxima lectura los vuelve
   * a contar: una marca nunca se pierde.
   */
  private async saveLegacyPending(stored: StoredLegacyPending, before: StoredLegacyPending | null) {
    const tenantId = this.tenantContext.getTenantId()!;
    const json = JSON.stringify(stored);
    const unchanged = before
      ? Prisma.sql`"legacyReviewPending" = ${JSON.stringify(before)}::jsonb`
      : Prisma.sql`"legacyReviewPending" IS NULL`;
    const replaced = await this.prisma.baseClient.$executeRaw(Prisma.sql`UPDATE tenants SET "legacyReviewPending" = ${json}::jsonb WHERE id = ${tenantId} AND ${unchanged}`);
    if (replaced > 0) return;
    await this.prisma.baseClient.$executeRaw(Prisma.sql`
      UPDATE tenants SET "legacyReviewPending" = CASE
        WHEN "legacyReviewPending"->'staleContracts' IS NULL THEN ${json}::jsonb
        ELSE jsonb_set(jsonb_set(${json}::jsonb, '{staleContracts}', "legacyReviewPending"->'staleContracts'),
                       '{staleSince}', COALESCE("legacyReviewPending"->'staleSince', to_jsonb(now())))
      END
      WHERE id = ${tenantId}`);
  }

  /**
   * Rehace lo guardado solo para estos contratos y los que otro módulo marcó como viejos: después de
   * resolver (o deshacer) un mes, y al leerlo con marcas. Sin nada guardado lo cuenta entero. Un error acá
   * no deshace la resolución: lo guardado queda como estaba (con sus marcas, si las tenía).
   */
  private async patchStoredLegacyPending(contractIds: string[]): Promise<StoredLegacyPending | null> {
    try {
      const stored = await this.readStoredLegacyPending();
      if (!stored) return contractIds.length ? null : await this.refreshLegacyPending();
      const ids = [...new Set([...contractIds, ...(stored.staleContracts ?? [])])];
      const fresh = await this.pendingLegacyReview(ids);
      const contracts = [...stored.contracts.filter((c) => !ids.includes(c.contractId)), ...fresh.contracts];
      contracts.sort((a, b) => byCode(a.property, b.property) || byCode(a.contractId, b.contractId));
      const next = { count: contracts.reduce((n, c) => n + c.periods.length, 0), contracts, computedAt: stored.computedAt };
      await this.saveLegacyPending(next, stored);
      return next;
    } catch (err) {
      this.logger.error('Could not update the stored months left to review', (err as Error).stack);
      return null;
    }
  }

  /** `GET /liquidaciones/rent-differences/review?contractId=`: los meses del contrato para revisar a mano. */
  async rentDifferenceReview(contractId: unknown) {
    const query: { contractId: string } = parseOrThrow(RentDifferenceReviewQuerySchema, { contractId }, 'Invalid review query');
    const contract = await this.loadContractForRent(query.contractId);
    if (!contract) throw new NotFoundException({ error: 'CONTRACT_NOT_FOUND', message: 'El contrato no existe.' });
    return this.legacyReview(contract, await this.operationalDefaults.get(this.tenantContext.getTenantId()!));
  }

  /**
   * Los meses de un contrato cuya liquidación se aprobó antes del cambio (sin base guardada) y que un
   * ajuste toca: en el tramo de un definitivo, o con un ajuste aplicado después de emitirlos. Quedan
   * fuera de la cuenta automática (el sistema nunca cobra ni acredita solo una diferencia por ellos);
   * acá se muestra todo lo que se sabe para que Admin o Gerente lo resuelva a mano (convertir en un
   * cargo, con el importe que corresponda, o dar por saldado): lo emitido, el provisorio y el
   * definitivo, lo que se generaría hoy, lo que se generó entonces, los renglones y cargos de
   * diferencia que ya existen y una diferencia SUGERIDA (no es una deuda). Un mes ya resuelto (con un
   * cargo de diferencia de ese mes o saldado) no figura.
   */
  private async legacyReview(contract: any, defaults: OperationalDefaults, db: any = this.prisma.client) {
    const [liqs, adjustments, settlements, charges, oldLines] = await Promise.all([
      db.liquidacion.findMany({
        where: { contractId: contract.id, approvedRentNet: null, status: { notIn: [...UNBILLED_STATUSES] as LiquidacionStatus[] } },
        include: { lineItems: true },
        orderBy: { period: 'asc' },
      }),
      db.contractAdjustment.findMany({ where: { contractId: contract.id, appliedAt: { not: null } }, orderBy: [{ adjustmentDate: 'asc' }, { periodNumber: 'asc' }] }),
      db.rentDifferenceSettlement.findMany({ where: { contractId: contract.id, revokedAt: null } }),
      db.pendingCharge.findMany({ where: { contractId: contract.id, kind: PendingChargeKind.AjusteRetroactivo, sourceType: 'ContractAdjustment' } }),
      db.liquidacionLineItem.findMany({
        where: { sourceType: 'ContractAdjustment', liquidacion: { contractId: contract.id, status: { not: LiquidacionStatus.Anulada }, deletedAt: null } },
        include: { liquidacion: { select: { id: true, period: true, status: true } } },
      }),
    ]);
    if (liqs.length === 0) return [];
    const same = (a: Date | null, b: Date) => !!a && new Date(a).getTime() === b.getTime();
    const terms: any[] = contract.termsVersions ?? [];
    const old = attributeOldCorrections(adjustments, oldLines, charges);
    const out = [];
    for (const liq of liqs) {
      const p: Date = liq.period;
      const at: Date = liq.sentAt ?? liq.createdAt;
      const retro = resolveRule(defaults, pickTermsAt<any>(terms, p), 'lateAdjustmentBilling') === LateAdjustmentBilling.Retroactivo;
      // Sin retroactivo, un provisorio o un ajuste aplicados después de emitir el mes no le tocan.
      const cover = coveringFinal(adjustments, terms, p, at, retro);
      const late = retro ? adjustments.filter((a: any) => !a.trueUpOfId && monthOf(a.adjustmentDate).getTime() <= p.getTime() && !appliedBy(a, at)) : [];
      if (!cover && late.length === 0) continue;
      // Ya resuelto a mano: saldado, o con un cargo de diferencia de ese mes.
      if (settlements.some((x: any) => same(x.period, p))) continue;
      if (charges.some((c: any) => same(c.forPeriod, p) && c.status !== PendingChargeStatus.Anulado)) continue;
      const asApproved = termsAsOf(terms, at, p);
      const active = { ...endAsApproved(contract, p, at), termsVersions: asApproved, status: ContractStatus.Activo };
      const then = adjustments.filter((a: any) => appliedBy(a, at));
      // Sin un ajuste de entonces que rija el mes, el alquiler de entonces es el anterior al primero
      // aplicado después (no el alquiler actual del contrato). Vienen ordenados por fecha.
      const firstLater = adjustments.find((a: any) => !appliedBy(a, at));
      const now = retro || !cover ? adjustments : adjustmentsAsApproved(adjustments, at, cover);
      const [generatedThen, expectedNow] = await Promise.all([
        this.netOf({ ...active, adjustments: then, ...(firstLater ? { rentAmount: firstLater.previousAmount } : {}) }, p, defaults, db),
        this.netOf({ ...active, adjustments: now }, p, defaults, db),
      ]);
      const withMonth = [
        ...oldLines.filter((l: any) => same(l.forPeriod, p)).map((l: any) => new Money(String(l.amount)).times(l.type === LineItemType.Descuento ? -1 : 1)),
        ...charges.filter((c: any) => same(c.forPeriod, p) && CHARGED_STATUSES.has(c.status)).map((c: any) => new Money(String(c.amount))),
      ].reduce((acc, v) => acc.plus(v), new Money(0));
      // Lo del mecanismo anterior: lo que se puede atribuir a este mes se descuenta de la sugerencia
      // («probablemente ya cobrado»); lo que podría ser de este mes sin poder saberlo, se muestra.
      const key = periodKey(p);
      const alreadyCollected = old.attributed.get(key) ?? [];
      const possible = old.possible.filter((x) => !x.from || x.from <= key);
      const collectedBefore = alreadyCollected.reduce((acc, x) => acc.plus(x.amount), new Money(0));
      const suggested = expectedNow.minus(generatedThen).minus(withMonth).minus(collectedBefore);
      // Sin nada que revisar: sugiere 0 sin nada del mecanismo anterior ni ajustes tardíos.
      if (suggested.isZero() && alreadyCollected.length === 0 && possible.length === 0 && late.length === 0) continue;
      out.push({
        kind: 'LEGACY_MONTH',
        contractId: contract.id,
        id: liq.id,
        liquidacionId: liq.id,
        period: periodKey(p),
        status: liq.status,
        emitted: this.ownRentNet(liq.lineItems).toFixed(2),
        provisionalRent: cover ? cover.provisional.newAmount.toString() : null,
        officialRent: cover ? cover.final.newAmount.toString() : null,
        adjustmentId: cover ? cover.final.id : (late.at(-1)?.id ?? null),
        // Para decidir el mes sin cruzar tablas: cuándo se emitió (la fecha con que la revisión la
        // compara: el envío, o la generación si no tiene fecha de envío) y cuándo se aplicaron el
        // provisorio y el definitivo que la tocan.
        issuedAt: at,
        issuedAtSource: liq.sentAt ? 'sentAt' : 'createdAt',
        provisionalAppliedAt: cover ? cover.provisional.appliedAt : null,
        officialAppliedAt: cover ? cover.final.appliedAt : null,
        lateAdjustments: late.map((a: any) => ({ id: a.id, adjustmentDate: a.adjustmentDate, newAmount: a.newAmount.toString(), appliedAt: a.appliedAt })),
        generatedThen: generatedThen.toFixed(2),
        expectedNow: expectedNow.toFixed(2),
        alreadyCollected: alreadyCollected.map((x) => ({ ...x, amount: x.amount.toFixed(2) })),
        possible: possible.map(({ from: _from, ...x }) => x),
        collectedBefore: collectedBefore.toFixed(2),
        suggested: suggested.toFixed(2),
        // La sugerencia es 0 porque lo cobró el mecanismo anterior: se puede saldar en 0 junto con otros.
        coveredByOld: suggested.isZero() && alreadyCollected.length > 0 && possible.length === 0,
        detail: 'aprobada antes del cambio: la cuenta no la corrige sola; revisar y resolver a mano',
      });
    }
    return out;
  }

  /**
   * Bloquea la fila de la liquidación hasta el fin de la transacción (el SQL crudo filtra la
   * inmobiliaria a mano). Es el único bloqueo de la liquidación: lo usan las transiciones, los
   * renglones, la anulación y la anulación de un cobro.
   */
  async lockLiquidacion(tx: any, tenantId: string, id: string) {
    const locked: { id: string }[] = await tx.$queryRaw(
      Prisma.sql`-- incluye eliminados: bloqueo por id; quien lo toma vuelve a leer la liquidación con el filtro.
      SELECT id FROM liquidaciones WHERE id = ${id} AND "tenantId" = ${tenantId} FOR UPDATE`,
    );
    if (locked.length === 0) {
      throw new NotFoundException({ error: 'LIQUIDACION_NOT_FOUND', message: 'La liquidación ya no existe.' });
    }
  }

  // ─── Recálculo de borradores tras un ajuste ─────────

  /**
   * Un ajuste aplicado después de generar el mes (DEF-133): las liquidaciones del contrato
   * todavía editables (Borrador o Revisión) desde el mes del ajuste se recalculan contra el
   * contrato ya ajustado (`refreshDraft`). Devuelve cuántas cambió.
   */
  async refreshDraftsAfterAdjustment(event: AdjustmentAppliedEvent): Promise<number> {
    const from = monthOf(event.adjustmentDate);
    const drafts = await this.prisma.client.liquidacion.findMany({
      where: {
        contractId: event.contractId,
        period: { gte: from },
        status: { in: [LiquidacionStatus.Borrador, LiquidacionStatus.Revision] },
      },
      select: { id: true },
      orderBy: { period: 'asc' },
    });
    let refreshed = 0;
    const failed: BatchFailure[] = [];
    for (const draft of drafts) {
      const trigger: RefreshTrigger = { kind: 'adjustment', adjustmentId: event.adjustmentId, adjustmentDate: event.adjustmentDate };
      // Cada borrador por su lado: uno que falla no deja sin recalcular a los demás.
      try {
        if ((await this.refreshDraft(draft.id, event.tenantId, trigger)).result === 'refreshed') refreshed++;
      } catch (error) {
        failed.push(this.failureOf(draft.id, error));
      }
    }
    await this.recordFailures('refresh-after-adjustment-failed', event.tenantId, event.contractId, failed);
    this.logger.log('Drafts refreshed after adjustment', {
      contractId: event.contractId,
      adjustmentId: event.adjustmentId,
      refreshed,
    });
    return refreshed;
  }

  /**
   * Rehace los renglones generados del alquiler de un borrador con lo que corresponde hoy por
   * contrato (A), con la fila bloqueada y el contrato leído adentro: dos recálculos simultáneos se
   * ordenan y el segundo ve lo que dejó el primero.
   * - Un borrador que ya coincide con el contrato no se toca: solo se anota la huella de A.
   * - Si A no cambió desde que se armaron los renglones (`expectedRentHash`; en un borrador anterior
   *   a ella, sus renglones generados), no se toca.
   * - Si cambió, se reemplazan los renglones que armó el generador y nadie tocó; los cargados o
   *   editados a mano quedan intactos y ocupan su lugar: si alguien ya puso a mano el alquiler (o la
   *   bonificación) del mes, no se agrega otro al lado. Si con eso el borrador no coincide con el
   *   contrato, no se aprueba hasta restablecerlo o confirmarlo.
   * Con `apply: false` devuelve lo que haría sin escribir nada.
   */
  private async refreshDraft(
    draftId: string,
    tenantId: string,
    trigger: RefreshTrigger,
    apply = true,
  ): Promise<{ result: RefreshResult; plan?: RefreshPlan; skip?: RefreshSkipped }> {
    return this.prisma.client.$transaction((tx: any) => this.refreshDraftIn(tx, draftId, tenantId, trigger, apply));
  }

  /** `refreshDraft` dentro de una transacción ya abierta (la de quien bloqueó antes el contrato). */
  private async refreshDraftIn(
    tx: any,
    draftId: string,
    tenantId: string,
    trigger: RefreshTrigger,
    apply = true,
  ): Promise<{ result: RefreshResult; plan?: RefreshPlan; skip?: RefreshSkipped }> {
    {
      // En la prueba no se bloquea nada: solo lee (el comando de operación la corre en una sesión de solo
      // lectura, donde un SELECT … FOR UPDATE falla) y lo que informa vale para ese momento.
      if (apply) await this.lockLiquidacion(tx, tenantId, draftId);
      const draft = await tx.liquidacion.findFirst({
        where: { id: draftId },
        include: { lineItems: { orderBy: { sortOrder: 'asc' } } },
      });
      if (!draft || !isEditableStatus(draft.status)) return skippedDraft(draftId, 'NOT_EDITABLE', draft);
      const contract = await this.loadContractForRent(draft.contractId, tx);
      const defaults = await this.operationalDefaults.get(tenantId);
      const { built, state } = await this.rentStateFrom(draft, draft.lineItems, contract, defaults, tx);
      // Un contrato que ya no liquida ese mes, o que cambió de moneda, no se resuelve acá: el borrador
      // queda sin coincidir y se restablece, se confirma o se vuelve a generar a mano.
      if (!built) return skippedDraft(draft.id, 'NOT_BILLED', draft);
      if (state.currencyMismatch) return skippedDraft(draft.id, 'CURRENCY_MISMATCH', draft);

      const target = expectedHash(state.expected);
      const annotate = async () => {
        if (draft.expectedRentHash === target) return { result: 'unchanged' as const };
        if (apply) await tx.liquidacion.update({ where: { id: draft.id }, data: { expectedRentHash: target } });
        return { result: 'adopted' as const };
      };
      if (state.comparison.conforming) return annotate();

      const generated = draft.lineItems.filter(isGeneratedRentLine);
      const basis = draft.expectedRentHash ?? (generated.length > 0 ? expectedHash(generated.map((l: any) => entryOf(l, draft.period))) : null);
      if (basis === target) return { result: 'unchanged' as const };

      const replaced = new Set(generated.map(slotOf));
      const taken = new Set(draft.lineItems.filter((l: any) => isRentLine(l) && !isGeneratedRentLine(l)).map(slotOf));
      const toAdd = built.lines.filter(
        (l) => l.rentOrigin !== null && (replaced.has(l.rentOrigin) || !taken.has(l.rentOrigin)),
      );
      if (generated.length === 0 && toAdd.length === 0) return annotate();

      const generatedIds = new Set(generated.map((l: any) => l.id));
      const kept = draft.lineItems.filter((l: any) => !generatedIds.has(l.id));
      const plan: RefreshPlan = {
        id: draft.id,
        contractId: draft.contractId,
        period: periodKey(draft.period),
        removed: generated.map((l: any) => entryOf(l, draft.period)),
        added: expectedEntries(toAdd, draft.period, contract.rentCurrency),
        totalBefore: totalOf(draft.lineItems),
        totalAfter: totalOf([...kept, ...toAdd]),
      };
      if (!apply) return { result: 'refreshed' as const, plan };

      await tx.liquidacionLineItem.deleteMany({ where: { liquidacionId: draft.id, id: { in: [...generatedIds] } } });
      const added = await this.writeExpectedLines(tx, draft, built, state.expected, kept, toAdd);
      const totals = await this.afterLinesChanged(tx, draft.id);
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Liquidacion',
        entityId: draft.id,
        tenantId,
        before: { total: draft.total.toString(), lineItems: auditJson(generated) },
        after: { total: totals.total.toString(), lineItems: auditJson(added) },
        metadata: {
          ...(trigger.kind === 'adjustment'
            ? {
                operation: 'refresh-after-adjustment',
                adjustmentId: trigger.adjustmentId,
                adjustmentDate: trigger.adjustmentDate.toISOString().slice(0, 10),
              }
            : { operation: trigger.kind === 'operation' ? trigger.operation : 'refresh-rent-lines-maintenance' }),
          ...(trigger.kind === 'maintenance' && trigger.origin ? { origin: trigger.origin } : {}),
          period: periodKey(draft.period),
          keptRentLineItems: auditJson(kept.filter(isRentLine)),
        },
      });
      return { result: 'refreshed' as const, plan };
    }
  }

  /**
   * Operación de mantenimiento, idempotente: recalcula contra el contrato actual cada borrador
   * (Borrador o Revisión) de la inmobiliaria, con la misma regla que un ajuste (`refreshDraft`: un
   * borrador que coincide con el contrato nunca cambia). La versión anterior del recálculo salteaba
   * los borradores con un alquiler cargado a mano y los dejaba con el alquiler viejo.
   *
   * Por defecto es una prueba (`dryRun: true`): devuelve lo que cambiaría y no escribe nada. Además,
   * en los dos modos, informa sin tocarlas las liquidaciones Aprobadas y Enviadas cuyo alquiler no
   * coincide con su contrato, para revisarlas a mano. Se corre al desplegar (docs/despliegue.md).
   */
  async recalculateDrafts(data: unknown = {}, origin?: Record<string, string>) {
    const { dryRun } = parseOrThrow(RecalculateDraftsSchema, data ?? {}, 'Invalid maintenance options');
    const tenantId = this.tenantContext.getTenantId()!;
    const drafts = await this.prisma.client.liquidacion.findMany({
      where: { status: { in: [LiquidacionStatus.Borrador, LiquidacionStatus.Revision] } },
      select: { id: true },
      orderBy: [{ period: 'asc' }, { id: 'asc' }],
    });
    const results: { id: string; result: RefreshResult; reason?: RefreshSkipReason }[] = [];
    const changes: RefreshPlan[] = [];
    const skippedDrafts: RefreshSkipped[] = [];
    const failed: BatchFailure[] = [];
    for (const draft of drafts) {
      try {
        const outcome = await this.refreshDraft(draft.id, tenantId, { kind: 'maintenance', ...(origin ? { origin } : {}) }, !dryRun);
        results.push({ id: draft.id, result: outcome.result, ...(outcome.skip ? { reason: outcome.skip.reason } : {}) });
        if (outcome.plan) changes.push(outcome.plan);
        if (outcome.skip) skippedDrafts.push(outcome.skip);
      } catch (error) {
        failed.push(this.failureOf(draft.id, error));
      }
    }
    const emittedNotConforming = await this.emittedNotConforming();
    const manualRentCharges = await this.manualRentCharges();
    // Lo que la próxima generación cobraría como corrección de un provisorio: se revisa antes de generar.
    const { items: nextDifferences, toReview } = await this.nextRentDifferences();
    const count = (result: RefreshResult) => results.filter((r) => r.result === result).length;
    const summary = {
      dryRun,
      candidates: drafts.length,
      refreshed: count('refreshed'),
      adopted: count('adopted'),
      unchanged: count('unchanged'),
      skipped: count('skipped'),
      failed: failed.length,
    };
    const emitted = { emittedNotConforming: emittedNotConforming.map((e) => e.id), failed, manualRentCharges: manualRentCharges.map((c: { id: string }) => c.id) };
    if (!dryRun) {
      await this.audit.record(this.prisma.client as any, {
        action: 'UPDATE',
        entity: 'Liquidacion',
        entityId: null,
        // `origin`: quién lo corrió fuera de la API (el comando de operación, con el equipo y el usuario del sistema).
        metadata: { operation: 'liquidacion.maintenance.recalculate-drafts', ...summary, ...emitted, ...(origin ? { origin } : {}) },
      });
    }
    this.logger.log('Drafts recalculated', { ...summary, emittedNotConforming: emittedNotConforming.length });
    return { ...summary, results, skippedDrafts, failed, changes, emittedNotConforming, manualRentCharges, nextDifferences, toReview };
  }

  /**
   * Cargos de una clase que termina como renglón de alquiler (`AjusteRetroactivo`) que no creó el
   * sistema: antes de este cambio se podían cargar a mano. Se informan, sin tocarlos, para
   * revisarlos antes de desplegar.
   */
  private manualRentCharges() {
    return this.prisma.client.pendingCharge.findMany({
      where: {
        kind: { in: [...SYSTEM_ONLY_CHARGE_KINDS] },
        OR: [{ sourceType: null }, { sourceType: { not: 'ContractAdjustment' } }],
      },
      select: { id: true, contractId: true, kind: true, description: true, amount: true, currency: true, status: true, imputedLiquidacionId: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  /** Aprobadas, Enviadas y Vencidas cuyo alquiler no coincide con su contrato (sin confirmación vigente); no las toca. */
  private async emittedNotConforming() {
    const rows = await this.prisma.client.liquidacion.findMany({
      where: { status: { in: [LiquidacionStatus.Aprobada, LiquidacionStatus.Enviada, LiquidacionStatus.Vencida] } },
      include: { lineItems: { orderBy: { sortOrder: 'asc' } } },
      orderBy: [{ period: 'asc' }, { id: 'asc' }],
    });
    if (rows.length === 0) return [];
    const defaults = await this.operationalDefaults.get(this.tenantContext.getTenantId()!);
    const contracts = await this.prisma.client.contract.findMany({
      where: { id: { in: [...new Set(rows.map((r: { contractId: string }) => r.contractId))] } },
      include: RENT_CONTRACT_INCLUDE,
    });
    const found = [];
    for (const row of rows) {
      const contract = contracts.find((c: { id: string }) => c.id === row.contractId) ?? null;
      let state: RentState | null = null;
      try {
        state = (await this.rentStateFrom(row, row.lineItems, contract, defaults)).state;
      } catch {
        state = null;
      }
      if (state && isApprovable(row, state)) continue;
      // Un mes que salió con un provisorio ya corregido lo resuelve la cuenta de la corrección.
      if (state?.provisionalCorrection) continue;
      found.push({
        id: row.id,
        contractId: row.contractId,
        period: periodKey(row.period),
        status: row.status,
        checkFailed: state === null,
        currentTotal: state?.currentTotal ?? totalOf(row.lineItems),
        restoredTotal: state?.restoredTotal ?? null,
        surplus: state?.comparison.surplus ?? [],
        missing: state?.comparison.missing ?? [],
        currencyMismatch: state?.currencyMismatch ?? false,
      });
    }
    return found;
  }

  /**
   * Recalcula, dentro de la transacción de quien llama (que ya bloqueó el contrato), el alquiler de
   * las liquidaciones editables (Borrador o Revisión) del contrato desde `fromPeriod`, con el contrato
   * tal como quedó en esa transacción: la entrega registrada acorta el último mes y el prorrateo se
   * aplica al borrador que ya estaba generado. Usa el mismo recálculo que un ajuste (`refreshDraft`:
   * se reemplazan los renglones del alquiler que armó el generador y nadie tocó, y queda la huella de
   * lo que corresponde). Un borrador cuyo alquiler se cargó a mano no se toca y se informa. Orden de
   * bloqueos: el contrato (de quien llama) y después cada liquidación. Devuelve los períodos
   * recalculados y los que quedaron como estaban.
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
      select: { id: true, period: true },
      orderBy: { period: 'asc' },
    });
    const out = { recalculated: [] as string[], kept: [] as string[] };
    for (const draft of drafts) {
      await this.lockLiquidacion(tx, tenantId, draft.id);
      // Los renglones se leen DESPUÉS del bloqueo: uno agregado a la vez no queda duplicado ni se pierde.
      const lines: { type: string; sourceType: string | null }[] = await tx.liquidacionLineItem.findMany({
        where: { liquidacionId: draft.id },
        select: { type: true, sourceType: true },
      });
      if (lines.some((l) => l.type === LineItemType.Alquiler && l.sourceType === MANUAL_SOURCE)) {
        out.kept.push(periodKey(draft.period));
        continue;
      }
      const { result } = await this.refreshDraftIn(tx, draft.id, tenantId, { kind: 'operation', operation });
      (result === 'skipped' ? out.kept : out.recalculated).push(periodKey(draft.period));
    }
    return out;
  }

  /**
   * Un ajuste aplicado después de emitir la liquidación de un mes en que ya regía (DEF-134).
   * Con la convención `Retroactivo` (de fábrica; pactable por contrato, `lateAdjustmentBilling`)
   * la diferencia de cada mes emitido queda como cargo `AjusteRetroactivo` para la próxima
   * liquidación. La diferencia es el alquiler del mes (con sus bonificaciones, prorrateo y
   * convención de mitad de mes) con el ajuste menos el mismo cálculo sin él. Con
   * `SinRetroactivo` el ajuste rige desde la próxima y no se cobra nada: una liquidación aprobada
   * entre que se aplicó el ajuste y que se recalcularon los borradores queda con el alquiler anterior
   * y sin diferencia, como manda esa convención. Una liquidación que ya salió con el alquiler
   * ajustado no lleva la diferencia. Devuelve cuántos cargos dejó.
   */
  async chargeLateAdjustment(event: AdjustmentAppliedEvent): Promise<number> {
    const emitted = await this.prisma.client.liquidacion.findMany({
      where: {
        contractId: event.contractId,
        period: { gte: monthOf(event.adjustmentDate) },
        status: {
          notIn: [LiquidacionStatus.Borrador, LiquidacionStatus.Revision, LiquidacionStatus.Anulada],
        },
        // Un mes aprobado antes del cambio (sin base guardada) no recibe cargos solo: se revisa a mano.
        approvedRentNet: { not: null },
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

    const without = contractWithout(contract, event.adjustmentId);
    if (!without) return 0;
    let charged = 0;
    const failed: BatchFailure[] = [];
    for (const liq of emitted) {
      // Cada liquidación por su lado: una que falla no deja sin cobrar la diferencia de las demás.
      try {
        if (await this.chargeLateDifference(event, liq, contract, without, defaults)) charged++;
      } catch (error) {
        failed.push(this.failureOf(liq.id, error));
      }
    }
    await this.recordFailures('charge-late-adjustment-failed', event.tenantId, event.contractId, failed);
    return charged;
  }

  /**
   * La diferencia del ajuste para una liquidación emitida. Con la fila bloqueada: una liquidación
   * que ya salió con el alquiler ajustado (porque se recalculó o se restableció antes de aprobarse)
   * no la lleva otra vez. El cargo dice de qué mes es la diferencia. Devuelve si dejó un cargo.
   */
  private async chargeLateDifference(event: AdjustmentAppliedEvent, liq: { id: string; period: Date }, contract: any, without: any, defaults: OperationalDefaults) {
    const delta = await this.lateDelta(liq, contract, without, defaults, event.tenantId);
    if (!delta || delta.isZero()) return false;
    const id = await this.charges.recordAdjustmentDifference({
      tenantId: event.tenantId,
      contract,
      adjustmentId: event.adjustmentId,
      description: `diferencia del ajuste del ${formatDateAR(event.adjustmentDate)} no incluida en la liquidación de ${periodKey(liq.period)}`,
      amount: delta.toFixed(2),
      forPeriod: liq.period,
    });
    return !!id;
  }

  /**
   * La diferencia de un ajuste para una liquidación emitida, o null si ya salió con el alquiler ajustado
   * (porque se recalculó o se restableció antes de aprobarse). Con `lockTenantId`, con la fila
   * bloqueada (el cobro); sin él, solo lee (la prueba del mantenimiento).
   */
  private async lateDelta(liq: { id: string; period: Date }, contract: any, without: any, defaults: OperationalDefaults, lockTenantId?: string) {
    const read = async (db: any) => {
      if (lockTenantId) await this.lockLiquidacion(db, lockTenantId, liq.id);
      const fresh = await db.liquidacion.findFirst({ where: { id: liq.id }, include: { lineItems: { orderBy: { sortOrder: 'asc' } } } });
      if (!fresh) return { adjusted: true, approvedAt: null };
      const { state } = await this.rentStateFrom(fresh, fresh.lineItems, contract, defaults, db);
      const adjusted = fresh.expectedRentHash === expectedHash(state.expected) || state.comparison.conforming;
      return { adjusted, approvedAt: (fresh.approvedAt ?? fresh.sentAt ?? fresh.createdAt ?? null) as Date | null };
    };
    const { adjusted, approvedAt } = lockTenantId ? await this.prisma.client.$transaction(read) : await read(this.prisma.client);
    if (adjusted) return null;
    // Con las reglas con que se aprobó el mes: un convenio retroactivo cargado después no cambia la
    // diferencia del ajuste (ni le invierte el signo).
    const asApproved = (c: any) => ({ ...endAsApproved(c, liq.period, approvedAt), termsVersions: termsAsOf(c.termsVersions ?? [], approvedAt, liq.period) });
    return (await this.rentNet(asApproved(contract), liq.period, defaults)).minus(await this.rentNet(asApproved(without), liq.period, defaults));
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
  private loadContractForRent(contractId: string, db: any = this.prisma.client) {
    return db.contract.findFirst({ where: { id: contractId }, include: RENT_CONTRACT_INCLUDE });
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
   * Devuelve a pendiente lo que la liquidación había tomado: las partes de boletas, los cargos
   * del centro de carga y los punitorios. Las diferencias de alquiler que traía dejan de contar
   * solas (se suman sobre liquidaciones no anuladas).
   * Corre en la transacción de quien anula o borra, y deja una fila de auditoría.
   */
  private async releaseSources(tx: any, liquidacionId: string, reason: 'annulled' | 'deleted', fromStatus: string) {
    const billParts = await this.serviceBills.release(tx, { liquidacionId });
    const charges = await this.charges.releaseFromLiquidation(tx, { liquidacionId });
    // Una liquidación anulada o borrada no cobra: sus punitorios vuelven a quedar pendientes.
    const penalties = await this.penalties.release(tx, liquidacionId);
    await this.audit.record(tx, {
      action: 'UPDATE',
      entity: 'Liquidacion',
      entityId: liquidacionId,
      // Las diferencias de alquiler que traía dejan de contar solas: se suman sobre liquidaciones no anuladas.
      metadata: { operation: `release-on-${reason}`, fromStatus, released: { billParts, charges, penalties } },
    });
  }

  /** Bloquea la fila (`lockLiquidacion`) y comprueba, ya bloqueada, que admite cambios en sus renglones. */
  private async lockEditable(tx: any, tenantId: string, liquidacionId: string) {
    await this.lockLiquidacion(tx, tenantId, liquidacionId);
    return this.ensureEditable(liquidacionId, tx);
  }

  /**
   * Bloquea la fila y comprueba que se puedan confirmar sus importes: en Borrador o Revisión, o
   * aprobada antes de existir la huella de sus renglones (se comprueba al enviarla).
   */
  private async lockConfirmable(tx: any, tenantId: string, liquidacionId: string) {
    await this.lockLiquidacion(tx, tenantId, liquidacionId);
    const liquidacion = await tx.liquidacion.findFirst({ where: { id: liquidacionId } });
    if (!liquidacion) {
      throw new NotFoundException({ error: 'LIQUIDACION_NOT_FOUND', message: 'La liquidación ya no existe.' });
    }
    if (!this.rentChecked(liquidacion)) {
      throw new BadRequestException({
        error: 'NOT_EDITABLE',
        message: 'Los importes solo se confirman con la liquidación en borrador o en revisión.',
      });
    }
    return liquidacion;
  }

  /**
   * Después de cambiar renglones, en la misma transacción: rehace los totales y, si había una
   * confirmación de importes que ya no corresponde al estado nuevo, la borra (la huella ya no la
   * deja valer; borrarla evita que reviva si el borrador vuelve a quedar igual).
   */
  private async afterLinesChanged(tx: any, liquidacionId: string) {
    const totals = await this.recalculateTotals(liquidacionId, tx);
    if (totals?.rentConfirmationHash) {
      const { state } = await this.rentStateIn(tx, totals);
      if (!hasValidConfirmation(totals, state)) {
        await tx.liquidacion.update({ where: { id: liquidacionId }, data: CLEARED_CONFIRMATION });
        await this.audit.record(tx, {
          action: 'UPDATE',
          entity: 'Liquidacion',
          entityId: liquidacionId,
          before: { rentConfirmationReason: totals.rentConfirmationReason, rentConfirmedById: totals.rentConfirmedById },
          metadata: { operation: 'liquidacion.rent-lines.confirmation-invalidated', fingerprint: state.fingerprint },
        });
      }
    }
    return totals;
  }

  /** A, B y su comparación para una liquidación, leyendo renglones y contrato con `tx`. */
  private async rentStateIn(tx: any, liquidacion: any) {
    const lines = await tx.liquidacionLineItem.findMany({
      where: { liquidacionId: liquidacion.id },
      orderBy: { sortOrder: 'asc' },
    });
    const contract = await this.loadContractForRent(liquidacion.contractId, tx);
    const defaults = await this.operationalDefaults.get(this.tenantContext.getTenantId()!);
    return { lines, contract, ...(await this.rentStateFrom(liquidacion, lines, contract, defaults, tx)) };
  }

  /**
   * Lo que corresponde por contrato (A, con la misma función que la generación y sin efectos) frente
   * a lo que tiene el borrador (B). `built` es lo que armaría el generador, o null si el contrato no
   * liquida ese período (entonces A no tiene renglones).
   */
  private async rentStateFrom(
    liquidacion: { id?: string; period: Date; currency?: string; isProvisional?: boolean },
    lines: any[],
    contract: any,
    defaults: OperationalDefaults,
    db: any = this.prisma.client,
  ): Promise<{ state: RentState; built: BuiltLiquidation | null }> {
    let result: ReturnType<typeof buildLiquidation> | null;
    try {
      result = contract ? buildLiquidation(await this.rentInput(contract, liquidacion.period, defaults, db)) : null;
    } catch (error) {
      // Falla cerrado: sin poder calcular lo que corresponde, la liquidación no avanza.
      this.logger.error('Rent check failed', { liquidacionId: liquidacion.id, error: (error as Error).message });
      throw new ConflictException({
        error: RENT_CHECK_FAILED,
        message: 'No se pudo comparar el alquiler de la liquidación con su contrato: revisá las reglas y los ajustes del contrato.',
        liquidacionId: liquidacion.id,
      });
    }
    const built = result && !result.skipped ? result : null;
    const expected = built ? expectedEntries(built.lines, liquidacion.period, contract.rentCurrency) : [];
    const currencyMismatch = !!contract && !!liquidacion.currency && contract.rentCurrency !== liquidacion.currency;
    // Un provisorio corregido: la liquidación salió con el provisorio y el mes está en el tramo de su
    // definitivo (un convenio que cambió el alquiler no lo es).
    const cover = built && liquidacion.isProvisional ? coveringFinal(contract.adjustments ?? [], contract.termsVersions ?? [], liquidacion.period, null) : null;
    const provisionalNet = cover
      ? (await this.netOf({ ...contract, adjustments: (contract.adjustments ?? []).filter((a: any) => a.id !== cover.final.id) }, liquidacion.period, defaults, db)).toFixed(2)
      : null;
    const state = rentStateOf({
      period: liquidacion.period,
      lines,
      expected,
      contractBillsPeriod: !!built,
      currencyMismatch,
      provisionalCorrection: !!cover,
      provisionalNet,
    });
    return { built, state };
  }

  /** 409 cuando la moneda del contrato ya no es la de la liquidación: no se compara ni se restablece. */
  private assertSameCurrency(liquidacion: { id: string; currency: string }, contract: any, state: RentState) {
    if (!state.currencyMismatch) return;
    throw new ConflictException({
      error: CONTRACT_CURRENCY_CHANGED,
      message: `El contrato pasó a cobrar en ${contract?.rentCurrency} y esta liquidación está en ${liquidacion.currency}: eliminá el borrador y volvé a generarlo.`,
      liquidacionId: liquidacion.id,
      contractCurrency: contract?.rentCurrency ?? null,
      liquidacionCurrency: liquidacion.currency,
    });
  }

  /**
   * Escribe los renglones que corresponden por contrato (los que dependen del alquiler, tal como los
   * arma el generador) primero y deja después los que se conservan, en el orden que tenían. Anota
   * la huella de lo escrito y el tipo de liquidación (mensual o pago a cuenta). Devuelve lo creado.
   */
  private async writeExpectedLines(
    tx: any,
    liquidacion: any,
    built: BuiltLiquidation | null,
    expected: RentEntry[],
    kept: any[],
    lines: BuiltLine[] = (built?.lines ?? []).filter((l) => l.rentOrigin !== null),
  ) {
    await tx.liquidacionLineItem.createMany({
      data: lines.map((l, i) => ({
        tenantId: liquidacion.tenantId,
        liquidacionId: liquidacion.id,
        type: l.type,
        description: l.description,
        amount: l.amount,
        currency: liquidacion.currency,
        sortOrder: i,
        commissionable: l.commissionable,
        beneficiary: l.beneficiary,
        sourceType: l.sourceType,
        sourceId: l.sourceId,
        rentOrigin: l.rentOrigin,
      })),
    });
    for (const [i, line] of kept.entries()) {
      await tx.liquidacionLineItem.update({ where: { id: line.id }, data: { sortOrder: lines.length + i } });
    }
    await tx.liquidacion.update({
      where: { id: liquidacion.id },
      data: {
        expectedRentHash: expectedHash(expected),
        // El tipo (mensual o pago a cuenta) sigue al alquiler del mes: cambia solo si se escribió.
        ...(built && lines.some((l) => l.rentOrigin === RentLineOrigin.Rent)
          ? { kind: built.kind, isProvisional: built.isProvisional }
          : {}),
      },
    });
    const keptIds = new Set(kept.map((l) => l.id));
    const all = await tx.liquidacionLineItem.findMany({ where: { liquidacionId: liquidacion.id }, orderBy: { sortOrder: 'asc' } });
    return all.filter((l: any) => !keptIds.has(l.id));
  }

  /** Lo que acompaña un 409 por el alquiler: qué sobra, qué falta y los totales. */
  private rentConflictDetail(liquidacionId: string, state: RentState) {
    return {
      liquidacionId,
      fingerprint: state.fingerprint,
      surplus: state.comparison.surplus,
      missing: state.comparison.missing,
      currentTotal: state.currentTotal,
      restoredTotal: state.restoredTotal,
    };
  }

  /**
   * La comprobación del alquiler en una transición, con la fila ya bloqueada y los renglones
   * releídos. Un borrador que avanza hacia Aprobada o más allá tiene que coincidir con el contrato
   * o tener una confirmación vigente de estos importes; al aprobar queda la huella de los renglones.
   * Al enviar una aprobada, los renglones tienen que ser los que se aprobaron. Devuelve lo que la
   * transición tiene que guardar.
   */
  private async assertRentLinesForTransition(tx: any, fresh: any, toStatus: LiquidacionStatus) {
    const advances = ![LiquidacionStatus.Borrador, LiquidacionStatus.Revision, LiquidacionStatus.Anulada].includes(toStatus);
    if (!advances) return {};
    const lines = fresh.lineItems ?? [];
    const approvedBefore = fresh.status === LiquidacionStatus.Aprobada;
    if (approvedBefore && fresh.approvedLinesHash) {
      if (linesHash(lines) !== fresh.approvedLinesHash) {
        throw new ConflictException({
          error: LINES_CHANGED_AFTER_APPROVAL,
          message: 'Los renglones de la liquidación cambiaron después de aprobarla: no se envía.',
          liquidacionId: fresh.id,
        });
      }
      return {};
    }
    // Un borrador que se aprueba, o una aprobada antes de existir la huella de sus renglones.
    if (!isEditableStatus(fresh.status) && !approvedBefore) return {};
    const contract = await this.loadContractForRent(fresh.contractId, tx);
    const defaults = await this.operationalDefaults.get(this.tenantContext.getTenantId()!);
    const { state } = await this.rentStateFrom(fresh, lines, contract, defaults, tx);
    this.assertSameCurrency(fresh, contract, state);
    if (!isApprovable(fresh, state)) {
      let message = 'El alquiler o las bonificaciones del borrador no son los que corresponden por contrato: restablecé lo calculado o pedí que se confirmen estos importes con un motivo.';
      if (fresh.rentConfirmationHash) {
        message = 'El alquiler o las bonificaciones del borrador cambiaron después de la confirmación: restablecé lo calculado o pedí que se confirmen de nuevo estos importes.';
      } else if (approvedBefore) {
        message = 'Esta liquidación se aprobó antes de comparar el alquiler con el contrato y no coincide: no se envía hasta que Admin o Gerente confirme estos importes con un motivo. Si no corresponden, se puede anular; el período queda sin liquidación y lo que corresponda cobrar se resuelve aparte.';
      }
      throw new ConflictException({ error: RENT_LINES_NOT_CONFORMING, message, ...this.rentConflictDetail(fresh.id, state) });
    }
    if (approvedBefore) return {};
    // La base de la corrección de un provisorio de este mes: lo que correspondía por contrato al
    // aprobar, o lo confirmado si se pidió cobrar la diferencia con el definitivo.
    const collects = !state.comparison.conforming && !!fresh.rentConfirmationCollectsDifference && state.provisionalCorrection;
    return {
      approvedLinesHash: linesHash(lines),
      // Con la casilla, la base es lo que correspondía con el provisorio: queda pendiente solo esa diferencia.
      approvedRentNet: collects && state.provisionalNet !== null ? state.provisionalNet : netOf(state.expected).toFixed(2),
      approvedAt: new Date(),
    };
  }

  /**
   * Una liquidación cuyo alquiler se compara con el contrato: las editables (Borrador y Revisión) y
   * las aprobadas antes de existir la huella de sus renglones, que se comprueban al enviarse.
   */
  private rentChecked(row: { status: string; approvedLinesHash?: string | null }): boolean {
    return isEditableStatus(row.status) || (row.status === LiquidacionStatus.Aprobada && !row.approvedLinesHash);
  }

  /**
   * El alquiler de cada liquidación frente al contrato (`rentCheck`); null en las que no se comparan.
   * Si para una fila no se puede calcular, esa fila sale marcada (`checkFailed`) y sigue sin poder
   * aprobarse; el listado no cae.
   */
  private async rentChecksFor(rows: any[]) {
    const checked = rows.filter((r) => this.rentChecked(r));
    if (checked.length === 0) return rows.map(() => null);
    const defaults = await this.operationalDefaults.get(this.tenantContext.getTenantId()!);
    const contracts = await this.prisma.client.contract.findMany({
      where: { id: { in: [...new Set(checked.map((r) => r.contractId as string))] } },
      include: RENT_CONTRACT_INCLUDE,
    });
    const userIds = [...new Set(checked.flatMap((r) => (r.rentConfirmedById ? [r.rentConfirmedById as string] : [])))];
    const users: { id: string; firstName: string; lastName: string }[] =
      userIds.length > 0
        ? await this.prisma.client.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true } })
        : [];
    const checks = [];
    for (const row of rows) {
      if (!this.rentChecked(row)) {
        checks.push(null);
        continue;
      }
      const contract = contracts.find((c: { id: string }) => c.id === row.contractId) ?? null;
      try {
        const { state } = await this.rentStateFrom(row, row.lineItems ?? [], contract, defaults);
        checks.push(rentCheckView(row, state, users));
      } catch {
        checks.push(failedRentCheckView());
      }
    }
    return checks;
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
            error: 'BULK_DISCOUNT_EXCESS', params: { excessMoney: String(excess), currency: 'ARS' },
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
    const results: { id: string; ok: boolean; error?: string; message?: string; params?: unknown; detail?: unknown }[] = [];
    for (const id of [...new Set(ids)]) {
      try {
        await run(id);
        results.push({ id, ok: true });
      } catch (error) {
        const body = (error as { getResponse?: () => unknown }).getResponse?.() as
          | { error?: string; message?: string; params?: unknown; detail?: unknown }
          | undefined;
        results.push({
          id,
          ok: false,
          error: body?.error ?? 'UNEXPECTED_ERROR',
          message: body?.message ?? (error as Error).message,
          // Los datos del error viajan con la falla: la pantalla traduce el código con ellos.
          ...(body?.params === undefined ? {} : { params: body.params }),
          ...(body?.detail === undefined ? {} : { detail: body.detail }),
        });
        this.logger.error(`Bulk ${action} failed for item`, { liquidacionId: id, error: (error as Error).message });
      }
    }
    const processed = results.filter((r) => r.ok).length;
    const failures = results
      .filter((r) => !r.ok)
      .map(({ id, error, message, params, detail }) => ({
        id,
        error: error!,
        message: message!,
        ...(params === undefined ? {} : { params }),
        ...(detail === undefined ? {} : { detail }),
      }));
    this.logger.log(`Bulk ${action} completed`, { processed, failed: failures.length, total: results.length });
    return { processed, failed: failures.length, total: results.length, failures };
  }

  /**
   * Una liquidación de un mes posterior al fin de un contrato cerrado no avanza hacia la emisión (Revisión, Aprobada
   * o Enviada): se anula. Cubre lo que quedó de antes de que la rescisión fijara el fin real; un cierre nuevo ya no
   * deja borradores después del fin. Lee el contrato sin bloquearlo (orden de bloqueos: contrato antes que
   * liquidación); la rescisión no termina mientras exista un borrador posterior, así que no hay carrera.
   */
  private async assertWithinContractEnd(tx: any, liquidacionId: string, toStatus: LiquidacionStatus) {
    if (![LiquidacionStatus.Revision, LiquidacionStatus.Aprobada, LiquidacionStatus.Enviada].includes(toStatus)) return;
    const row = await tx.liquidacion.findFirst({
      where: { id: liquidacionId },
      select: { period: true, contract: { select: { status: true, isActive: true, closedAt: true, actualEndDate: true, terminationDate: true } } },
    });
    const end = row?.contract ? closedBillingEnd(row.contract) : null;
    if (!end || new Date(row.period).getTime() <= monthOf(end).getTime()) return;
    throw new ConflictException({
      error: 'SETTLEMENT_AFTER_CONTRACT_END', params: { endDate: dayParam(end) },
      message: `El contrato terminó el ${end.toISOString().slice(0, 10)}: esta liquidación es de un mes posterior y no se emite. Anulala.`,
      contractEnd: end.toISOString().slice(0, 10),
    });
  }
}
