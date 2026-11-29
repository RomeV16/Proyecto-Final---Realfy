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
import { auditJson, conflict, notFound } from '../cash/cash.errors';
import { withReceiptLabel } from '../cash/receipts.service';
import { hasInvoicingInProgress, INVOICING_CLAIM_TTL_MS } from '../invoices/payment-invoice-guard';
import { writeEntries } from '../owner-accounts/ledger-posting';
import { OperationalDefaultsService } from '../tenants/operational-defaults.service';
import { LiquidacionesService } from './liquidaciones.service';
import { ACTIVE_PAYMENTS } from './receivables';

type Db = any;

/** Origen de los contramovimientos y contraasientos de una anulación. */
const PAYMENT_VOID_SOURCE = 'PaymentVoid';

/** Un trabajo de facturación «en curso» bloquea la anulación durante el mismo tiempo que una emisión. */
export const INVOICING_IN_PROGRESS_MS = INVOICING_CLAIM_TTL_MS;

/** Pagos al locador (transferencia o entrega, también la entrega desde la custodia). */
const PAYOUT_TYPES = [OwnerLedgerEntryType.Transferencia, OwnerLedgerEntryType.EntregaEfectivo];

/** Estados de cuenta emitidos: un asiento que ya entró en uno no cambia de período. */
const ISSUED_STATEMENTS = ['Emitido', 'Enviado'];

/** Una factura del cobro que sigue vigente: emitida y sin una nota de crédito emitida que la anule. */
function isActiveInvoice(c: { status: string; originalComprobanteId: string | null; creditNotes?: { status: string }[] }) {
  return c.status === 'Emitido' && !c.originalComprobanteId && !(c.creditNotes ?? []).some((n) => n.status === 'Emitido');
}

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
          comprobantes: { select: { id: true, status: true, originalComprobanteId: true, creditNotes: { select: { status: true } } } },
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
      if ((payment.comprobantes ?? []).some(isActiveInvoice)) {
        throw conflict(
          'PAYMENT_HAS_INVOICE',
          'El cobro tiene una factura vigente: emití primero la nota de crédito y después anulá el cobro.',
        );
      }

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
      // ellas, la que cubriría una parte de custodia ya entregada (N9).
      const coverAccounts = await this.coverAccounts(tx, movements);
      const accountIds = [...new Set([...movements.map((m) => m.accountId as string), ...[...coverAccounts.values()].map((a) => a.id)])].sort(
        (a, b) => a.localeCompare(b),
      );
      for (const accountId of accountIds) await this.cash.lockAccount(tx, tenantId, accountId);

      // Lo que ya se le entregó al locador: con confirmación, queda debiéndolo.
      const custodyDelivered = await this.custodyDelivered(tx, movements);
      const paidOut = await this.paidOut(tx, entries, custodyDelivered);
      const delivered = await this.describe(tx, [...custodyDelivered, ...paidOut]);
      if (delivered.length > 0 && !acknowledgeLessorDebt) {
        throw conflictWith('LESSOR_SHARE_ALREADY_DELIVERED', {
          message:
            'La parte de este cobro ya se le entregó al locador: confirmá la anulación para que quede debiéndola (entra en su próximo estado de cuenta).',
          delivered,
        });
      }

      // Caja: un contramovimiento por cada movimiento; en custodia, la parte entregada sale de la
      // cuenta de la inmobiliaria (la custodia ya no la tiene) con su movimiento.
      const counterMovements: string[] = [];
      for (const m of movements) {
        const amount = new Decimal(m.amount.toString());
        const deliveredHere = custodyDelivered.find((d) => d.movementId === m.id)?.amount ?? new Decimal(0);
        const held = amount.minus(deliveredHere);
        if (held.gt(0)) {
          const reversed = await this.cash.recordMovement(tx, {
            tenantId,
            accountId: m.accountId,
            date: today,
            direction: m.direction === CashDirection.In ? CashDirection.Out : CashDirection.In,
            amount: held,
            currency: m.currency,
            category: m.category,
            counterpartyId: m.counterpartyId ?? null,
            contractId: m.contractId ?? null,
            sourceType: PAYMENT_VOID_SOURCE,
            sourceId: payment.id,
            note,
          });
          counterMovements.push(reversed.id);
        }
        if (deliveredHere.gt(0)) {
          const agency = coverAccounts.get(m.currency);
          if (!agency) {
            throw conflict(
              'AGENCY_ACCOUNT_REQUIRED',
              `La parte en custodia ya entregada la cubre la inmobiliaria, pero no tiene una cuenta en ${m.currency}: creá su caja en esa moneda y volvé a anular.`,
            );
          }
          const covered = await this.cash.recordMovement(tx, {
            tenantId,
            accountId: agency.id,
            date: today,
            direction: CashDirection.Out,
            amount: deliveredHere,
            currency: m.currency,
            category: CashCategory.Custodia,
            counterpartyId: m.counterpartyId ?? null,
            contractId: m.contractId ?? null,
            sourceType: PAYMENT_VOID_SOURCE,
            sourceId: payment.id,
            note: `${note} (la parte en custodia ya se le había entregado al locador: la cubre la inmobiliaria y el locador la debe)`,
          });
          counterMovements.push(covered.id);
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
        },
      });
      return { payment: updated, statusAfter, movements: counterMovements.length, ledgerEntries: reversalEntries.length, delivered };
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

  /** Una emisión de comprobante sobre el cobro que está corriendo: la anulación espera. */
  private async assertNoInvoicingInProgress(tx: Db, payment: { id: string }) {
    const since = new Date(Date.now() - INVOICING_IN_PROGRESS_MS);
    const running = await tx.lessorInvoiceJob.count({
      where: { sourceType: 'Payment', sourceId: payment.id, status: 'EnCurso', lastAttemptAt: { gt: since } },
    });
    if (running > 0 || (await hasInvoicingInProgress(tx, payment.id))) {
      throw conflict(
        'PAYMENT_INVOICE_IN_PROGRESS',
        'Se está emitiendo un comprobante sobre este cobro: esperá a que termine y volvé a intentar.',
      );
    }
  }

  /**
   * Cuenta de la inmobiliaria que cubre, por moneda, la parte en custodia ya entregada (N9): la
   * cuenta en la que entró el cobro si es de la inmobiliaria; si no, su caja de esa moneda. Nunca
   * crea una cuenta: sin ninguna, la anulación responde 409 al necesitarla.
   */
  private async coverAccounts(tx: Db, movements: any[]) {
    const out = new Map<string, { id: string }>();
    const custodyCurrencies = new Set(
      movements.filter((m) => m.account?.kind === FinancialAccountKind.Custodia && m.direction === CashDirection.In).map((m) => m.currency as string),
    );
    for (const currency of custodyCurrencies) {
      const own = movements.find(
        (m) =>
          m.sourceType === 'Payment' &&
          m.direction === CashDirection.In &&
          m.currency === currency &&
          m.account?.kind !== FinancialAccountKind.Custodia,
      );
      if (own) {
        out.set(currency, { id: own.accountId });
        continue;
      }
      const caja = await tx.financialAccount.findFirst({
        where: { kind: FinancialAccountKind.Caja, currency, ownerPersonId: null, isActive: true },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
      if (caja) out.set(currency, caja);
    }
    return out;
  }

  /**
   * Lo que de este cobro ya salió de cada custodia (N1). La custodia es una por locador y moneda,
   * así que se mide la parte de ESTE cobro por orden de llegada sobre todos los movimientos reales
   * de la cuenta. Una anulación anterior no se saca: su contramovimiento achica la entrada del
   * cobro que anuló (lo que no se había entregado) y cancela las salidas de sus compensaciones,
   * así que lo que esa entrada tenía ya entregado sigue consumiendo las salidas que lo entregaron.
   */
  private async custodyDelivered(tx: Db, movements: any[]) {
    const out: { movementId: string; personId: string; currency: string; amount: Decimal }[] = [];
    for (const m of movements) {
      if (m.account?.kind !== FinancialAccountKind.Custodia || m.direction !== CashDirection.In || m.sourceType !== 'Payment') continue;
      const all: any[] = await tx.cashMovement.findMany({
        where: { accountId: m.accountId },
        select: { id: true, direction: true, amount: true, createdAt: true, sourceType: true, sourceId: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      const compensationIds = [...new Set(all.filter((x) => x.sourceType === 'Compensation').map((x) => x.sourceId as string))];
      const paymentOfCompensation = new Map<string, string>(
        compensationIds.length
          ? (await tx.compensation.findMany({ where: { id: { in: compensationIds } }, select: { id: true, paymentId: true } })).map(
              (c: { id: string; paymentId: string }) => [c.id, c.paymentId],
            )
          : [],
      );
      const paymentOf = (x: any): string | null =>
        x.sourceType === 'Payment' ? x.sourceId : x.sourceType === 'Compensation' ? (paymentOfCompensation.get(x.sourceId) ?? null) : null;
      // Contramovimientos de cada anulación: una salida revierte la entrada de ese cobro y una
      // entrada revierte las salidas de sus compensaciones.
      const reversedIn = new Map<string, Decimal>();
      const reversedOut = new Map<string, Decimal>();
      for (const x of all.filter((y) => y.sourceType === PAYMENT_VOID_SOURCE)) {
        const target = x.direction === CashDirection.Out ? reversedIn : reversedOut;
        target.set(x.sourceId, (target.get(x.sourceId) ?? new Decimal(0)).plus(x.amount.toString()));
      }
      const take = (pool: Map<string, Decimal>, owner: string | null, amount: Decimal) => {
        const left = owner ? pool.get(owner) : undefined;
        if (!left || !left.gt(0)) return amount;
        const cut = Decimal.min(left, amount);
        pool.set(owner!, left.minus(cut));
        return amount.minus(cut);
      };
      let outs = new Decimal(0);
      let before = new Decimal(0);
      let lot = new Decimal(0);
      for (const x of all.filter((y) => y.sourceType !== PAYMENT_VOID_SOURCE)) {
        const amount = new Decimal(x.amount.toString());
        if (x.direction === CashDirection.In) {
          const kept = take(reversedIn, paymentOf(x), amount);
          if (x.id === m.id) lot = kept;
          else if (x.createdAt.getTime() < m.createdAt.getTime() || (x.createdAt.getTime() === m.createdAt.getTime() && x.id < m.id)) {
            before = before.plus(kept);
          }
        } else {
          outs = outs.plus(take(reversedOut, paymentOf(x), amount));
        }
      }
      // Por orden de llegada: las salidas consumen primero lo que entró antes.
      const consumed = Decimal.min(lot, Decimal.max(new Decimal(0), outs.minus(before)));
      if (consumed.gt(0)) out.push({ movementId: m.id, personId: m.counterpartyId, currency: m.currency, amount: consumed });
    }
    return out;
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

  /** Nombre del locador e importe como texto, agrupado por locador, moneda y vía. */
  private async describe(tx: Db, rows: { personId: string; currency: string; amount: Decimal; movementId?: string }[]): Promise<DeliveredShare[]> {
    if (rows.length === 0) return [];
    const people: any[] = await tx.person.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.personId))] } },
      select: { id: true, firstName: true, lastName: true },
    });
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
        total: new Decimal(0),
      };
      acc.total = acc.total.plus(r.amount);
      acc.amount = acc.total.toFixed(2);
      grouped.set(key, acc);
    }
    return [...grouped.values()].map((g) => ({ personId: g.personId, name: g.name, currency: g.currency, amount: g.amount, via: g.via }));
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
