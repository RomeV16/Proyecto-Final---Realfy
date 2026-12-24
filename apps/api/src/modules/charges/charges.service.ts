import { lockContract, runLocked } from '../contracts/contract-editable-fields';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { assertNotDeleted, assertPropertyActive } from '../../common/errors/assert-active';
import { includeDeleted } from '../../common/prisma/soft-delete';
import {
  AgencyExpenseSchema,
  BulkPendingChargesSchema,
  CancelDifferenceChargeSchema,
  CashCategory,
  CashDirection,
  ChargeTarget,
  CommissionType,
  CreatePendingChargeSchema,
  LineBeneficiary,
  LiquidacionStatus,
  Money,
  PendingChargeFilterSchema,
  PendingChargeKind,
  PendingChargeStatus,
  UpdatePendingChargeSchema,
  UpfrontBasis,
  calculateCommission,
  pendingChargeLine,
  requiresUpfront,
  signedChargeAmount,
  splitInstallments,
  todayInAR,
  SYSTEM_ONLY_CHARGE_KINDS,
  UserRole,
} from '@realfy/shared';
import type { CreatePendingChargeInput, LiquidationExtraLine } from '@realfy/shared';
import { randomUUID } from 'crypto';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { parseOrThrow } from '../../common/validation/zod';
import { OperationalDefaultsService } from '../tenants/operational-defaults.service';
import { pickTermsAt, resolveRule } from '../contracts/contract-terms';
import { CashService } from '../cash/cash.service';
import Decimal from 'decimal.js';
import { byCode } from '../../common/compare';
import { isOldRentCharge, monthKey, OLD_LATE_CHARGE_MONTH } from './old-rent-charge';
import { markLegacyPendingStale } from '../../common/legacy-review/legacy-pending-stale';
import { withParams } from '../../common/errors/error-params';

type Db = any;

export type BulkChargeRowResult =
  | { index: number; status: 'created'; chargeIds: string[] }
  | { index: number; status: 'error'; error: { code: string; message: string; params?: unknown; detail?: unknown } };

const notFound = (error: string, message: string) => new NotFoundException({ error, message });
const conflict = (error: string, message: string) => new ConflictException({ error, message });
const badRequest = (error: string, message: string) => new BadRequestException({ error, message });

const dayStart = (value: string): Date => new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
const monthStart = (date: Date): Date => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
const addMonths = (date: Date, months: number): Date =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));

/** "YYYY-MM" (o una fecha) -> primer día del mes, a medianoche UTC. */
const parsePeriod = (value: string): Date => monthStart(dayStart(value.length === 7 ? `${value}-01` : value));

const INCLUDE = {
  property: { select: { id: true, title: true } },
  contract: { select: { id: true, propertyId: true, status: true } },
  lessor: { select: { id: true, firstName: true, lastName: true } },
} as const;

/**
 * Centro de carga: gastos y cargos puntuales del mes que se imputan una sola vez,
 * al inquilino en su próxima liquidación o al locador en su próximo estado
 * (ADR-0010). Un cargo al inquilino que supera el umbral de anticipo no entra solo
 * en la liquidación: queda marcado para pedir el anticipo.
 */
@Injectable()
export class ChargesService {
  private readonly logger = new Logger(ChargesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
    private readonly operationalDefaults: OperationalDefaultsService,
    private readonly cash: CashService,
  ) {}

  // ─── Lectura ────────────────────────────────────────

  async findAll(query: unknown) {
    const filters = parseOrThrow(PendingChargeFilterSchema, query, 'Invalid filter parameters');
    const where: Record<string, unknown> = {};
    if (filters.contractId) where.contractId = filters.contractId;
    if (filters.propertyId) where.propertyId = filters.propertyId;
    if (filters.status) where.status = { in: filters.status };
    if (filters.chargedTo) where.chargedTo = { in: filters.chargedTo };
    if (filters.kind) where.kind = { in: filters.kind };
    if (filters.requiresUpfront !== undefined) where.requiresUpfront = filters.requiresUpfront;
    if (filters.period) {
      const from = parsePeriod(filters.period);
      const to = addMonths(from, 1);
      where.OR = [
        { targetPeriod: { gte: from, lt: to } },
        { targetPeriod: null, incurredAt: { gte: from, lt: to } },
      ];
    }
    const [items, total] = await Promise.all([
      this.prisma.client.pendingCharge.findMany({
        where,
        include: INCLUDE,
        orderBy: [{ incurredAt: 'desc' }, { createdAt: 'desc' }, { installmentNo: 'asc' }],
        skip: (filters.page - 1) * filters.limit,
        take: filters.limit,
      }),
      this.prisma.client.pendingCharge.count({ where }),
    ]);
    return { items, total, page: filters.page, limit: filters.limit, totalPages: Math.ceil(total / filters.limit) };
  }

  async findOne(id: string) {
    const charge = await this.prisma.client.pendingCharge.findFirst({ where: { id }, include: INCLUDE });
    if (!charge) throw notFound('CHARGE_NOT_FOUND', 'Charge not found');
    return charge;
  }

  // ─── Alta ───────────────────────────────────────────

  /**
   * Carga un cargo; con cuotas crea uno por mes (mayor resto). Devuelve todos
   * los cargos creados. Cada uno decide por su importe si pide anticipo.
   */
  /**
   * Un crédito al inquilino (importe negativo) fuera de una devolución es una nota de crédito: baja la
   * liquidación como un descuento de otro módulo, fuera de la comparación del alquiler. Lo carga Admin
   * o Gerente, con su motivo (queda en las notas y en la auditoría); una devolución lo es siempre.
   */
  private assertCreditAllowed(kind: PendingChargeKind, chargedTo: ChargeTarget, amount: string, creditReason?: string | null) {
    if (kind === PendingChargeKind.Devolucion || chargedTo !== ChargeTarget.Inquilino) return;
    if (!new Money(String(amount)).isNegative()) return;
    if (!creditReason) {
      throw badRequest(
        'CREDIT_NEEDS_REASON',
        'A credit to the tenant outside a refund is a credit note: it needs a reason and an Admin or Manager',
      );
    }
    if (!this.tenantContext.hasAnyRole([UserRole.Admin, UserRole.Gerente])) {
      throw new ForbiddenException({
        error: 'CREDIT_NEEDS_MANAGER',
        message: 'Only an Admin or Manager can enter a credit to the tenant outside a refund',
      });
    }
  }

  async create(data: unknown): Promise<{ items: any[] }> {
    const input = parseOrThrow(CreatePendingChargeSchema, data, 'Invalid charge data');
    this.assertCreditAllowed(input.kind as PendingChargeKind, input.chargedTo as ChargeTarget, input.amount, input.creditReason);
    await this.assertScopeActive(input);
    const items = await runLocked(this.prisma, (tx: Db) => this.createIn(tx, input));
    return { items };
  }

  /**
   * Crea los cargos de un alta ya validada dentro de la transacción de quien llama
   * (la imputación de una incidencia lo usa para que el cargo y la marca de
   * imputado sean atómicos). Con `settled` el cargo nace Imputado: ya está
   * resuelto (la inmobiliaria absorbe un gasto que ya salió de su caja) y ninguna
   * liquidación ni estado lo toma.
   */
  async createIn(
    tx: Db,
    input: CreatePendingChargeInput & { sourceType?: string | null; sourceId?: string | null },
    opts: { settled?: boolean } = {},
  ): Promise<any[]> {
    const tenantId = this.tenantContext.getTenantId()!;
    // El contrato se bloquea antes de escribir el cargo: un PATCH de propiedad o de moneda a la vez ve el cargo o espera.
    // (Un cargo a un contrato cerrado sigue valiendo: un daño se detecta después de la entrega.)
    if (input.contractId) await lockContract(tx, tenantId, input.contractId);
    const { propertyId, contract } = await this.resolveScope(input);
    if (input.lessorPersonId) {
      // Con contrato, o derivado de un registro que ya existe (la imputación de una reparación), el
      // cargo se acepta aunque el locador se haya eliminado después; sin eso es un vínculo nuevo.
      const person = await this.prisma.client.person.findFirst({
        where: { id: input.lessorPersonId, ...includeDeleted() },
        select: { id: true, deletedAt: true },
      });
      if (!person) throw notFound('PERSON_NOT_FOUND', 'Lessor person not found');
      if (!contract && !(input as { sourceType?: string | null }).sourceType) assertNotDeleted(person, 'person');
    }

    const kind = input.kind as PendingChargeKind;
    const total = signedChargeAmount(kind, input.amount);
    const parts = splitInstallments(total, input.installments);
    const incurredAt = dayStart(input.incurredAt);
    // Con cuotas sin mes elegido, la primera va a la próxima liquidación y las demás una por mes.
    const firstPeriod = input.targetPeriod
      ? parsePeriod(input.targetPeriod)
      : input.installments > 1
        ? monthStart(incurredAt)
        : null;
    const groupId = input.installments > 1 ? randomUUID() : null;
    const beneficiary =
      kind === PendingChargeKind.HonorarioGestion ? LineBeneficiary.Inmobiliaria : input.beneficiary;
    const upfront =
      input.chargedTo === ChargeTarget.Inquilino && !opts.settled
        ? await this.upfrontEvaluator(tenantId, contract, input.currency, incurredAt)
        : null;

    const created: any[] = [];
    for (const [index, amount] of parts.entries()) {
      const row = await tx.pendingCharge.create({
        data: {
          tenantId,
          propertyId,
          contractId: contract?.id ?? null,
          chargedTo: input.chargedTo,
          lessorPersonId: input.lessorPersonId ?? null,
          kind,
          description: input.description,
          amount,
          currency: input.currency,
          beneficiary,
          incurredAt,
          targetPeriod: firstPeriod ? addMonths(firstPeriod, index) : null,
          requiresUpfront: upfront ? upfront(amount) : false,
          installmentNo: index + 1,
          installmentOf: parts.length,
          installmentGroupId: groupId,
          sourceType: input.sourceType ?? null,
          sourceId: input.sourceId ?? null,
          notes: input.notes ?? null,
          creditReason: input.creditReason ?? null,
          createdById: this.tenantContext.getUserId() ?? null,
          ...(opts.settled ? { status: PendingChargeStatus.Imputado, imputedAt: new Date() } : {}),
        },
        include: INCLUDE,
      });
      await this.audit.record(tx, { action: 'CREATE', entity: 'PendingCharge', entityId: row.id, after: snapshot(row) });
      created.push(row);
    }
    this.logger.log('Charge created', { propertyId, contractId: contract?.id, count: created.length });
    return created;
  }

  /** Carga una planilla: cada fila se valida y se guarda por separado, y se informa el resultado de cada una. */
  async bulk(data: unknown): Promise<{ results: BulkChargeRowResult[]; created: number; failed: number }> {
    const { rows } = parseOrThrow(BulkPendingChargesSchema, data, 'Invalid bulk charges');
    const results: BulkChargeRowResult[] = [];
    for (const [index, row] of rows.entries()) {
      try {
        const { items } = await this.create(row);
        results.push({ index, status: 'created', chargeIds: items.map((c) => c.id) });
      } catch (error) {
        const body = (error as { getResponse?: () => any }).getResponse?.();
        const detail = body?.details?.[0];
        results.push({
          index,
          status: 'error',
          error: {
            code: body?.error ?? 'CHARGE_ERROR',
            message: detail?.message ? `${detail.path?.join?.('.') ?? ''} ${detail.message}`.trim() : (body?.message ?? 'Error'),
            ...(body?.params === undefined ? {} : { params: body.params }),
            ...(body?.detail === undefined ? {} : { detail: body.detail }),
          },
        });
      }
    }
    const created = results.filter((r) => r.status === 'created').length;
    return { results, created, failed: results.length - created };
  }

  // ─── Cambios ────────────────────────────────────────

  /**
   * Corrige un cargo Pendiente. Si cambia el importe se vuelve a evaluar el
   * anticipo, salvo que el pedido lo indique: `requiresUpfront: false` fuerza
   * a imputarlo en la liquidación aunque supere el umbral.
   */
  async update(id: string, data: unknown) {
    const input = parseOrThrow(UpdatePendingChargeSchema, data, 'Invalid charge data');
    const tenantId = this.tenantContext.getTenantId()!;
    const current = await this.findOne(id);
    this.assertPending(current, 'CHARGE_NOT_EDITABLE');

    const patch: Record<string, unknown> = {};
    if (input.description !== undefined) patch.description = input.description;
    if (input.notes !== undefined) patch.notes = input.notes;
    if (input.creditReason) patch.creditReason = input.creditReason;
    if (input.incurredAt !== undefined) patch.incurredAt = dayStart(input.incurredAt);
    if (input.targetPeriod !== undefined) patch.targetPeriod = input.targetPeriod ? parsePeriod(input.targetPeriod) : null;
    if (input.beneficiary !== undefined) {
      patch.beneficiary =
        current.kind === PendingChargeKind.HonorarioGestion ? LineBeneficiary.Inmobiliaria : input.beneficiary;
    }
    if (input.amount !== undefined) {
      // La diferencia de un ajuste la calcula el sistema: no se corrige a mano, solo se cancela.
      if (SYSTEM_ONLY_CHARGE_KINDS.includes(current.kind as PendingChargeKind)) {
        throw conflict('CHARGE_CREATED_BY_SYSTEM', 'The amount of a charge created by the system cannot be edited; cancel it instead');
      }
      // Un crédito que ya tenía su motivo lo conserva; uno nuevo lo pide.
      this.assertCreditAllowed(current.kind as PendingChargeKind, current.chargedTo as ChargeTarget, input.amount, input.creditReason ?? current.creditReason);
      patch.amount = signedChargeAmount(current.kind, input.amount);
    }

    if (input.requiresUpfront !== undefined) {
      if (input.requiresUpfront && current.chargedTo !== ChargeTarget.Inquilino) {
        throw badRequest('UPFRONT_NOT_APPLICABLE', 'Only a charge to the tenant can require an upfront payment');
      }
      patch.requiresUpfront = input.requiresUpfront;
    } else if (input.amount !== undefined && current.chargedTo === ChargeTarget.Inquilino) {
      const contract = await this.prisma.client.contract.findFirst({
        where: { id: current.contractId ?? undefined },
        include: { commission: true, termsVersions: true },
      });
      const evaluate = await this.upfrontEvaluator(tenantId, contract, current.currency, current.incurredAt);
      patch.requiresUpfront = evaluate(patch.amount as string);
    }

    const updated = await this.prisma.client.$transaction(async (tx: Db) => {
      const result = await tx.pendingCharge.updateMany({
        where: { id, status: PendingChargeStatus.Pendiente },
        data: patch,
      });
      if (result.count !== 1) throw conflict('CHARGE_NOT_EDITABLE', 'The charge is no longer pending');
      const row = await tx.pendingCharge.findFirst({ where: { id }, include: INCLUDE });
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'PendingCharge',
        entityId: id,
        before: snapshot(current),
        after: snapshot(row),
      });
      return row;
    });
    return updated;
  }

  /** Anula un cargo Pendiente (no se borra: queda en el historial). */
  /**
   * Anula un cargo Pendiente. Uno de diferencia de alquiler (ajuste retroactivo con su mes, creado
   * por el sistema) es una decisión sobre ese mes: lo anula Admin o Gerente con motivo, y queda como
   * saldo del mes (quién, cuándo y por qué), que se puede deshacer como cualquier saldo.
   */
  async cancel(id: string, data: unknown = {}) {
    const current = await this.findOne(id);
    if (isOldRentCharge(current)) return this.cancelOldRentCharge(current, data);
    const isDifference =
      current.kind === PendingChargeKind.AjusteRetroactivo && current.sourceType === 'ContractAdjustment' && !!current.forPeriod && !!current.contractId;
    if (!isDifference) return this.transition(id, 'CHARGE_NOT_CANCELLABLE', { status: PendingChargeStatus.Anulado });
    if (!this.tenantContext.hasAnyRole([UserRole.Admin, UserRole.Gerente])) {
      throw new ForbiddenException({
        error: 'DIFFERENCE_CANCEL_NEEDS_MANAGER',
        message: 'Only an Admin or Manager can cancel a rent difference charge: it settles that month',
      });
    }
    const { reason } = parseOrThrow(CancelDifferenceChargeSchema, data ?? {}, 'Invalid cancellation');
    if (current.status !== PendingChargeStatus.Pendiente) throw withParams(conflict('CHARGE_NOT_CANCELLABLE', `The charge is ${current.status}, not Pendiente`), { status: current.status });
    return runLocked(this.prisma, async (tx: Db) => {
      // Con el contrato bloqueado primero (`lockContract`), como las demás decisiones sobre la diferencia de un mes.
      await lockContract(tx, this.tenantContext.getTenantId()!, current.contractId!);
      const live = await tx.rentDifferenceSettlement.findFirst({ where: { contractId: current.contractId, period: current.forPeriod, revokedAt: null } });
      if (live) {
        throw conflict('MONTH_ALREADY_SETTLED', 'That month already has a live settlement: undo it before cancelling another difference charge of the month');
      }
      const result = await tx.pendingCharge.updateMany({ where: { id, status: PendingChargeStatus.Pendiente }, data: { status: PendingChargeStatus.Anulado } });
      if (result.count !== 1) throw conflict('CHARGE_NOT_CANCELLABLE', 'The charge changed while it was being updated');
      // Un mes anterior al cambio (aprobado sin la base) lo convirtió en cargo una persona: anular el cargo
      // deshace esa decisión y el mes vuelve a la lista a revisar, sin saldarlo, para resolverlo de nuevo.
      if (await this.legacyMonths(tx, current.contractId!).then((months) => months.includes(monthKey(current.forPeriod!)))) {
        // El mes vuelve a la lista: el conteo guardado de ese contrato queda viejo (lo vuelve a contar quien lo lea).
        await markLegacyPendingStale(tx, this.tenantContext.getTenantId()!, current.contractId!);
        const row = await tx.pendingCharge.findFirst({ where: { id }, include: INCLUDE });
        await this.audit.record(tx, {
          action: 'UPDATE',
          entity: 'PendingCharge',
          entityId: id,
          before: snapshot(current),
          after: snapshot(row),
          metadata: { operation: 'pending-charge-cancel-legacy-difference', reason, period: monthKey(current.forPeriod!) },
        });
        return row;
      }
      const settlement = await tx.rentDifferenceSettlement.create({
        data: {
          tenantId: this.tenantContext.getTenantId()!,
          contractId: current.contractId,
          period: current.forPeriod,
          reason: `Cargo de la diferencia anulado: ${reason}`,
          settledById: this.tenantContext.getUserId() ?? null,
          pendingChargeId: id,
          active: true,
        },
      });
      const row = await tx.pendingCharge.findFirst({ where: { id }, include: INCLUDE });
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'PendingCharge',
        entityId: id,
        before: snapshot(current),
        after: snapshot(row),
        metadata: { operation: 'pending-charge-cancel-difference', reason, settlementId: settlement.id },
      });
      return row;
    });
  }

  /** Los meses (`YYYY-MM`) del contrato emitidos antes del cambio: sin la base guardada al aprobarlos. */
  private async legacyMonths(tx: Db, contractId: string): Promise<string[]> {
    const rows: { period: Date }[] = await tx.liquidacion.findMany({
      where: {
        contractId,
        approvedRentNet: null,
        status: { notIn: [LiquidacionStatus.Borrador, LiquidacionStatus.Revision, LiquidacionStatus.Anulada] },
      },
      select: { period: true },
    });
    return rows.map((r) => monthKey(r.period));
  }

  /**
   * Anula un cargo del mecanismo anterior (ajuste retroactivo del sistema sin mes). La revisión de los
   * meses anteriores al cambio lo descuenta del mes que dice su descripción («probablemente ya cobrado»)
   * o lo muestra como posible en los meses desde su ajuste: es una decisión sobre esos meses, de Admin o
   * Gerente con motivo. Si alguno de esos meses ya se resolvió (saldado o convertido en cargo) con el cargo
   * a la vista, anularlo dejaría la cuenta corta sin aviso: responde 409 con los meses, y primero se
   * deshace la resolución (deshacer el saldo, o anular el cargo de la diferencia, que devuelve el mes a la
   * lista), se anula el cargo viejo y se vuelve a resolver el mes.
   */
  private async cancelOldRentCharge(current: any, data: unknown) {
    if (!this.tenantContext.hasAnyRole([UserRole.Admin, UserRole.Gerente])) {
      throw new ForbiddenException({
        error: 'OLD_CHARGE_CANCEL_NEEDS_MANAGER',
        message: 'Only an Admin or Manager can cancel a charge of the previous mechanism: the review of the months before the change counts it',
      });
    }
    const { reason } = parseOrThrow(CancelDifferenceChargeSchema, data ?? {}, 'Invalid cancellation');
    if (current.status !== PendingChargeStatus.Pendiente) throw withParams(conflict('CHARGE_NOT_CANCELLABLE', `The charge is ${current.status}, not Pendiente`), { status: current.status });
    return runLocked(this.prisma, async (tx: Db) => {
      await lockContract(tx, this.tenantContext.getTenantId()!, current.contractId);
      const attributed = OLD_LATE_CHARGE_MONTH.exec(current.description ?? '')?.[1];
      let months = await this.legacyMonths(tx, current.contractId);
      if (attributed) {
        months = months.filter((m) => m === attributed);
      } else {
        // Sin mes en la descripción, la revisión lo muestra como posible desde el mes de su ajuste.
        const adjustment = current.sourceId ? await tx.contractAdjustment.findFirst({ where: { id: current.sourceId }, select: { adjustmentDate: true } }) : null;
        if (adjustment) months = months.filter((m) => m >= monthKey(adjustment.adjustmentDate));
      }
      const [settled, converted] = await Promise.all([
        tx.rentDifferenceSettlement.findMany({ where: { contractId: current.contractId, revokedAt: null }, select: { period: true } }),
        tx.pendingCharge.findMany({
          where: { contractId: current.contractId, kind: PendingChargeKind.AjusteRetroactivo, sourceType: 'ContractAdjustment', forPeriod: { not: null }, status: { not: PendingChargeStatus.Anulado } },
          select: { forPeriod: true },
        }),
      ]);
      const resolved = new Set([...settled.map((x: { period: Date }) => monthKey(x.period)), ...converted.map((x: { forPeriod: Date }) => monthKey(x.forPeriod))]);
      const periods = [...new Set(months)].sort(byCode);
      const blocked = periods.filter((m) => resolved.has(m));
      if (blocked.length > 0) {
        throw new ConflictException({
          error: 'OLD_CHARGE_MONTH_RESOLVED', params: { months: blocked },
          periods: blocked,
          message: `Este cargo del mecanismo anterior se tuvo en cuenta al resolver ${blocked.join(', ')} (saldado o convertido en cargo): anularlo ahora dejaría ese mes corto. Primero deshacé la resolución en la pestaña Ajustes del contrato (deshacer el saldo, o anular el cargo de la diferencia, que devuelve el mes a la lista), anulá este cargo y resolvé el mes otra vez.`,
        });
      }
      const result = await tx.pendingCharge.updateMany({ where: { id: current.id, status: PendingChargeStatus.Pendiente }, data: { status: PendingChargeStatus.Anulado } });
      if (result.count !== 1) throw conflict('CHARGE_NOT_CANCELLABLE', 'The charge changed while it was being updated');
      // Cambia la sugerencia (y puede cambiar la lista) de esos meses: el conteo guardado del contrato queda viejo.
      await markLegacyPendingStale(tx, this.tenantContext.getTenantId()!, current.contractId);
      const row = await tx.pendingCharge.findFirst({ where: { id: current.id }, include: INCLUDE });
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'PendingCharge',
        entityId: current.id,
        before: snapshot(current),
        after: snapshot(row),
        metadata: { operation: 'pending-charge-cancel-old-mechanism', reason, periods },
      });
      return row;
    });
  }

  /** Registra que el inquilino pagó el cargo por adelantado, fuera de la liquidación. */
  async markPaidUpfront(id: string) {
    const current = await this.findOne(id);
    if (current.chargedTo !== ChargeTarget.Inquilino) {
      throw badRequest('UPFRONT_NOT_APPLICABLE', 'Only a charge to the tenant can be paid upfront');
    }
    return this.transition(id, 'CHARGE_NOT_PENDING', {
      status: PendingChargeStatus.CobradoAnticipado,
      imputedAt: new Date(),
    });
  }

  /**
   * Devuelve a Pendiente un cargo que una liquidación anulada se había llevado.
   * Una liquidación que sigue vigente tiene que anularse o su renglón quitarse
   * primero; un cargo ya descontado en un estado del locador no se libera acá.
   */
  async release(id: string) {
    const current = await this.findOne(id);
    if (current.status !== PendingChargeStatus.Imputado) {
      throw conflict('CHARGE_NOT_IMPUTED', 'Only an imputed charge can be released');
    }
    if (current.imputedStatementId || current.chargedTo === ChargeTarget.Locador) {
      throw conflict('CHARGE_IN_STATEMENT', 'The charge was deducted in the lessor account');
    }
    if (current.chargedTo === ChargeTarget.Inmobiliaria) {
      throw conflict('CHARGE_PAID_BY_AGENCY', 'The charge was closed as an agency expense');
    }
    if (current.imputedLiquidacionId) {
      const liquidacion = await this.prisma.client.liquidacion.findFirst({
        where: { id: current.imputedLiquidacionId },
        select: { status: true },
      });
      if (liquidacion && liquidacion.status !== LiquidacionStatus.Anulada) {
        throw conflict('CHARGE_LIQUIDATION_ACTIVE', 'The liquidación that includes the charge is still active');
      }
    }
    return this.transition(
      id,
      'CHARGE_NOT_IMPUTED',
      { status: PendingChargeStatus.Pendiente, imputedLiquidacionId: null, imputedAt: null },
      PendingChargeStatus.Imputado,
    );
  }

  /**
   * Cierra un cargo a la inmobiliaria como egreso de una de sus cuentas: un
   * movimiento Gasto (o un ingreso, si el cargo es un crédito) con origen en el
   * cargo, y el cargo pasa a Imputado, todo en una transacción (ADR-0012). Es una
   * acción explícita porque al cargarlo no se sabe de qué cuenta sale el dinero.
   */
  async closeAsAgencyExpense(id: string, data: unknown) {
    const input = parseOrThrow(AgencyExpenseSchema, data, 'Invalid agency expense');
    const tenantId = this.tenantContext.getTenantId()!;
    const current = await this.findOne(id);
    if (current.chargedTo !== ChargeTarget.Inmobiliaria) {
      throw badRequest('CHARGE_NOT_AGENCY', 'Only a charge to the agency closes as an agency expense');
    }
    this.assertPending(current, 'CHARGE_NOT_PENDING');
    return this.prisma.client.$transaction(async (tx: Db) => {
      const account = await this.cash.findAccount(tx, input.accountId);
      this.cash.assertOperational(account);
      if (account.currency !== current.currency) {
        throw withParams(badRequest('CURRENCY_MISMATCH', `The account is in ${account.currency}, the charge in ${current.currency}`), { accountCurrency: account.currency, movementCurrency: current.currency });
      }
      const closed = await tx.pendingCharge.updateMany({
        where: { id, status: PendingChargeStatus.Pendiente },
        data: { status: PendingChargeStatus.Imputado, imputedAt: new Date() },
      });
      if (closed.count !== 1) throw conflict('CHARGE_NOT_PENDING', 'The charge is no longer pending');
      const amount = new Decimal(current.amount.toString());
      const movement = await this.cash.recordMovement(tx, {
        tenantId,
        accountId: account.id,
        date: input.date ? dayStart(input.date) : todayInAR(),
        direction: amount.isNegative() ? CashDirection.In : CashDirection.Out,
        amount: amount.abs(),
        currency: account.currency,
        category: CashCategory.Gasto,
        contractId: current.contractId,
        sourceType: 'PendingCharge',
        sourceId: id,
        note: input.note ?? current.description,
      });
      const updated = await tx.pendingCharge.findFirst({ where: { id }, include: INCLUDE });
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'PendingCharge',
        entityId: id,
        before: snapshot(current),
        after: snapshot(updated),
        metadata: { operation: 'agency-expense', movementId: movement.id },
      });
      return { charge: updated, movement };
    });
  }

  // ─── Liquidación ────────────────────────────────────

  /**
   * Renglones de los cargos al inquilino que esperan una liquidación: Pendientes,
   * sin pedido de anticipo, de la moneda del contrato y cuyo mes ya llegó (o sin
   * mes elegido). Quedan fuera los del locador y los de la inmobiliaria.
   */
  /**
   * Diferencia de un ajuste que se aplicó después de emitir la liquidación de un mes en
   * que ya regía (DEF-134): queda como cargo `AjusteRetroactivo` al inquilino, a favor del
   * locador, para la próxima liquidación, sin umbral de anticipo. Con importe negativo
   * sale como descuento. Uno solo por ajuste y mes: si ya existe (activo o no) no se repite.
   */
  async recordAdjustmentDifference(input: {
    tenantId: string;
    contract: { id: string; propertyId: string; rentCurrency: string };
    adjustmentId: string;
    description: string;
    amount: string;
    /** Mes cuya diferencia se cobra (la cuenta de diferencias de un ajuste provisorio la suma). */
    forPeriod?: Date | null;
  }): Promise<string | null> {
    const exists = await this.prisma.client.pendingCharge.findFirst({
      where: {
        contractId: input.contract.id,
        sourceType: 'ContractAdjustment',
        sourceId: input.adjustmentId,
        description: input.description,
      },
      select: { id: true },
    });
    if (exists) return null;
    return this.prisma.client.$transaction(async (tx: Db) => {
      const row = await tx.pendingCharge.create({
        data: {
          tenantId: input.tenantId,
          propertyId: input.contract.propertyId,
          contractId: input.contract.id,
          chargedTo: ChargeTarget.Inquilino,
          kind: PendingChargeKind.AjusteRetroactivo,
          description: input.description,
          amount: input.amount,
          currency: input.contract.rentCurrency,
          beneficiary: LineBeneficiary.Locador,
          incurredAt: todayInAR(),
          status: PendingChargeStatus.Pendiente,
          requiresUpfront: false,
          sourceType: 'ContractAdjustment',
          sourceId: input.adjustmentId,
          forPeriod: input.forPeriod ?? null,
        },
      });
      await this.audit.record(tx, { action: 'CREATE', entity: 'PendingCharge', entityId: row.id, after: snapshot(row) });
      return row.id as string;
    });
  }

  async pendingLines(contractId: string, period: Date, currency: string): Promise<LiquidationExtraLine[]> {
    const rows = await this.prisma.client.pendingCharge.findMany({
      where: {
        contractId,
        status: PendingChargeStatus.Pendiente,
        chargedTo: ChargeTarget.Inquilino,
        requiresUpfront: false,
        currency: currency as any,
        OR: [{ targetPeriod: null }, { targetPeriod: { lte: period } }],
      },
      orderBy: [{ incurredAt: 'asc' }, { createdAt: 'asc' }, { installmentNo: 'asc' }],
    });
    return rows.flatMap((row: any) => {
      const line = pendingChargeLine({
        id: row.id,
        kind: row.kind,
        chargedTo: row.chargedTo,
        amount: row.amount.toString(),
        description: row.description,
        beneficiary: row.beneficiary,
        installmentNo: row.installmentNo,
        installmentOf: row.installmentOf,
        forPeriod: row.forPeriod ?? null,
      });
      return line ? [line] : [];
    });
  }

  /**
   * Marca imputados los cargos que la liquidación incluyó, en la misma
   * transacción que la crea. Si alguno ya no está Pendiente (otra generación se
   * adelantó, o se anuló) falla y la transacción se deshace: un cargo entra en
   * una sola liquidación.
   */
  async markImputed(tx: Db, chargeIds: string[], liquidacionId: string) {
    if (chargeIds.length === 0) return 0;
    const result = await tx.pendingCharge.updateMany({
      where: { id: { in: chargeIds }, status: PendingChargeStatus.Pendiente, requiresUpfront: false },
      data: { status: PendingChargeStatus.Imputado, imputedLiquidacionId: liquidacionId, imputedAt: new Date() },
    });
    if (result.count !== chargeIds.length) {
      throw conflict('CHARGE_ALREADY_IMPUTED', 'A charge was already included in another liquidación');
    }
    return result.count;
  }

  /** Libera los cargos de una liquidación que se borra o de un renglón que se quita: vuelven a Pendiente. */
  async releaseFromLiquidation(tx: Db, where: { liquidacionId?: string; ids?: string[] }) {
    const clauses = [];
    if (where.liquidacionId) clauses.push({ imputedLiquidacionId: where.liquidacionId });
    if (where.ids?.length) clauses.push({ id: { in: where.ids } });
    if (clauses.length === 0) return 0;
    const result = await tx.pendingCharge.updateMany({
      where: { OR: clauses, status: PendingChargeStatus.Imputado, imputedStatementId: null },
      data: { status: PendingChargeStatus.Pendiente, imputedLiquidacionId: null, imputedAt: null },
    });
    return result.count;
  }

  // ─── Internos ───────────────────────────────────────

  private assertPending(charge: { status: string }, code: string) {
    if (charge.status !== PendingChargeStatus.Pendiente) {
      throw conflict(code, `The charge is ${charge.status}, not Pendiente`);
    }
  }

  /** Pasa un cargo de `from` (Pendiente por defecto) a otro estado con la auditoría del antes y el después. */
  private async transition(id: string, code: string, data: Record<string, unknown>, from = PendingChargeStatus.Pendiente) {
    const current = await this.findOne(id);
    if (current.status !== from) throw conflict(code, `The charge is ${current.status}, not ${from}`);
    return this.prisma.client.$transaction(async (tx: Db) => {
      const result = await tx.pendingCharge.updateMany({ where: { id, status: from }, data });
      if (result.count !== 1) throw conflict(code, 'The charge changed while it was being updated');
      const row = await tx.pendingCharge.findFirst({ where: { id }, include: INCLUDE });
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'PendingCharge',
        entityId: id,
        before: snapshot(current),
        after: snapshot(row),
      });
      return row;
    });
  }

  /**
   * Un cargo cargado directo contra una propiedad no puede apuntar a una dada de baja.
   * Con contrato (incluso Rescindido o Vencido) sí se acepta: es un daño detectado al
   * egreso, y el contrato ya se cerró aunque su propiedad o sus partes se hayan dado de baja después.
   */
  private async assertScopeActive(input: CreatePendingChargeInput) {
    if (input.contractId) return;
    await assertPropertyActive(this.prisma.client, input.propertyId);
  }

  /** Propiedad y contrato del cargo; el contrato manda sobre la propiedad y los dos tienen que coincidir. */
  private async resolveScope(input: CreatePendingChargeInput) {
    let contract: any = null;
    if (input.contractId) {
      contract = await this.prisma.client.contract.findFirst({
        where: { id: input.contractId },
        include: { commission: true, termsVersions: true },
      });
      if (!contract) throw notFound('CONTRACT_NOT_FOUND', 'Contract not found');
      if (input.propertyId && input.propertyId !== contract.propertyId) {
        throw badRequest('PROPERTY_MISMATCH', 'The contract belongs to another property');
      }
    }
    const propertyId: string = contract?.propertyId ?? input.propertyId!;
    if (!contract) {
      const property = await this.prisma.client.property.findFirst({ where: { id: propertyId, ...includeDeleted() }, select: { id: true } });
      if (!property) throw notFound('PROPERTY_NOT_FOUND', 'Property not found');
    }
    return { propertyId, contract };
  }

  /**
   * Función que dice si un importe supera el umbral de anticipo del contrato.
   * Las reglas rigen a la fecha del gasto: el umbral es el de la versión vigente
   * del contrato (`upfrontThresholdFees`, en comisiones mensuales) o, si no lo
   * fija, el de la inmobiliaria. La comisión mensual depende de `upfrontBasis`:
   * `ComisionPactada` usa la del contrato (o, sin ella, el porcentaje por
   * defecto) y `PorcentajePorDefecto` siempre ese porcentaje sobre el alquiler
   * vigente. En otra moneda que la del alquiler no se compara.
   */
  private async upfrontEvaluator(
    tenantId: string,
    contract: any,
    currency: string,
    at: Date,
  ): Promise<(amount: string) => boolean> {
    if (!contract || contract.rentCurrency !== currency) return () => false;
    const defaults = await this.operationalDefaults.get(tenantId);
    const versions: any[] = contract.termsVersions ?? [];
    const terms = pickTermsAt(versions, at) ?? [...versions].sort((a, b) => a.validFrom - b.validFrom)[0] ?? null;
    const thresholdFees = Number(resolveRule(defaults, terms, 'upfrontThresholdFees'));
    const basis = resolveRule(defaults, terms, 'upfrontBasis');
    const agreed = basis === UpfrontBasis.PorcentajePorDefecto ? null : contract.commission;
    if (agreed && agreed.currency !== contract.rentCurrency && agreed.type !== CommissionType.FixedPercent) {
      return () => false;
    }
    const monthlyCommission = calculateCommission(contract.rentAmount.toString(), {
      type: agreed?.type ?? CommissionType.FixedPercent,
      percentage: agreed ? (agreed.percentage?.toString() ?? null) : String(defaults.commissionPct),
      fixedAmount: agreed?.fixedAmount?.toString() ?? null,
    }).commissionAmount;
    return (amount) => requiresUpfront({ amount, monthlyCommission: monthlyCommission.toString(), thresholdFees });
  }
}

/** Lo que se guarda en la auditoría de un cargo. */
function snapshot(row: any) {
  return {
    status: row.status,
    amount: row.amount?.toString(),
    kind: row.kind,
    chargedTo: row.chargedTo,
    requiresUpfront: row.requiresUpfront,
    contractId: row.contractId,
    propertyId: row.propertyId,
    targetPeriod: row.targetPeriod,
    imputedLiquidacionId: row.imputedLiquidacionId,
  };
}
