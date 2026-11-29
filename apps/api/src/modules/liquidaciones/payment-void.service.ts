import { environmentFilter } from '../invoices/arca/arca-environment';
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CashCategory,
  CashDirection,
  FinancialAccountKind,
  LiquidacionStatus,
  OwnerLedgerEntryType,
  PaymentMethod,
  VoidPaymentSchema,
  isFullyPaid,
  personName,
  todayInAR,
} from '@realfy/shared';
import Decimal from 'decimal.js';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { parseOrThrow } from '../../common/validation/zod';
import { CashService } from '../cash/cash.service';
import { includeDeleted } from '../../common/prisma/soft-delete';
import { auditJson, conflict, notFound } from '../cash/cash.errors';
import { withReceiptLabel } from '../cash/receipts.service';
import { INVOICING_CLAIM_TTL_MS, invoicingBlock, notifyUnresolvedClaimOnce } from '../invoices/payment-invoice-guard';
import { pendingVouchersOfPayment } from '../invoices/payment-fiscal-status';
import { writeEntries } from '../owner-accounts/ledger-posting';
import { OperationalDefaultsService } from '../tenants/operational-defaults.service';
import { CustodyVoidPlan, PAYMENT_VOID_SOURCE, planCustodyVoid } from './custody-replay';
import { LiquidacionesService } from './liquidaciones.service';
import { ACTIVE_PAYMENTS } from './receivables';

type Db = any;


/** Un trabajo de facturación «en curso» bloquea la anulación durante el mismo tiempo que una emisión. */
export const INVOICING_IN_PROGRESS_MS = INVOICING_CLAIM_TTL_MS;

/** Pagos al locador (transferencia o entrega, también la entrega desde la custodia). */
const PAYOUT_TYPES = [OwnerLedgerEntryType.Transferencia, OwnerLedgerEntryType.EntregaEfectivo];

/** Estados de cuenta emitidos: un asiento que ya entró en uno no cambia de período. */
const ISSUED_STATEMENTS = ['Emitido', 'Enviado'];

/** Parte de un locador que ya se le entregó y que la anulación le deja debiendo. */
interface DeliveredShare {
  personId: string;
  name: string;
  currency: string;
  amount: string;
  /**
   * `custody`: salió de la custodia (la cubre la cuenta de la inmobiliaria); `payout`: el locador
   * ya cobró esa parte por otra vía (estado de cuenta pagado, transferencia o entrega).
   */
  via: 'custody' | 'payout';
  /** Saldo de su cuenta corriente en esa moneda después de la anulación (negativo: lo debe). */
  balanceAfter: string;
  /** El locador está eliminado: se muestra marcado. */
  deleted: boolean;
}

/**
 * Anulación de un cobro (DEF-251, DEF-273 a DEF-277). Nada se borra: el cobro queda anulado y
 * visible, con fecha, autor y motivo, y deja de contar en el saldo. En una transacción, con la
 * liquidación, el cobro y las cuentas de caja bloqueados (las cuentas en orden de id):
 * - solo se anula el último cobro vigente: el reparto de cada cobro sale de lo cobrado antes, y
 *   anular uno intermedio dejaría mal repartidos los siguientes (409 `PAYMENT_NOT_LAST`);
 * - no se anula con una emisión de comprobante en curso (409 `PAYMENT_INVOICE_IN_PROGRESS`), con
 *   una factura vigente (409 `PAYMENT_HAS_INVOICE`) ni la aplicación del depósito;
 * - cada movimiento de caja del cobro y de sus compensaciones recibe su contramovimiento, con la
 *   fecha de hoy, y las compensaciones quedan anuladas;
 * - cada asiento de la cuenta corriente de los locadores recibe su contraasiento: en el mismo
 *   período si el asiento todavía no entró en un estado emitido, y si no en el próximo;
 * - si la parte del locador ya se le entregó (salió de la custodia o el locador ya la cobró por
 *   otra vía), hace falta `acknowledgeLessorDebt` (si no, 409 `LESSOR_SHARE_ALREADY_DELIVERED` con
 *   los importes): el locador queda debiendo y, en custodia, la parte entregada sale de la cuenta
 *   de la inmobiliaria en la que entró el cobro, o de su caja de esa moneda;
 * - el renglón de punitorios que agregó el cobro sale, sus punitorios vuelven a pendientes y el
 *   total se recalcula;
 * - el recibo queda anulado, los trabajos de facturación sin emitir se omiten y la liquidación
 *   Pagada vuelve a Enviada o a Vencida.
 * La auditoría guarda el cobro antes y después y los ids de todo lo que se revirtió.
 */
@Injectable()
export class PaymentVoidService {
  private readonly logger = new Logger(PaymentVoidService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
    private readonly cash: CashService,
    private readonly operationalDefaults: OperationalDefaultsService,
    private readonly liquidaciones: LiquidacionesService,
  ) {}

  async void(liquidacionId: string, paymentId: string, data: unknown) {
    const { reason, acknowledgeLessorDebt } = parseOrThrow(VoidPaymentSchema, data, 'Invalid void data');
    const tenantId = this.tenantContext.getTenantId()!;
    const userId = this.tenantContext.getUserId() ?? null;
    const { ownerAccounts } = await this.operationalDefaults.get(tenantId);

    // Solo cuentan los comprobantes del ambiente actual: un comprobante simulado no bloquea la anulación en un servidor real
    // (no se le puede emitir su nota de crédito desde ahí), ni uno de homologación en producción. Se resuelve ANTES de abrir la
    // transacción: con el cliente global adentro tomaría otra conexión del pool mientras esta mantiene filas bloqueadas.
    const environment = await environmentFilter(this.prisma, tenantId);

    const summary = await this.prisma.client.$transaction(async (tx: Db) => {
      await this.liquidaciones.lockLiquidacion(tx, tenantId, liquidacionId);
      const lockedPayment: { id: string }[] = await tx.$queryRaw(
        Prisma.sql`SELECT id FROM payments WHERE id = ${paymentId} AND "liquidacionId" = ${liquidacionId} AND "tenantId" = ${tenantId} FOR UPDATE`,
      );
      if (lockedPayment.length === 0) throw notFound('PAYMENT_NOT_FOUND', 'Ese cobro no es de esta liquidación.');

      const payment = await tx.payment.findFirst({
        where: { id: paymentId, liquidacionId },
        include: {
          compensations: true,
        },
      });
      if (!payment) throw notFound('PAYMENT_NOT_FOUND', 'Ese cobro no es de esta liquidación.');
      if (payment.voidedAt) throw conflict('PAYMENT_ALREADY_VOIDED', 'Ese cobro ya está anulado.');
      if (payment.method === PaymentMethod.AplicacionDeposito) {
        throw conflict(
          'PAYMENT_FROM_DEPOSIT',
          'La aplicación del depósito no se anula. Mientras exista, los cobros anteriores de esta liquidación tampoco se pueden anular.',
        );
      }
      await this.assertIsLastActive(tx, liquidacionId, payment);
      await this.assertNoInvoicingInProgress(tx, payment);
      await this.assertNoActiveInvoice(tx, payment, environment);

      const today = todayInAR();
      const note = `Anulación del cobro: ${reason}`;
      const compensations: { id: string }[] = payment.compensations ?? [];
      const sources = [
        { sourceType: 'Payment', sourceId: payment.id },
        ...compensations.map((c) => ({ sourceType: 'Compensation', sourceId: c.id })),
      ];

      const movements: any[] = await tx.cashMovement.findMany({
        where: { OR: sources },
        include: { account: { select: { id: true, kind: true } } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      const entries: any[] = await tx.ownerLedgerEntry.findMany({
        where: { OR: sources },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });

      // Cuentas que se tocan, bloqueadas en orden de id: dos anulaciones a la vez no se cruzan. Entre
      // ellas, la que cubriría una parte de custodia ya entregada (N9, R4) y las que cubrieron
      // anulaciones anteriores en esas custodias, a las que vuelve lo que se recupera (R1).
      const coverAccounts = await this.coverAccounts(tx, payment, movements);
      const previousCovers = await this.previousCoverAccounts(tx, movements);
      const accountIds = [
        ...new Set([
          ...movements.map((m) => m.accountId as string),
          ...[...coverAccounts.values()].map((x) => x.id),
          ...[...previousCovers.values()],
        ]),
      ].sort((x, y) => x.localeCompare(y));
      for (const accountId of accountIds) await this.cash.lockAccount(tx, tenantId, accountId);

      // Con las cuentas bloqueadas: qué parte de cada custodia es de este cobro (R1, función pura).
      const plans = await this.custodyPlans(tx, payment.id, movements);
      const custodyDelivered = movements.flatMap((m) => {
        const inflow = plans.get(m.accountId)?.inflows.get(m.id);
        return inflow && inflow.delivered.gt(0)
          ? [{ movementId: m.id, personId: m.counterpartyId as string, currency: m.currency as string, amount: inflow.delivered }]
          : [];
      });

      // Lo que ya se le entregó al locador: con confirmación, queda debiéndolo.
      const paidOut = await this.paidOut(tx, entries, custodyDelivered);
      const delivered = await this.describe(tx, [...custodyDelivered, ...paidOut], entries);
      if (delivered.length > 0 && !acknowledgeLessorDebt) {
        const covering = [...new Set(custodyDelivered.map((d) => d.currency))]
          .map((currency) => ({ currency, account: coverAccounts.get(currency) ?? null }))
          .map(({ currency, account }) => ({ currency, id: account?.id ?? null, name: account?.name ?? null }));
        throw conflictWith('LESSOR_SHARE_ALREADY_DELIVERED', {
          message:
            'La parte de este cobro ya se le entregó al locador: confirmá la anulación para que quede debiéndola (entra en su próximo estado de cuenta).',
          delivered,
          coverAccounts: covering,
        });
      }

      // Caja: un contramovimiento por cada movimiento. En custodia, lo que ya salió lo cubre la
      // cuenta de la inmobiliaria; y de lo que una compensación sacó de la custodia, la parte que
      // venía de lotes ya anulados vuelve a la cuenta que los cubrió, no a la custodia (R1).
      const counterMovements: string[] = [];
      const coverFor = (currency: string) => {
        const agency = coverAccounts.get(currency);
        if (!agency) {
          throw conflict(
            'AGENCY_ACCOUNT_REQUIRED',
            `La parte en custodia ya entregada la cubre la inmobiliaria, pero no tiene una cuenta en ${currency}: creá su caja en esa moneda y volvé a anular.`,
          );
        }
        return agency.id;
      };
      const record = async (m: any, accountId: string, direction: CashDirection, amount: Decimal, extra: { category?: string; note?: string } = {}) => {
        const created = await this.cash.recordMovement(tx, {
          tenantId,
          accountId,
          date: today,
          direction,
          amount,
          currency: m.currency,
          category: extra.category ?? m.category,
          counterpartyId: m.counterpartyId ?? null,
          contractId: m.contractId ?? null,
          sourceType: PAYMENT_VOID_SOURCE,
          sourceId: payment.id,
          note: extra.note ?? note,
        });
        counterMovements.push(created.id);
      };
      for (const m of movements) {
        const plan = plans.get(m.accountId);
        const inflow = plan?.inflows.get(m.id);
        const outflow = plan?.outflows.get(m.id);
        const opposite = m.direction === CashDirection.In ? CashDirection.Out : CashDirection.In;
        if (inflow) {
          if (inflow.held.gt(0)) await record(m, m.accountId, opposite, inflow.held);
          if (inflow.delivered.gt(0)) {
            await record(m, coverFor(m.currency), CashDirection.Out, inflow.delivered, {
              category: CashCategory.Custodia,
              note: `${note} (la parte en custodia ya se le había entregado al locador: la cubre la inmobiliaria y el locador la debe)`,
            });
          }
        } else if (outflow) {
          if (outflow.toCustody.gt(0)) await record(m, m.accountId, opposite, outflow.toCustody);
          for (const [voidedPayment, amount] of outflow.coverByPayment) {
            if (!amount.gt(0)) continue;
            await record(m, previousCovers.get(voidedPayment) ?? coverFor(m.currency), CashDirection.In, amount, {
              category: CashCategory.Custodia,
              note: `${note} (lo que la compensación sacó de un cobro ya anulado vuelve a la cuenta que lo cubrió)`,
            });
          }
        } else {
          await record(m, m.accountId, opposite, new Decimal(m.amount.toString()));
        }
      }

      // Cuenta corriente: un contraasiento por asiento, con fecha de hoy (el locador queda debiendo lo
      // entregado). Un asiento que todavía no entró en un estado emitido se revierte en su mismo
      // período: el estado de ese mes no le acredita al locador un cobro anulado.
      const issued = await this.issuedStatementIds(tx, entries);
      await writeEntries(
        tx,
        { tenantId, closeDay: ownerAccounts.statementCloseDay, userId },
        entries.map((e) => ({
          personId: e.personId,
          type: e.type,
          amount: new Decimal(e.amount.toString()).negated(),
          currency: e.currency,
          date: today,
          description: `Anulación: ${e.description}`,
          sourceType: PAYMENT_VOID_SOURCE,
          // El asiento original es el origen: uno por asiento, y se puede seguir el rastro.
          sourceId: e.id,
          contractId: e.contractId,
          propertyId: e.propertyId,
          ...(e.statementId && issued.has(e.statementId) ? {} : { period: e.period }),
        })),
      );
      const reversalEntries: { id: string }[] =
        entries.length > 0
          ? await tx.ownerLedgerEntry.findMany({
              where: { sourceType: PAYMENT_VOID_SOURCE, sourceId: { in: entries.map((e) => e.id) } },
              select: { id: true },
            })
          : [];

      // Facturación por cuenta del locador que todavía no se emitió: ya no hay cobro que facturar.
      const skippedJobs = await tx.lessorInvoiceJob.updateMany({
        where: { sourceType: 'Payment', sourceId: payment.id, status: { in: ['Pendiente', 'Fallido'] } },
        data: { status: 'Omitido', lastError: 'El cobro se anuló.' },
      });

      const voidedAt = new Date();
      if (payment.receiptId) {
        await tx.receipt.update({ where: { id: payment.receiptId }, data: { voidedAt } });
      }
      if (compensations.length > 0) {
        await tx.compensation.updateMany({ where: { paymentId: payment.id }, data: { voidedAt } });
      }
      const updated = await tx.payment.update({
        where: { id: payment.id },
        data: { voidedAt, voidedById: userId, voidReason: reason },
      });

      // Punitorios que cobró: el renglón sale, los punitorios vuelven a pendientes y el total se recalcula.
      const penalty = await this.revertPenalties(tx, liquidacionId, payment);

      // El estado de la liquidación sale de los cobros que quedan vigentes.
      const liquidacion = await tx.liquidacion.findFirst({
        where: { id: liquidacionId },
        include: { payments: { where: ACTIVE_PAYMENTS, select: { amount: true } } },
      });
      let statusAfter = liquidacion.status;
      const stillPaid = isFullyPaid(
        liquidacion.total.toString(),
        (liquidacion.payments ?? []).map((p: { amount: unknown }) => ({ amount: String(p.amount) })),
      );
      if (liquidacion.status === LiquidacionStatus.Pagada && !stillPaid) {
        statusAfter = liquidacion.dueDate.getTime() < today.getTime() ? LiquidacionStatus.Vencida : LiquidacionStatus.Enviada;
        await tx.liquidacion.update({ where: { id: liquidacionId }, data: { status: statusAfter, paidAt: null } });
      }

      // Si a este cobro un Admin le liberó una marca de emisión autorizada, la anulación lo deja dicho.
      const releasedClaims: any[] = await tx.auditLog.findMany({
        where: { entity: 'Payment', entityId: payment.id, changes: { path: ['operation'], equals: 'emission-attempt-release' } },
        select: { id: true, createdAt: true, userId: true, changes: true },
        orderBy: { createdAt: 'asc' },
      });
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Payment',
        entityId: payment.id,
        before: auditJson({ ...payment, comprobantes: undefined, compensations: undefined, settlement: undefined }),
        after: auditJson({ voidedAt, voidedById: userId, voidReason: reason }),
        metadata: {
          operation: 'payment.void',
          reason,
          parent: { entity: 'Liquidacion', id: liquidacionId },
          liquidacionStatus: { from: liquidacion.status, to: statusAfter },
          cashMovements: movements.map((m) => m.id),
          counterMovements,
          ledgerEntries: entries.map((e) => e.id),
          ledgerReversals: reversalEntries.map((e) => e.id),
          compensations: compensations.map((c) => c.id),
          receiptId: payment.receiptId ?? null,
          lessorInvoiceJobsSkipped: skippedJobs.count,
          penalty,
          lessorDebt: delivered.length > 0 ? { acknowledged: true, delivered } : null,
          releasedInvoicingClaims: releasedClaims.map((r) => ({
            auditId: r.id,
            at: r.createdAt,
            by: r.userId ?? null,
            reason: r.changes?.reason ?? null,
            emissions: r.changes?.emission ? [r.changes.emission] : [],
          })),
        },
      });
      return { payment: updated, statusAfter, movements: counterMovements.length, ledgerEntries: reversalEntries.length, delivered };
    }).catch(async (error: unknown) => {
      // Una emisión sin resultado que ya no se resuelve sola: aviso a la gerencia, una vez, fuera de
      // la transacción (que se deshizo con el 409).
      const body = (error as { getResponse?: () => any }).getResponse?.();
      if (body?.error === 'PAYMENT_INVOICE_RESULT_UNKNOWN' && body.stuck) {
        await notifyUnresolvedClaimOnce(this.prisma.client, tenantId, body.claimId).catch((e: Error) =>
          this.logger.error('No se pudo avisar de una emisión sin resultado', { claimId: body.claimId, error: e.message }),
        );
      }
      throw error;
    });

    this.logger.log('Payment voided', {
      liquidacionId,
      paymentId,
      statusAfter: summary.statusAfter,
      cashMovements: summary.movements,
      ledgerEntries: summary.ledgerEntries,
    });
    return summary;
  }

  /** Solo el último cobro vigente: si no, el que hay que anular antes. */
  private async assertIsLastActive(tx: Db, liquidacionId: string, payment: { id: string }) {
    const last = await tx.payment.findFirst({
      where: { liquidacionId, ...ACTIVE_PAYMENTS },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: { receipt: { select: { id: true, series: true, number: true } }, account: { select: { name: true } } },
    });
    if (last && last.id !== payment.id) {
      const fromDeposit = last.method === PaymentMethod.AplicacionDeposito;
      throw conflictWith('PAYMENT_NOT_LAST', {
        message: fromDeposit
          ? 'El último cobro es la aplicación del depósito, que no se anula: mientras exista, los cobros anteriores de esta liquidación tampoco se pueden anular.'
          : 'Solo se anula el último cobro vigente: el reparto de cada cobro depende de los anteriores. Anulá primero los cobros posteriores.',
        fromDeposit,
        mustVoidFirst: {
          id: last.id,
          amount: new Decimal(last.amount.toString()).toFixed(2),
          currency: last.currency,
          paidAt: last.paidAt,
          receipt: withReceiptLabel(last).receipt ?? null,
        },
      });
    }
  }

  /**
   * Un comprobante vigente del cobro (factura o nota de débito con algo por acreditar, aunque sea en parte) frena la
   * anulación: 409 `PAYMENT_HAS_INVOICE` con lo pendiente de cada uno, para que la pantalla ofrezca «Anular comprobante» (la
   * nota de crédito por lo pendiente) antes. Los comprobantes se leen DESPUÉS de mirar los intentos de emisión, con la fila del
   * cobro bloqueada y dentro de la transacción: una emisión que terminó entre la lectura del cobro y la de los intentos ya dejó
   * su comprobante guardado antes de cerrar el intento, así que esta lectura lo ve (CP-1885); una factura o nota de débito nueva
   * sobre el cobro espera este bloqueo y después ve el cobro anulado; una nota de crédito que termina mientras tanto solo baja
   * lo pendiente (CP-2888, CP-2889).
   */
  private async assertNoActiveInvoice(tx: Db, payment: { id: string }, environment: Record<string, unknown>) {
    const pending = await pendingVouchersOfPayment(tx, payment.id, environment);
    if (pending.length > 0) {
      throw conflictWith('PAYMENT_HAS_INVOICE', {
        message:
          'El cobro tiene un comprobante vigente (una factura o una nota de débito sin acreditar del todo): emití primero la nota de crédito por lo pendiente («Anular comprobante») y después anulá el cobro.',
        invoices: pending,
      });
    }
  }

  /** Una emisión de comprobante sobre el cobro que está corriendo: la anulación espera. */
  private async assertNoInvoicingInProgress(tx: Db, payment: { id: string }) {
    const since = new Date(Date.now() - INVOICING_IN_PROGRESS_MS);
    const running = await tx.lessorInvoiceJob.count({
      where: { sourceType: 'Payment', sourceId: payment.id, status: 'EnCurso', lastAttemptAt: { gt: since } },
    });
    const block = running > 0 ? ({ code: 'IN_PROGRESS' } as const) : await invoicingBlock(tx, payment.id);
    if (block?.code === 'RESULT_UNKNOWN') {
      // Una emisión cuyo resultado no se sabe (ARCA no respondió a tiempo): su propio código.
      throw conflictWith('PAYMENT_INVOICE_RESULT_UNKNOWN', {
        message: block.stuck
          ? 'No se sabe si ARCA autorizó el comprobante de este cobro y ya no se va a resolver solo: verificá en ARCA y pedí a un Admin que lo resuelva en Configuración fiscal, Emisiones sin resolver (manual de operación).'
          : 'ARCA todavía no respondió una emisión de comprobante sobre este cobro: el sistema lo resuelve solo; volvé a intentar en unos minutos.',
        claimId: block.claimId,
        stuck: block.stuck,
      });
    }
    if (block) {
      throw conflict(
        'PAYMENT_INVOICE_IN_PROGRESS',
        'Se está emitiendo un comprobante sobre este cobro: esperá a que termine y volvé a intentar.',
      );
    }
  }

  /**
   * Cuenta de la inmobiliaria que cubre, por moneda, lo que ya salió de la custodia (N9, R4): la
   * cuenta del cobro (`accountId`) si es de la inmobiliaria, aunque el cobro no le haya dejado
   * ningún movimiento; si no, la cuenta de la inmobiliaria en la que entró; si no, su caja de esa
   * moneda. Nunca crea una cuenta: sin ninguna, la anulación responde 409 al necesitarla.
   */
  private async coverAccounts(tx: Db, payment: { accountId?: string | null }, movements: any[]) {
    const out = new Map<string, { id: string; name: string | null }>();
    const custodyCurrencies = new Set(
      movements.filter((m) => m.account?.kind === FinancialAccountKind.Custodia).map((m) => m.currency as string),
    );
    const own = payment.accountId
      ? await tx.financialAccount.findFirst({ where: { id: payment.accountId }, select: { id: true, name: true, kind: true, currency: true, ownerPersonId: true, isActive: true } })
      : null;
    for (const currency of custodyCurrencies) {
      if (own && own.kind !== FinancialAccountKind.Custodia && !own.ownerPersonId && own.isActive && own.currency === currency) {
        out.set(currency, { id: own.id, name: own.name ?? null });
        continue;
      }
      const moved = movements.find(
        (m) => m.sourceType === 'Payment' && m.direction === CashDirection.In && m.currency === currency && m.account?.kind !== FinancialAccountKind.Custodia,
      );
      const account = moved
        ? await tx.financialAccount.findFirst({ where: { id: moved.accountId }, select: { id: true, name: true } })
        : await tx.financialAccount.findFirst({
            where: { kind: FinancialAccountKind.Caja, currency, ownerPersonId: null, isActive: true },
            orderBy: { createdAt: 'asc' },
            select: { id: true, name: true },
          });
      if (account) out.set(currency, { id: account.id, name: account.name ?? null });
    }
    return out;
  }

  /**
   * Cuenta que cubrió, al anularse, lo ya entregado de cada cobro anulado con un lote en las
   * custodias que toca esta anulación: lo que se recupera vuelve ahí (R1).
   */
  private async previousCoverAccounts(tx: Db, movements: any[]): Promise<Map<string, string>> {
    const custodyIds = [...new Set(movements.filter((m) => m.account?.kind === FinancialAccountKind.Custodia).map((m) => m.accountId as string))];
    if (custodyIds.length === 0) return new Map();
    const lots: { sourceId: string }[] = await tx.cashMovement.findMany({
      where: { accountId: { in: custodyIds }, sourceType: 'Payment', direction: CashDirection.In },
      select: { sourceId: true },
    });
    const paymentIds = [...new Set(lots.map((l) => l.sourceId).filter(Boolean))];
    if (paymentIds.length === 0) return new Map();
    const covers: { sourceId: string; accountId: string }[] = await tx.cashMovement.findMany({
      where: {
        sourceType: PAYMENT_VOID_SOURCE,
        sourceId: { in: paymentIds },
        direction: CashDirection.Out,
        category: CashCategory.Custodia,
        account: { kind: { not: FinancialAccountKind.Custodia } },
      },
      select: { sourceId: true, accountId: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const out = new Map<string, string>();
    for (const c of covers) if (!out.has(c.sourceId)) out.set(c.sourceId, c.accountId);
    return out;
  }

  /** El plan de la anulación en cada custodia que toca el cobro, con la función pura `planCustodyVoid`. */
  private async custodyPlans(tx: Db, paymentId: string, movements: any[]): Promise<Map<string, CustodyVoidPlan>> {
    const plans = new Map<string, CustodyVoidPlan>();
    const custodyIds = [...new Set(movements.filter((m) => m.account?.kind === FinancialAccountKind.Custodia).map((m) => m.accountId as string))];
    for (const accountId of custodyIds) {
      const rows: any[] = await tx.cashMovement.findMany({
        where: { accountId },
        select: { id: true, direction: true, amount: true, createdAt: true, sourceType: true, sourceId: true },
      });
      const compensationIds = [...new Set(rows.filter((x) => x.sourceType === 'Compensation').map((x) => x.sourceId as string))];
      const paymentOfCompensation = new Map<string, string>(
        compensationIds.length
          ? (await tx.compensation.findMany({ where: { id: { in: compensationIds } }, select: { id: true, paymentId: true } })).map(
              (c: { id: string; paymentId: string }) => [c.id, c.paymentId],
            )
          : [],
      );
      const paymentOf = (x: any): string | null =>
        x.sourceType === 'Payment' ? x.sourceId : x.sourceType === 'Compensation' ? (paymentOfCompensation.get(x.sourceId) ?? null) : null;
      const owners = [...new Set(rows.map(paymentOf).filter((x): x is string => !!x && x !== paymentId))];
      const voidedPayments: { id: string; voidedAt: Date }[] = owners.length
        ? await tx.payment.findMany({ where: { id: { in: owners }, voidedAt: { not: null } }, select: { id: true, voidedAt: true } })
        : [];
      // El momento de cada anulación es el de sus contramovimientos (los de una misma transacción).
      const counters: { sourceId: string; createdAt: Date }[] = voidedPayments.length
        ? await tx.cashMovement.findMany({
            where: { sourceType: PAYMENT_VOID_SOURCE, sourceId: { in: voidedPayments.map((v) => v.id) } },
            select: { sourceId: true, createdAt: true },
          })
        : [];
      const voided = voidedPayments.map((v) => {
        const times = counters.filter((c) => c.sourceId === v.id).map((c) => c.createdAt.getTime());
        return { paymentId: v.id, at: times.length ? new Date(Math.min(...times)) : v.voidedAt };
      });
      plans.set(accountId, planCustodyVoid({ rows, paymentOf, voided }, paymentId));
    }
    return plans;
  }

  /**
   * Lo que el locador ya cobró de su parte de ESTE cobro por otra vía (N6): estado de cuenta
   * pagado, transferencia, entrega o adelanto. La cuenta corriente no vincula un pago al locador
   * con el cobro que paga, así que se mide por orden de llegada: los pagos al locador posteriores
   * al cobro consumen primero lo que tenía a favor antes del cobro y después su parte de este
   * cobro. Se informa el mínimo entre su parte y lo que esos pagos tomaron de ella, menos lo que
   * ya se informa como salido de la custodia. Una deuda que el locador ya tenía antes del cobro no
   * cuenta: no es parte de este cobro. Un pago al locador cargado solo como movimiento de caja,
   * sin asiento, no se ve; la cuenta corriente cierra igual con los contraasientos.
   */
  private async paidOut(tx: Db, entries: any[], custody: { personId: string; currency: string; amount: Decimal }[]) {
    const out: { personId: string; currency: string; amount: Decimal }[] = [];
    const groups = new Map<string, any[]>();
    for (const e of entries) groups.set(`${e.personId}|${e.currency}`, [...(groups.get(`${e.personId}|${e.currency}`) ?? []), e]);
    for (const [key, rows] of groups) {
      const share = rows.reduce((acc, e) => acc.plus(e.amount.toString()), new Decimal(0));
      if (!share.gt(0)) continue;
      const [personId, currency] = key.split('|');
      const since = rows.reduce((min: Date, e) => (e.createdAt < min ? e.createdAt : min), rows[0].createdAt);
      const own = rows.map((e) => e.id);
      const [before, payouts] = await Promise.all([
        tx.ownerLedgerEntry.aggregate({ where: { personId, currency, createdAt: { lt: since }, id: { notIn: own } }, _sum: { amount: true } }),
        tx.ownerLedgerEntry.aggregate({
          where: { personId, currency, createdAt: { gte: since }, id: { notIn: own }, type: { in: PAYOUT_TYPES } },
          _sum: { amount: true },
        }),
      ]);
      const available = Decimal.max(new Decimal(0), new Decimal(before?._sum?.amount?.toString() ?? '0'));
      const paid = new Decimal(payouts?._sum?.amount?.toString() ?? '0').abs();
      const taken = Decimal.min(share, Decimal.max(new Decimal(0), paid.minus(available)));
      const fromCustody = custody
        .filter((c) => c.personId === personId && c.currency === currency)
        .reduce((acc, c) => acc.plus(c.amount), new Decimal(0));
      const rest = taken.minus(fromCustody);
      if (rest.gt(0)) out.push({ personId, currency, amount: rest });
    }
    return out;
  }

  /** Estados de cuenta ya emitidos entre los de los asientos que se revierten. */
  private async issuedStatementIds(tx: Db, entries: any[]): Promise<Set<string>> {
    const ids = [...new Set(entries.map((e) => e.statementId).filter(Boolean))];
    if (ids.length === 0) return new Set();
    const rows: { id: string }[] = await tx.ownerStatement.findMany({
      where: { id: { in: ids }, status: { in: ISSUED_STATEMENTS } },
      select: { id: true },
    });
    return new Set(rows.map((r) => r.id));
  }

  /**
   * Nombre del locador e importe como texto, agrupado por locador, moneda y vía, con el saldo con
   * el que queda su cuenta corriente después de la anulación.
   */
  private async describe(
    tx: Db,
    rows: { personId: string; currency: string; amount: Decimal; movementId?: string }[],
    entries: any[],
  ): Promise<DeliveredShare[]> {
    if (rows.length === 0) return [];
    // Un locador eliminado se sigue nombrando, marcado: no queda como un id (ADR-0020).
    const people: any[] = await tx.person.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.personId))] }, ...includeDeleted() },
      select: { id: true, firstName: true, lastName: true, deletedAt: true },
    });
    const balanceAfter = new Map<string, string>();
    for (const key of new Set(rows.map((r) => `${r.personId}|${r.currency}`))) {
      const [personId, currency] = key.split('|');
      const sum = await tx.ownerLedgerEntry.aggregate({ where: { personId, currency }, _sum: { amount: true } });
      const reversed = entries
        .filter((e) => e.personId === personId && e.currency === currency)
        .reduce((acc, e) => acc.plus(e.amount.toString()), new Decimal(0));
      balanceAfter.set(key, new Decimal(sum?._sum?.amount?.toString() ?? '0').minus(reversed).toFixed(2));
    }
    const grouped = new Map<string, DeliveredShare & { total: Decimal }>();
    for (const r of rows) {
      const via = r.movementId ? 'custody' : 'payout';
      const key = `${r.personId}|${r.currency}|${via}`;
      const acc = grouped.get(key) ?? {
        personId: r.personId,
        name: personName(people.find((p) => p.id === r.personId)) || r.personId,
        currency: r.currency,
        amount: '0.00',
        via,
        deleted: Boolean(people.find((p) => p.id === r.personId)?.deletedAt),
        balanceAfter: balanceAfter.get(`${r.personId}|${r.currency}`) ?? '0.00',
        total: new Decimal(0),
      };
      acc.total = acc.total.plus(r.amount);
      acc.amount = acc.total.toFixed(2);
      grouped.set(key, acc);
    }
    return [...grouped.values()].map(({ total: _total, ...share }) => share);
  }

  /** El renglón de punitorios que agregó el cobro sale y sus punitorios vuelven a pendientes. */
  private async revertPenalties(
    tx: Db,
    liquidacionId: string,
    payment: { penaltyLineItemId?: string | null; settledPenaltyIds?: unknown },
  ) {
    const penaltyIds = Array.isArray(payment.settledPenaltyIds) ? (payment.settledPenaltyIds as string[]) : [];
    if (!payment.penaltyLineItemId && penaltyIds.length === 0) return null;
    const line = payment.penaltyLineItemId
      ? await tx.liquidacionLineItem.findFirst({ where: { id: payment.penaltyLineItemId, liquidacionId } })
      : null;
    if (line) await tx.liquidacionLineItem.delete({ where: { id: line.id } });
    const released =
      penaltyIds.length > 0
        ? (
            await tx.penalty.updateMany({
              where: { id: { in: penaltyIds }, settledLiquidacionId: liquidacionId },
              data: { settledLiquidacionId: null },
            })
          ).count
        : 0;
    const totals = await this.liquidaciones.recalculateTotalsInTx(tx, liquidacionId);
    return { lineItem: auditJson(line), releasedPenalties: penaltyIds, released, total: totals.total.toString() };
  }
}

/** 409 con datos además del código y el mensaje. */
function conflictWith(error: string, body: { message: string } & Record<string, unknown>) {
  const err = conflict(error, body.message);
  Object.assign(err.getResponse() as object, body);
  return err;
}
