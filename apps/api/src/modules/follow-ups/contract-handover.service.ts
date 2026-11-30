import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import {
  ContractAgreementKind,
  ContractStatus,
  DepositStatus,
  FollowUpOutcome,
  HandoverSchema,
  ScheduleStatus,
  todayInAR,
} from '@realfy/shared';
import { assertPropertyActive } from '../../common/errors/assert-active';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { parseOrThrow } from '../../common/validation/zod';
import { auditJson, badRequest, conflict, dayStart, notFound } from '../cash/cash.errors';
import { lockContract, runLocked } from '../contracts/contract-editable-fields';
import { assertLessorAccountsAlive } from '../contracts/lessor-rules';
import {
  EDITABLE_SETTLEMENT,
  assertEndAllowed,
  assessContractEnd,
  billingEndDate,
  dayIso,
  monthStart,
  occupancyAfterEnd,
  OCCUPYING_STATUSES,
  OPEN_END,
  isUndecidedExpired,
  rentalOccupyingBetween,
} from '../contracts/contract-end';
import { getEffectiveEndDate } from '../contracts/contract-terms';
import { ContractsService } from '../contracts/contracts.service';
import { occupiesRentalOperation, occupyRentalOperation } from '../contracts/property-occupancy';
import { LiquidacionesService } from '../liquidaciones/liquidaciones.service';
import { FollowUpsService } from './follow-ups.service';

/** Estados de una liquidación que no está emitida. */
const NOT_ISSUED = [...EDITABLE_SETTLEMENT, 'Anulada'];

/** Operaciones auditadas que mueven el fin real de un contrato: la última de ellas es la que se puede deshacer. */
const END_OPERATIONS = ['handover', 'handover-undo', 'oral-extension', 'oral-extension-undo', 'termination', 'expired-at-real-end'];

/** Lo que la entrega informa además del contrato: lo que no se pudo ajustar solo y lo que queda por hacer. */
export interface HandoverReport {
  /** Meses con liquidación en borrador cuyo alquiler se recalculó hasta la fecha de entrega. */
  recalculatedPeriods: string[];
  /** Borradores del mes de la entrega que no se pudieron recalcular (alquiler cargado a mano). */
  keptPeriods: string[];
  /** La liquidación del mes de la entrega ya emitida por el mes completo: no se toca. */
  settledMonth: { liquidacionId: string; period: string; status: string } | null;
  /** Depósito sin devolver: el egreso es donde se liquida. */
  deposit: { id: string; amount: string; currency: string; status: string } | null;
  /** Llaves devueltas después del fin que se factura: días de ocupación posteriores e importe sugerido (no se cobra solo). */
  postTermination?: PostTermination | null;
  /**
   * La fecha real de entrega que informó la persona cuando la registrada es anterior (la última posible, porque otro
   * alquiler ya ocupa la propiedad desde antes por un dato viejo), con ese contrato. Queda también en la auditoría.
   */
  reportedDeliveredAt?: string | null;
  reportedBlockedBy?: { id: string; startDate: string } | null;
}

/** La fecha real informada de una entrega registrada antes (ver `HandoverReport.reportedDeliveredAt`). */
interface ReportedHandover {
  reportedDeliveredAt: string;
  reportedBlockedBy: { id: string; startDate: string } | null;
}

/**
 * Entrega de la propiedad y deshacer una prórroga de palabra.
 *
 * Registrar la entrega es el cierre normal de un contrato cuyo inquilino se fue: la fecha queda como fin
 * real (el último mes se prorratea hasta ella), el contrato pasa a Vencido, inactivo y con fecha de cierre,
 * y deja de ocupar la propiedad. Rescindir, en cambio, es terminar antes de plazo con su motivo
 * (`ContractTerminationService`, con las mismas reglas del fin real); un contrato rescindido registra después la
 * entrega de las llaves sin dejar de estar rescindido.
 */
@Injectable()
export class ContractHandoverService {
  private readonly logger = new Logger(ContractHandoverService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
    private readonly contracts: ContractsService,
    private readonly followUps: FollowUpsService,
    private readonly liquidaciones: LiquidacionesService,
  ) {
    // Crear o activar un contrato puede cerrar, en la misma transacción, el vencido sin decisión de la propiedad.
    this.contracts.registerPreviousCloser((tx, tenantId, previousId, deliveredOn, next) =>
      this.closeUndecidedInTx(tx, tenantId, previousId, deliveredOn, next),
    );
  }

  async register(contractId: string, data: unknown) {
    const input = parseOrThrow(HandoverSchema, data, 'Invalid handover data');
    const tenantId = this.tenantContext.getTenantId()!;
    const deliveredAt = dayStart(input.deliveredAt);
    if (deliveredAt.getTime() > todayInAR().getTime()) {
      throw badRequest('HANDOVER_IN_FUTURE', 'The handover date cannot be in the future');
    }
    // La fecha real, cuando se registra una anterior (la última posible): posterior a la registrada y no futura.
    const reportedAt = input.reportedDeliveredAt ? dayStart(input.reportedDeliveredAt) : null;
    if (reportedAt && reportedAt.getTime() > todayInAR().getTime()) {
      throw badRequest('HANDOVER_IN_FUTURE', 'The reported handover date cannot be in the future');
    }
    if (reportedAt && reportedAt.getTime() <= deliveredAt.getTime()) {
      throw badRequest('REPORTED_HANDOVER_NOT_AFTER', 'The reported handover date must be after the registered one');
    }

    // Primero el contrato (bloqueado) y el estado releído; después liquidaciones, seguimientos y propiedad.
    const report = await runLocked(this.prisma, (tx: any) => this.registerInTx(tx, tenantId, contractId, deliveredAt, input.note ?? null, reportedAt));

    this.contracts.summarizeClosure(tenantId, contractId);
    this.logger.log('Handover recorded', { contractId, tenantId, deliveredAt: input.deliveredAt });
    return { ...(await this.contracts.findOne(contractId)), handover: report };
  }

  /**
   * «Registrar entrega» dentro de una transacción ya abierta: bloquea el contrato (primer paso), relee su estado y hace
   * todo lo de la entrega. La usan la entrega y el cierre del vencido sin decisión al cargar el contrato siguiente
   * (`closeUndecidedInTx`), así que las dos tienen las mismas validaciones, bloqueos, auditoría y seguimientos.
   */
  private async registerInTx(
    tx: any,
    tenantId: string,
    contractId: string,
    deliveredAt: Date,
    note: string | null,
    reportedAt: Date | null,
    nextContractId: string | null = null,
  ): Promise<HandoverReport> {
    const contract = await lockContract(tx, tenantId, contractId);
    if (!contract) throw notFound('CONTRACT_NOT_FOUND', 'Contract not found');
    // Activo, o vencido sin decisión (heredado de una importación: sigue activo y sin fecha de cierre), o rescindido
    // y todavía sin la devolución de las llaves.
    const undecided = contract.status === ContractStatus.Vencido && contract.isActive && !contract.closedAt;
    const rescinded = contract.status === ContractStatus.Rescindido && !contract.deliveredAt;
    // Vencido al pasar su fin real (por el proceso diario): decidido, sin facturar más, pero sin las llaves registradas.
    const expired = contract.status === ContractStatus.Vencido && !contract.isActive && !contract.closedAt && !contract.deliveredAt;
    if (contract.status !== ContractStatus.Activo && !undecided && !rescinded && !expired) {
      throw conflict(
        'CONTRACT_NOT_ACTIVE',
        'Only an active contract, an expired one without a decision or a terminated one without its handover can be handed over',
      );
    }
    if (deliveredAt.getTime() < contract.startDate.getTime()) {
      throw badRequest('HANDOVER_BEFORE_START', 'The handover cannot be before the contract starts');
    }
    // Lo que ocupaba hasta hoy: el fin efectivo, o el fin de la facturación de un rescindido (pendiente de entrega, la
    // propiedad seguía ocupada). Una entrega posterior no puede pisar a otro alquiler que ya empezó.
    await this.assertDeliveryFree(tx, contract, rescinded ? billingEndDate(contract) : getEffectiveEndDate(contract), deliveredAt);
    const reported = reportedAt ? await this.reportedHandover(tx, contract, deliveredAt, reportedAt) : null;
    if (rescinded) return this.registerAfterTermination(tx, contract, deliveredAt, note, reported);
    // Una entrega anterior al fin real de un vencido por su fin real es la de siempre (prorratea el último mes, con el
    // mismo piso de lo emitido); en su fin real o después, solo guarda la fecha y lo cierra.
    if (expired && deliveredAt.getTime() >= contract.actualEndDate.getTime()) {
      return this.registerAfterExpiry(tx, contract, deliveredAt, note, reported);
    }

    // La fecha real manda, aunque el mes ya esté emitido: el piso es el inicio del último período emitido.
    const end = await assessContractEnd(tx, contractId, deliveredAt);
    assertEndAllowed(end, 'HANDOVER_TOO_EARLY', 'handover');
    const deliveryMonth = end.month;
    const issuedThatMonth = end.issuedThatMonth;

    const oldEnd = getEffectiveEndDate(contract);
    const skippedSchedule: { id: string }[] = await tx.adjustmentSchedule.findMany({
      where: { contractId, status: ScheduleStatus.Pending },
      select: { id: true },
    });
    await tx.contract.update({
      where: { id: contractId },
      data: { actualEndDate: deliveredAt, deliveredAt, status: ContractStatus.Vencido, isActive: false, closedAt: new Date() },
    });
    await tx.adjustmentSchedule.updateMany({
      where: { contractId, status: ScheduleStatus.Pending },
      data: { status: ScheduleStatus.Skipped },
    });
    const closedFollowUps = await this.followUps.closeOpenIds(tx, contractId, FollowUpOutcome.Devuelto);
    await this.contracts.releaseProperty(tx, contract);
    // El borrador del mes de la entrega pasa al alquiler prorrateado hasta la fecha, en la misma transacción.
    const drafts = await this.liquidaciones.recalculateDraftRent(tx, tenantId, contractId, deliveryMonth, 'handover-prorate');

    const report: HandoverReport = {
      recalculatedPeriods: drafts.recalculated,
      keptPeriods: drafts.kept,
      settledMonth: issuedThatMonth
        ? { liquidacionId: issuedThatMonth.id, period: dayIso(new Date(issuedThatMonth.period)), status: issuedThatMonth.status }
        : null,
      deposit: await pendingDeposit(tx, contractId),
      ...reported,
    };
    await this.audit.record(tx, {
      action: 'UPDATE',
      entity: 'Contract',
      entityId: contractId,
      before: auditJson({ status: contract.status, isActive: contract.isActive, actualEndDate: contract.actualEndDate, endDate: contract.endDate }),
      after: auditJson({ status: ContractStatus.Vencido, isActive: false, actualEndDate: deliveredAt, endDate: contract.endDate }),
      metadata: {
        operation: 'handover',
        ...(nextContractId ? { closedForNextContract: nextContractId } : {}),
        previousEffectiveEnd: oldEnd,
        note,
        followUpsClosed: closedFollowUps.length,
        // Para deshacer la entrega: lo que ésta salteó y cerró, y cómo estaba el contrato.
        followUpIds: closedFollowUps,
        skippedScheduleIds: skippedSchedule.map((s) => s.id),
        previous: auditJson({
          status: contract.status,
          isActive: contract.isActive,
          actualEndDate: contract.actualEndDate,
          closedAt: contract.closedAt,
          deliveredAt: contract.deliveredAt ?? null,
        }),
        recalculatedPeriods: report.recalculatedPeriods,
        // La liquidación del mes de la entrega ya emitida por el mes completo queda como estaba: constancia.
        fullMonthSettlement: report.settledMonth,
        depositPending: report.deposit,
        ...reported,
      },
    });
    return report;
  }

  /**
   * El vencido sin decisión que se cierra en el mismo paso en que se crea o activa el contrato siguiente de la
   * propiedad (`closePrevious`): tiene que seguir sin decisión con el contrato bloqueado, y la entrega tiene que ser
   * anterior al inicio del siguiente y no futura. Lo demás es «Registrar entrega».
   */
  async closeUndecidedInTx(
    tx: any,
    tenantId: string,
    previousId: string,
    deliveredOn: Date,
    next: { id: string | null; startDate: Date; propertyId: string; contractType: string },
  ): Promise<HandoverReport> {
    if (deliveredOn.getTime() > todayInAR().getTime()) {
      throw badRequest('HANDOVER_IN_FUTURE', 'The handover date cannot be in the future');
    }
    if (deliveredOn.getTime() >= next.startDate.getTime()) {
      throw badRequest('PREVIOUS_DELIVERY_NOT_BEFORE_START', 'The handover of the previous contract must be before the new contract starts');
    }
    const previous = await lockContract(tx, tenantId, previousId);
    const undecided =
      previous &&
      isUndecidedExpired(previous) &&
      previous.propertyId === next.propertyId &&
      previous.contractType === next.contractType;
    if (!undecided) {
      throw conflict('PREVIOUS_CONTRACT_MISMATCH', 'That contract is not the undecided expired contract of this property (it may have been closed already)');
    }
    return this.registerInTx(tx, tenantId, previousId, deliveredOn, 'Entrega registrada al cargar el contrato siguiente', null, next.id);
  }

  /**
   * Una entrega posterior a lo que el contrato ocupaba (`from`) le agrega días que se le facturan o se le cobran al
   * inquilino: no puede pisar a otro alquiler que ya ocupa la propiedad en esos días. Responde 409 con ese contrato y
   * la última fecha de entrega posible. Orden de bloqueos: contrato (ya tomado) → propiedad.
   */
  private async assertDeliveryFree(tx: any, contract: any, from: Date | null, deliveredAt: Date): Promise<void> {
    if (!from || !occupiesRentalOperation(contract.contractType)) return;
    await this.contracts.lockRentalProperty(tx, contract.propertyId, contract.contractType);
    const other = await rentalOccupyingBetween(tx, contract, from, deliveredAt);
    if (!other) return;
    const start = new Date(other.startDate);
    // El otro ocupa desde su inicio, inclusive: la entrega puede ser, como mucho, el día anterior.
    const dayBefore = new Date(start.getTime() - 86_400_000);
    const latest = dayBefore.getTime() > from.getTime() ? dayBefore : from;
    throw new ConflictException({
      error: 'HANDOVER_OVERLAPS_CONTRACT',
      message: `Another rental occupies the property since ${dayIso(start)}: the handover can be on ${dayIso(latest)} at the latest (send the real date as reportedDeliveredAt)`,

      error: 'HANDOVER_OVERLAPS_CONTRACT', params: { startDate: dayIso(start) },
      message: `Another rental occupies the property since ${dayIso(start)}: the handover cannot be after that day`,
      contract: { id: other.id, startDate: dayIso(start) },
      latestHandover: dayIso(latest),
    });
  }

  /**
   * La fecha real que informó la persona al registrar la entrega en una fecha anterior, con el alquiler que ocupa la
   * propiedad entre las dos (el dato viejo que obligó a adelantarla), si lo hay.
   */
  private async reportedHandover(tx: any, contract: any, deliveredAt: Date, reportedAt: Date): Promise<ReportedHandover> {
    const other = occupiesRentalOperation(contract.contractType) ? await rentalOccupyingBetween(tx, contract, deliveredAt, reportedAt) : null;
    return {
      reportedDeliveredAt: dayIso(reportedAt),
      reportedBlockedBy: other ? { id: other.id, startDate: dayIso(new Date(other.startDate)) } : null,
    };
  }

  /**
   * La entrega de las llaves de un contrato que pasó a Vencido al llegar su fin real (el proceso diario): su final ya
   * estaba decidido, así que la entrega guarda `deliveredAt` y lo cierra, sin mover el fin real ni tocar liquidaciones.
   * Una entrega posterior al inicio del contrato siguiente ya se rechazó con la última fecha posible (su fin real), y la
   * fecha real queda informada (`reportedDeliveredAt`).
   */
  private async registerAfterExpiry(
    tx: any,
    contract: any,
    deliveredAt: Date,
    note: string | null,
    reported: ReportedHandover | null,
  ): Promise<HandoverReport> {
    const contractId: string = contract.id;
    const closedAt = new Date();
    await tx.contract.update({ where: { id: contractId }, data: { deliveredAt, closedAt } });
    await this.contracts.releaseProperty(tx, contract);
    const report: HandoverReport = {
      recalculatedPeriods: [],
      keptPeriods: [],
      settledMonth: null,
      deposit: await pendingDeposit(tx, contractId),
      ...reported,
    };
    await this.audit.record(tx, {
      action: 'UPDATE',
      entity: 'Contract',
      entityId: contractId,
      before: auditJson({ status: contract.status, deliveredAt: null, closedAt: null }),
      after: auditJson({ status: contract.status, deliveredAt, closedAt }),
      metadata: {
        operation: 'handover',
        afterExpiry: true,
        note,
        followUpIds: [],
        skippedScheduleIds: [],
        previous: auditJson({ deliveredAt: null, closedAt: null }),
        recalculatedPeriods: [],
        depositPending: report.deposit,
        ...reported,
      },
    });
    return report;
  }

  /**
   * La entrega de las llaves de un contrato ya rescindido (ADR-0023). El contrato sigue Rescindido y la rescisión fija
   * el fin de la facturación: la entrega guarda `deliveredAt` y libera la propiedad, pero no mueve el fin real ni toca
   * liquidaciones. Si las llaves volvieron después de la fecha de la rescisión, informa los días de ocupación
   * posteriores y un importe sugerido (el alquiler vigente prorrateado) para cargarlo, si corresponde, como cargo al
   * inquilino (`POST /contracts/:id/post-termination-charge`). Nunca se cobra solo.
   */
  private async registerAfterTermination(
    tx: any,
    contract: any,
    deliveredAt: Date,
    note: string | null,
    reported: ReportedHandover | null = null,
  ): Promise<HandoverReport> {
    const contractId: string = contract.id;
    await tx.contract.update({ where: { id: contractId }, data: { deliveredAt } });
    // La propiedad seguía ocupada por este contrato hasta la entrega de las llaves.
    await this.contracts.releaseProperty(tx, contract);
    const end = billingEndDate(contract);
    const report: HandoverReport = {
      recalculatedPeriods: [],
      keptPeriods: [],
      settledMonth: null,
      deposit: await pendingDeposit(tx, contractId),
      postTermination: end ? postTerminationOf(contract, end, deliveredAt) : null,
      ...reported,
    };
    await this.audit.record(tx, {
      action: 'UPDATE',
      entity: 'Contract',
      entityId: contractId,
      before: auditJson({ status: contract.status, deliveredAt: contract.deliveredAt ?? null }),
      after: auditJson({ status: contract.status, deliveredAt }),
      metadata: {
        operation: 'handover',
        afterTermination: true,
        note,
        followUpIds: [],
        skippedScheduleIds: [],
        previous: auditJson({ deliveredAt: contract.deliveredAt ?? null }),
        recalculatedPeriods: [],
        postTermination: report.postTermination,
        depositPending: report.deposit,
        ...reported,
      },
    });
    return report;
  }

  /**
   * Deshace una entrega cargada por error: el contrato vuelve exactamente a como estaba (estado, `isActive`, fin
   * real, fecha de cierre, cronograma salteado, seguimientos y ocupación de la propiedad). Solo si la entrega es lo
   * último que le pasó al fin del contrato, no hay liquidaciones generadas después de ella y otro alquiler no ocupa
   * la propiedad.
   */
  async undoHandover(contractId: string) {
    const tenantId = this.tenantContext.getTenantId()!;

    await runLocked(this.prisma, async (tx: any) => {
      const contract = await lockContract(tx, tenantId, contractId);
      if (!contract) throw notFound('CONTRACT_NOT_FOUND', 'Contract not found');
      const closedByHandover = contract.status === ContractStatus.Vencido && !contract.isActive && !!contract.actualEndDate;
      const rescindedAndDelivered = contract.status === ContractStatus.Rescindido && !!contract.deliveredAt;
      if (!closedByHandover && !rescindedAndDelivered) {
        throw conflict('NO_HANDOVER', 'The contract has no handover to undo');
      }
      // Deshacer lo reabre: un locador vigente no puede quedar cobrando en una cuenta quitada mientras estaba cerrado.
      await assertLessorAccountsAlive(tx, contractId);
      if (rescindedAndDelivered) {
        await this.undoHandoverAfterTermination(tx, tenantId, contract);
        return;
      }
      const last = await this.lastEndEvent(tx, contractId);
      if (!last || last.changes?.operation !== 'handover') {
        throw conflict('NO_HANDOVER', 'The last change to the end of the contract is not a handover');
      }
      const meta = last.changes;
      // La entrega de un vencido al llegar su fin real solo guardó la fecha y lo cerró: vuelve a como estaba.
      if (meta.afterExpiry === true) {
        await tx.contract.update({ where: { id: contractId }, data: { deliveredAt: null, closedAt: null } });
        await this.audit.record(tx, {
          action: 'UPDATE',
          entity: 'Contract',
          entityId: contractId,
          before: auditJson({ deliveredAt: contract.deliveredAt, closedAt: contract.closedAt }),
          after: auditJson({ deliveredAt: null, closedAt: null }),
          metadata: { operation: 'handover-undo', afterExpiry: true, recalculatedPeriods: [] },
        });
        return;
      }
      const handoverAt: Date = last.createdAt;
      const deliveredAt: Date = contract.actualEndDate;
      const after = await tx.liquidacion.findMany({
        where: {
          contractId,
          status: { not: 'Anulada' },
          OR: [{ period: { gt: monthStart(deliveredAt) } }, { createdAt: { gt: handoverAt } }],
        },
        select: { id: true, period: true, status: true },
        orderBy: { period: 'asc' },
      });
      if (after.length > 0) {
        throw new ConflictException({
          error: 'HANDOVER_HAS_SETTLEMENTS',
          message: 'There are settlements generated after the handover: it cannot be undone',
          settlements: after.map((l: { id: string; period: Date; status: string }) => ({ id: l.id, period: l.period, status: l.status })),
        });
      }

      // El mes que la entrega recalculó (el de la entrega, prorrateado): si esa liquidación ya no se edita (aprobada,
      // enviada, vencida, pagada o cerrada sin cobro), volverla atrás la dejaría cobrada por otro importe sin diferencia.
      const prorated: string[] = meta.recalculatedPeriods ?? [];
      if (prorated.length > 0) {
        const issued = await tx.liquidacion.findFirst({
          where: { contractId, period: { in: prorated.map((p) => new Date(`${p}-01T00:00:00.000Z`)) }, status: { notIn: NOT_ISSUED } },
          select: { id: true, period: true, status: true },
          orderBy: { period: 'asc' },
        });
        if (issued) {
          throw new ConflictException({
            error: 'HANDOVER_MONTH_SETTLED',
            message:
              'The settlement of the handover month was prorated by the handover and is already issued: void it, or record the difference, before undoing the handover',
            settlement: { id: issued.id, period: issued.period, status: issued.status },
          });
        }
      }

      const previous = meta.previous ?? {};
      const previousActual: Date | null = previous.actualEndDate ? new Date(previous.actualEndDate) : null;
      const previousStatus: string = previous.status ?? ContractStatus.Activo;
      const previousActive: boolean = previous.isActive ?? true;
      const previousClosedAt: Date | null = previous.closedAt ? new Date(previous.closedAt) : null;
      const previousDelivered: Date | null = previous.deliveredAt ? new Date(previous.deliveredAt) : null;
      const restoredEnd = getEffectiveEndDate({ endDate: contract.endDate, actualEndDate: previousActual });

      if (previousActive) {
        // La propiedad vuelve a estar ocupada: se bloquea primero (antes de cualquier FOR SHARE sobre ella), tiene que
        // seguir viva y sin otro alquiler que la pise.
        await this.contracts.lockRentalProperty(tx, contract.propertyId, contract.contractType);
        await assertPropertyActive(tx, contract.propertyId);
        await this.contracts.assertNoOverlap(tx, {
          id: contract.id,
          propertyId: contract.propertyId,
          contractType: contract.contractType,
          startDate: contract.startDate,
          endDate: restoredEnd,
          actualEndDate: previousActual,
        });
      }
      await tx.contract.update({
        where: { id: contractId },
        data: { status: previousStatus, isActive: previousActive, actualEndDate: previousActual, closedAt: previousClosedAt, deliveredAt: previousDelivered },
      });
      const scheduleIds: string[] = meta.skippedScheduleIds ?? [];
      if (scheduleIds.length > 0) {
        await tx.adjustmentSchedule.updateMany({
          where: { id: { in: scheduleIds }, status: ScheduleStatus.Skipped },
          data: { status: ScheduleStatus.Pending },
        });
      }
      const reopened = await this.followUps.reopen(tx, meta.followUpIds ?? []);
      if (previousActive && previousStatus === ContractStatus.Activo && occupiesRentalOperation(contract.contractType)) {
        // Con las funciones de ocupación de la propiedad (también el alquiler temporario) y bajo su bloqueo.
        const occupied = await occupyRentalOperation(tx, tenantId, contract.propertyId, contract.contractType);
        if (occupied.outcome === 'unreachable') {
          throw conflict('RENTAL_OPERATION_ARCHIVED', 'The rental operation of the property cannot be occupied again');
        }
      }
      // El borrador del mes de la entrega vuelve al mes entero.
      const drafts = await this.liquidaciones.recalculateDraftRent(tx, tenantId, contractId, monthStart(deliveredAt), 'handover-undo');
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Contract',
        entityId: contractId,
        before: auditJson({ status: contract.status, isActive: contract.isActive, actualEndDate: contract.actualEndDate, closedAt: contract.closedAt }),
        after: auditJson({ status: previousStatus, isActive: previousActive, actualEndDate: previousActual, closedAt: previousClosedAt }),
        metadata: {
          operation: 'handover-undo',
          handoverAuditId: last.id,
          scheduleRestored: scheduleIds.length,
          followUpsReopened: reopened,
          recalculatedPeriods: drafts.recalculated,
        },
      });
    });

    this.logger.log('Handover undone', { contractId, tenantId });
    return this.contracts.findOne(contractId);
  }

  /**
   * Deshace la última prórroga de palabra: el fin real vuelve al anterior y el convenio se anula. Solo si no hay
   * liquidaciones (emitidas ni en borrador) más allá del fin anterior. Si la prórroga había reactivado un contrato
   * vencido, éste vuelve a Vencido con su fecha de cierre, libera la propiedad y reabre el seguimiento que cerró.
   */
  async undoExtension(contractId: string) {
    const tenantId = this.tenantContext.getTenantId()!;

    await runLocked(this.prisma, async (tx: any) => {
      const contract = await lockContract(tx, tenantId, contractId);
      if (!contract) throw notFound('CONTRACT_NOT_FOUND', 'Contract not found');
      // También la de un vencido al llegar su fin real (inactivo, sin cierre ni entrega): una prórroga cargada por error.
      const expired = contract.status === ContractStatus.Vencido && contract.isActive === false && !contract.closedAt && !contract.deliveredAt;
      if (contract.status !== ContractStatus.Activo && !expired) {
        throw conflict('CONTRACT_NOT_ACTIVE', 'Only the extension of an active contract can be undone');
      }
      if (!contract.actualEndDate) throw conflict('NO_EXTENSION', 'The contract has no oral extension to undo');

      const agreement = await tx.contractAgreement.findFirst({
        where: { contractId, kind: ContractAgreementKind.Prorroga, effectiveTo: contract.actualEndDate },
        orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
      });
      if (!agreement) throw conflict('NO_EXTENSION', 'The current end does not come from an oral extension');

      const previousEnd: Date = agreement.effectiveFrom;
      const beyond = await tx.liquidacion.findMany({
        where: { contractId, status: { not: 'Anulada' }, period: { gt: previousEnd } },
        select: { id: true, period: true, status: true },
        orderBy: { period: 'asc' },
      });
      if (beyond.length > 0) {
        throw new ConflictException({
          error: 'EXTENSION_HAS_SETTLEMENTS',
          message: 'There are settlements after the previous end: the extension cannot be undone',
          settlements: beyond.map((l: { id: string; period: Date; status: string }) => ({ id: l.id, period: l.period, status: l.status })),
        });
      }

      // La auditoría de la prórroga dice si reactivó un contrato vencido y qué seguimientos cerró.
      const extension = await tx.auditLog.findFirst({
        where: {
          entity: 'Contract',
          entityId: contractId,
          AND: [{ changes: { path: ['operation'], equals: 'oral-extension' } }, { changes: { path: ['agreementId'], equals: agreement.id } }],
        },
        orderBy: { createdAt: 'desc' },
      });
      const reactivated = extension?.changes?.reactivated === true;
      let restored: Date | null = previousEnd.getTime() === contract.endDate.getTime() ? null : previousEnd;
      // Sin fin real un contrato ocupa y se factura sin fin: con otro contrato posterior en la propiedad, deshacer la
      // prórroga deja el fin real en el fin pactado (nunca nulo), y si eso también pisa al posterior, 409.
      if (occupiesRentalOperation(contract.contractType)) {
        const later = await tx.contract.findFirst({
          where: {
            propertyId: contract.propertyId,
            contractType: contract.contractType,
            id: { not: contractId },
            status: { in: OCCUPYING_STATUSES },
            startDate: { gt: contract.startDate },
          },
          select: { id: true },
        });
        if (later) {
          restored = restored ?? new Date(contract.endDate);
          await this.contracts.lockRentalProperty(tx, contract.propertyId, contract.contractType);
          await this.contracts
            .assertNoOverlap(tx, {
              id: contractId,
              propertyId: contract.propertyId,
              contractType: contract.contractType,
              startDate: contract.startDate,
              endDate: restored,
              actualEndDate: restored,
            })
            .catch((err: unknown) => {
              const body = err instanceof BadRequestException ? (err.getResponse() as { problems?: unknown[] }) : null;
              if (!body?.problems) throw err;
              throw new ConflictException({
                error: 'EXTENSION_UNDO_OVERLAPS_CONTRACT',
                message: 'Without the extension the contract would overlap a later rental of the property: it cannot be undone',
                problems: body.problems,
              });
            });
        }
      }
      await tx.contractAgreement.delete({ where: { id: agreement.id } });
      const newEnd = getEffectiveEndDate({ endDate: contract.endDate, actualEndDate: restored });
      let reopened = 0;
      if (reactivated) {
        // Vuelve a Vencido, con su fecha de cierre, sin ocupar la propiedad y con el seguimiento abierto otra vez.
        // Vuelve exactamente a como estaba: un vencido cerrado (por una entrega) con su fecha de cierre, y uno «sin
        // decisión» (activo y sin fecha de cierre) otra vez a la vista en Vencimientos.
        const previous = extension?.changes?.previous ?? {};
        await tx.contract.update({
          where: { id: contractId },
          data: {
            actualEndDate: restored,
            status: ContractStatus.Vencido,
            isActive: previous.isActive ?? false,
            closedAt: previous.closedAt ? new Date(previous.closedAt) : previous.isActive ? null : new Date(),
          },
        });
        await tx.adjustmentSchedule.updateMany({
          where: { contractId, status: ScheduleStatus.Pending },
          data: { status: ScheduleStatus.Skipped },
        });
        await this.contracts.dropAdjustmentsBeyond(tx, contractId, newEnd);
        await this.contracts.releaseProperty(tx, contract);
        reopened = await this.followUps.reopen(tx, extension?.changes?.followUpIds ?? []);
      } else if (expired) {
        // Sigue Vencido, con el fin anterior: lo posterior a ese fin ya no se ajusta.
        await tx.contract.update({ where: { id: contractId }, data: { actualEndDate: restored } });
        await this.contracts.dropAdjustmentsBeyond(tx, contractId, newEnd);
        await tx.adjustmentSchedule.updateMany({
          where: { contractId, status: ScheduleStatus.Pending, nextAdjustmentDate: { gt: newEnd } },
          data: { status: ScheduleStatus.Skipped },
        });
      } else {
        await tx.contract.update({ where: { id: contractId }, data: { actualEndDate: restored } });
        await this.contracts.dropAdjustmentsBeyond(tx, contractId, newEnd);
        await this.contracts.rebuildPendingSchedule(contractId, tx);
        await this.contracts.moveOpenFollowUps(tx, contractId, newEnd);
      }
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Contract',
        entityId: contractId,
        before: auditJson({ status: contract.status, actualEndDate: contract.actualEndDate, agreement }),
        after: auditJson({ status: reactivated ? ContractStatus.Vencido : contract.status, actualEndDate: restored }),
        metadata: { operation: 'oral-extension-undo', agreementId: agreement.id, reactivated, followUpsReopened: reopened },
      });
    });

    this.logger.log('Oral extension undone', { contractId, tenantId });
    return this.contracts.findOne(contractId);
  }

  /**
   * Deshacer la entrega de las llaves de un rescindido: la entrega se borra y la propiedad vuelve a quedar ocupada por
   * el contrato (pendiente de entrega). Si mientras tanto se activó otro alquiler sobre la propiedad, 409. No toca
   * liquidaciones: la entrega de un rescindido no las cambió. Orden: contrato (ya tomado) → propiedad.
   */
  private async undoHandoverAfterTermination(tx: any, tenantId: string, contract: any): Promise<void> {
    // El cargo por la ocupación posterior se calculó con esta entrega: mientras siga vivo, deshacerla lo dejaría
    // cobrándose con días que ya no valen (y otro cargo chocaría con él). Se anula primero.
    const charge = await tx.pendingCharge.findFirst({
      where: { contractId: contract.id, sourceType: POST_TERMINATION_SOURCE, sourceId: contract.id, status: { not: 'Anulado' } },
      select: { id: true, amount: true, status: true },
    });
    if (charge) {
      throw new ConflictException({
        error: 'POST_TERMINATION_CHARGE_PENDING',
        message: 'The occupancy charge after the termination was computed with this handover: void the charge first, then undo the handover',
        charge: { id: charge.id, amount: String(charge.amount), status: charge.status },
      });
    }
    if (occupiesRentalOperation(contract.contractType)) {
      await this.contracts.lockRentalProperty(tx, contract.propertyId, contract.contractType);
      // Ocupa desde su inicio hasta que vuelva a registrarse la entrega: cualquier otro alquiler posterior lo pisa.
      await this.contracts
        .assertNoOverlap(tx, {
          id: contract.id,
          propertyId: contract.propertyId,
          contractType: contract.contractType,
          startDate: contract.startDate,
          endDate: OPEN_END,
        })
        .catch((err: unknown) => {
          const body = err instanceof BadRequestException ? (err.getResponse() as { problems?: unknown[] }) : null;
          if (!body?.problems) throw err;
          throw new ConflictException({
            error: 'PROPERTY_TAKEN',
            message: 'Another rental occupies the property since the handover: the handover cannot be undone',
            problems: body.problems,
          });
        });
      const occupied = await occupyRentalOperation(tx, tenantId, contract.propertyId, contract.contractType);
      if (occupied.outcome === 'unreachable') {
        throw conflict('RENTAL_OPERATION_ARCHIVED', 'The rental operation of the property cannot be occupied again');
      }
    }
    await tx.contract.update({ where: { id: contract.id }, data: { deliveredAt: null } });
    await this.audit.record(tx, {
      action: 'UPDATE',
      entity: 'Contract',
      entityId: contract.id,
      before: auditJson({ deliveredAt: contract.deliveredAt }),
      after: auditJson({ deliveredAt: null }),
      metadata: { operation: 'handover-undo', afterTermination: true, recalculatedPeriods: [] },
    });
  }

  /** El último hecho auditado que movió el fin real del contrato (entrega, prórroga o su deshacer). */
  private async lastEndEvent(tx: any, contractId: string) {
    return tx.auditLog.findFirst({
      where: {
        entity: 'Contract',
        entityId: contractId,
        OR: END_OPERATIONS.map((operation) => ({ changes: { path: ['operation'], equals: operation } })),
      },
      orderBy: { createdAt: 'desc' },
    });
  }
}

/** El depósito sin devolver del contrato: el egreso es donde se liquida. */
export async function pendingDeposit(tx: any, contractId: string): Promise<HandoverReport['deposit']> {
  const deposit = await tx.contractDeposit.findFirst({
    where: { contractId, status: { not: DepositStatus.Devuelto } },
    select: { id: true, amount: true, currency: true, status: true },
  });
  return deposit ? { id: deposit.id, amount: deposit.amount.toString(), currency: deposit.currency, status: deposit.status } : null;
}

/** Origen del cargo por ocupación posterior a la rescisión: uno por contrato (lo crea `ContractTerminationService`). */
export const POST_TERMINATION_SOURCE = 'PostTerminationOccupancy';

/** Fin abierto: un rescindido pendiente de entrega ocupa la propiedad sin fecha de fin. */

/** La ocupación posterior al fin que se factura, con la moneda del contrato. */
export interface PostTermination {
  from: string;
  to: string;
  days: number;
  suggestedAmount: string;
  currency: string;
}

export function postTerminationOf(contract: { rentAmount: unknown; rentCurrency: string }, end: Date, deliveredAt: Date): PostTermination | null {
  const occupancy = occupancyAfterEnd(end, deliveredAt, contract.rentAmount);
  return occupancy ? { ...occupancy, currency: contract.rentCurrency } : null;
}
