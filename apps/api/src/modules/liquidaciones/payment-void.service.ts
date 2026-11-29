import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CashDirection,
  FinancialAccountKind,
  LiquidacionStatus,
  PaymentMethod,
  VoidPaymentSchema,
  todayInAR,
} from '@realfy/shared';
import Decimal from 'decimal.js';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { parseOrThrow } from '../../common/validation/zod';
import { CashService } from '../cash/cash.service';
import { auditJson, conflict, notFound } from '../cash/cash.errors';
import { writeEntries } from '../owner-accounts/ledger-posting';
import { OperationalDefaultsService } from '../tenants/operational-defaults.service';
import { ACTIVE_PAYMENTS } from './receivables';

type Db = any;

/** Origen de los contramovimientos y contraasientos de una anulación. */
const PAYMENT_VOID_SOURCE = 'PaymentVoid';

/** Una factura del cobro que sigue vigente: emitida y sin una nota de crédito emitida que la anule. */
function isActiveInvoice(c: { status: string; originalComprobanteId: string | null; creditNotes?: { status: string }[] }) {
  return c.status === 'Emitido' && !c.originalComprobanteId && !(c.creditNotes ?? []).some((n) => n.status === 'Emitido');
}

/**
 * Anulación de un cobro (DEF-251). Nada se borra: el cobro queda anulado y visible, con fecha,
 * autor y motivo, y deja de contar en el saldo. En la misma transacción, con la liquidación
 * bloqueada:
 * - cada movimiento de caja del cobro (y de sus compensaciones) recibe su contramovimiento,
 *   en la misma cuenta y con la fecha de hoy;
 * - cada asiento de la cuenta corriente de los locadores recibe su contraasiento (si el
 *   estado de cuenta ya se emitió, el contraasiento entra en el próximo);
 * - el recibo queda anulado (su número no se reasigna);
 * - los trabajos de facturación por cuenta del locador que no se emitieron se omiten;
 * - la liquidación Pagada vuelve a Enviada, o a Vencida si su vencimiento ya pasó.
 * Una fila de auditoría guarda el cobro antes y después y todo lo que se revirtió.
 *
 * No se anula: un cobro ya anulado, la aplicación del depósito (se revierte desde la
 * liquidación de egreso), un cobro con una factura vigente (primero va la nota de crédito) y un
 * cobro cuya parte en custodia ya se entregó al locador.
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
  ) {}

  async void(liquidacionId: string, paymentId: string, data: unknown) {
    const { reason } = parseOrThrow(VoidPaymentSchema, data, 'Invalid void data');
    const tenantId = this.tenantContext.getTenantId()!;
    const userId = this.tenantContext.getUserId() ?? null;
    const { ownerAccounts } = await this.operationalDefaults.get(tenantId);

    const summary = await this.prisma.client.$transaction(async (tx: Db) => {
      const locked: { id: string }[] = await tx.$queryRaw(
        Prisma.sql`SELECT id FROM liquidaciones WHERE id = ${liquidacionId} AND "tenantId" = ${tenantId} FOR UPDATE`,
      );
      if (locked.length === 0) throw notFound('LIQUIDACION_NOT_FOUND', 'La liquidación ya no existe.');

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
          'La aplicación del depósito no se anula acá: se revierte desde la liquidación de egreso.',
        );
      }
      if ((payment.comprobantes ?? []).some(isActiveInvoice)) {
        throw conflict(
          'PAYMENT_HAS_INVOICE',
          'El cobro tiene una factura vigente: emití primero la nota de crédito y después anulá el cobro.',
        );
      }

      const today = todayInAR();
      const note = `Anulación del cobro: ${reason}`;
      const sources = [
        { sourceType: 'Payment', sourceId: payment.id },
        ...(payment.compensations ?? []).map((c: { id: string }) => ({ sourceType: 'Compensation', sourceId: c.id })),
      ];

      // Caja: un contramovimiento por cada movimiento del cobro y de sus compensaciones.
      const movements: any[] = await tx.cashMovement.findMany({
        where: { OR: sources },
        include: { account: { select: { id: true, kind: true } } },
        orderBy: { createdAt: 'asc' },
      });
      await this.assertCustodyStillHeld(tx, tenantId, movements);
      for (const m of movements) {
        await this.cash.recordMovement(tx, {
          tenantId,
          accountId: m.accountId,
          date: today,
          direction: m.direction === CashDirection.In ? CashDirection.Out : CashDirection.In,
          amount: new Decimal(m.amount.toString()),
          currency: m.currency,
          category: m.category,
          counterpartyId: m.counterpartyId ?? null,
          contractId: m.contractId ?? null,
          sourceType: PAYMENT_VOID_SOURCE,
          sourceId: payment.id,
          note,
        });
      }

      // Cuenta corriente de los locadores: un contraasiento por asiento, con fecha de hoy.
      const entries: any[] = await tx.ownerLedgerEntry.findMany({ where: { OR: sources } });
      const ledgerEntries = await writeEntries(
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
        })),
      );

      // Facturación por cuenta del locador que todavía no se emitió: ya no hay cobro que facturar.
      const skippedJobs = await tx.lessorInvoiceJob.updateMany({
        where: { sourceType: 'Payment', sourceId: payment.id, status: { in: ['Pendiente', 'Fallido'] } },
        data: { status: 'Omitido', lastError: 'El cobro se anuló.' },
      });

      const voidedAt = new Date();
      if (payment.receiptId) {
        await tx.receipt.update({ where: { id: payment.receiptId }, data: { voidedAt } });
      }
      const updated = await tx.payment.update({
        where: { id: payment.id },
        data: { voidedAt, voidedById: userId, voidReason: reason },
      });

      // El estado de la liquidación sale de los cobros que quedan vigentes.
      const liquidacion = await tx.liquidacion.findFirst({
        where: { id: liquidacionId },
        select: { id: true, status: true, dueDate: true, paidAt: true },
      });
      let statusAfter = liquidacion.status;
      if (liquidacion.status === LiquidacionStatus.Pagada) {
        statusAfter = liquidacion.dueDate.getTime() < today.getTime() ? LiquidacionStatus.Vencida : LiquidacionStatus.Enviada;
        await tx.liquidacion.update({ where: { id: liquidacionId }, data: { status: statusAfter, paidAt: null } });
      }
      const remaining = await tx.payment.count({ where: { liquidacionId, ...ACTIVE_PAYMENTS } });

      const compensations: { id: string }[] = payment.compensations ?? [];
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
          ledgerEntries: entries.map((e) => e.id),
          ledgerReversals: ledgerEntries,
          compensations: compensations.map((c) => c.id),
          receiptId: payment.receiptId ?? null,
          lessorInvoiceJobsSkipped: skippedJobs.count,
          activePaymentsLeft: remaining,
        },
      });
      return { payment: updated, statusAfter, movements: movements.length, ledgerEntries };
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

  /**
   * La parte de los locadores que entró en custodia tiene que seguir ahí: si ya se entregó, el
   * contramovimiento dejaría la custodia en negativo y la anulación no tiene de dónde salir.
   */
  private async assertCustodyStillHeld(tx: Db, tenantId: string, movements: any[]) {
    const needed = new Map<string, Decimal>();
    for (const m of movements) {
      if (m.account?.kind !== FinancialAccountKind.Custodia) continue;
      const signed = new Decimal(m.amount.toString()).times(m.direction === CashDirection.In ? 1 : -1);
      needed.set(m.accountId, (needed.get(m.accountId) ?? new Decimal(0)).plus(signed));
    }
    for (const [accountId, amount] of needed) {
      if (!amount.gt(0)) continue;
      await this.cash.lockAccount(tx, tenantId, accountId);
      const balance = (await this.cash.balances(tx, [accountId])).get(accountId) ?? new Decimal(0);
      if (balance.lt(amount)) {
        throw conflict(
          'PAYMENT_CUSTODY_DELIVERED',
          'La parte del locador de este cobro ya se entregó desde la custodia: registrá la devolución antes de anular el cobro.',
        );
      }
    }
  }
}
