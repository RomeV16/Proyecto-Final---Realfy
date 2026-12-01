import { ConflictException, Injectable, Logger } from '@nestjs/common';
import {
  ChargeTarget,
  ContractStatus,
  FollowUpOutcome,
  PendingChargeKind,
  PostTerminationChargeSchema,
  ScheduleStatus,
  TerminateContractSchema,
  todayInAR,
} from '@realfy/shared';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { parseOrThrow } from '../../common/validation/zod';
import { auditJson, badRequest, conflict, dayStart, notFound } from '../cash/cash.errors';
import { lockContract, runLocked } from '../contracts/contract-editable-fields';
import {
  EDITABLE_SETTLEMENT,
  assertEndAllowed,
  assessContractEnd,
  billingEndDate,
  dayIso,
  endProblem,
  OPEN_END,
  occupiedUntil,
  rentalOccupyingBetween,
  type EndAssessment,
} from '../contracts/contract-end';
import { occupiesRentalOperation } from '../contracts/property-occupancy';
import { ContractsService } from '../contracts/contracts.service';
import { LiquidacionesService } from '../liquidaciones/liquidaciones.service';
import { FollowUpsService } from './follow-ups.service';
import { POST_TERMINATION_SOURCE, pendingDeposit, postTerminationOf, type HandoverReport } from './contract-handover.service';

/** Lo que la rescisión informa además del contrato: lo mismo que la entrega, más si las llaves quedan pendientes. */
export type TerminationReport = HandoverReport & { pendingHandover: boolean };


/** Un contrato se rescinde estando Activo o Vencido sin decisión (sigue activo y sin fecha de cierre). */
function terminable(contract: { status: string; isActive: boolean; closedAt: Date | null }): boolean {
  if (contract.status === ContractStatus.Activo) return true;
  return contract.status === ContractStatus.Vencido && contract.isActive && !contract.closedAt;
}

/**
 * Rescindir un contrato: terminarlo antes de plazo por decisión de las partes, con fecha efectiva y motivo (ADR-0023).
 *
 * La fecha es el fin de la facturación y queda como fin real con las mismas reglas que la entrega (`contract-end.ts`):
 * no anterior al inicio ni al comienzo del último período emitido, sin borradores de meses posteriores, el borrador del
 * mes prorrateado y el mes ya emitido sin tocar. El contrato pasa a Rescindido, inactivo y con fecha de cierre; el
 * cronograma pendiente se saltea y los seguimientos abiertos se cierran. Si las llaves ya volvieron se guarda la
 * entrega y la propiedad queda libre; si no, la propiedad sigue ocupada por el contrato («pendiente de entrega») hasta
 * «Registrar entrega», que no mueve el fin.
 */
@Injectable()
export class ContractTerminationService {
  private readonly logger = new Logger(ContractTerminationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
    private readonly contracts: ContractsService,
    private readonly followUps: FollowUpsService,
    private readonly liquidaciones: LiquidacionesService,
  ) {}

  /** La fecha efectiva pedida (hoy si no viene), validada contra hoy. */
  private effectiveDate(raw: string | undefined): Date {
    const date = raw ? dayStart(raw) : todayInAR();
    if (date.getTime() > todayInAR().getTime()) {
      throw badRequest('TERMINATION_IN_FUTURE', 'The termination date cannot be in the future');
    }
    return date;
  }

  private assertTerminable(contract: any, date: Date): void {
    if (!terminable(contract)) {
      throw conflict(
        'CONTRACT_NOT_ACTIVE',
        'Only an active contract (or an expired one without a decision) can be terminated; a draft is discarded',
      );
    }
    if (date.getTime() < contract.startDate.getTime()) {
      throw badRequest('TERMINATION_BEFORE_START', 'The termination cannot be before the contract starts');
    }
  }

  /** La fecha de entrega de las llaves, si ya volvieron: no futura ni anterior al inicio. */
  private deliveredAtOf(raw: string | undefined, contract: { startDate: Date }): Date | null {
    if (!raw) return null;
    const deliveredAt = dayStart(raw);
    if (deliveredAt.getTime() > todayInAR().getTime()) {
      throw badRequest('HANDOVER_IN_FUTURE', 'The handover date cannot be in the future');
    }
    if (deliveredAt.getTime() < contract.startDate.getTime()) {
      throw badRequest('HANDOVER_BEFORE_START', 'The handover cannot be before the contract starts');
    }
    return deliveredAt;
  }

  /**
   * Vista previa: qué pasaría con cada liquidación si se rescinde en esa fecha, con el mismo criterio que la
   * rescisión. Solo lee; la rescisión vuelve a decidir con el contrato bloqueado.
   */
  async preview(contractId: string, terminationDate: string | undefined) {
    if (terminationDate !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(terminationDate)) {
      throw badRequest('VALIDATION_ERROR', 'terminationDate must be YYYY-MM-DD');
    }
    const date = this.effectiveDate(terminationDate);
    const contract = await this.prisma.client.contract.findFirst({ where: { id: contractId } });
    if (!contract) throw notFound('CONTRACT_NOT_FOUND', 'Contract not found');
    this.assertTerminable(contract, date);
    const end = await assessContractEnd(this.prisma.client, contractId, date);
    const problem = endProblem(end, 'TERMINATION_TOO_EARLY', 'termination');
    return {
      terminationDate: dayIso(date),
      canTerminate: problem === null,
      problem,
      settlements: end.settlements,
      deposit: await pendingDeposit(this.prisma.client, contractId),
    };
  }

  async terminate(contractId: string, data: unknown) {
    const input = parseOrThrow(TerminateContractSchema, data ?? {}, 'Invalid termination data');
    const tenantId = this.tenantContext.getTenantId()!;
    const date = this.effectiveDate(input.terminationDate);

    // Orden de bloqueos: contrato → propiedad (al liberarla, si las llaves volvieron) → liquidación del mes (al
    // recalcularla).
    const report = await runLocked(this.prisma, async (tx: any): Promise<TerminationReport> => {
      const contract = await lockContract(tx, tenantId, contractId);
      if (!contract) throw notFound('CONTRACT_NOT_FOUND', 'Contract not found');
      this.assertTerminable(contract, date);
      const deliveredAt = this.deliveredAtOf(input.deliveredAt, contract);
      // La rescisión no puede agrandar la ocupación encima de otro alquiler: el mismo control que «Registrar entrega».
      await this.assertTerminationFree(tx, contract, date, deliveredAt);
      // Con el contrato bloqueado: lo que se decide es lo que queda (una generación o una entrega a la vez esperan).
      const end: EndAssessment = await assessContractEnd(tx, contractId, date);
      assertEndAllowed(end, 'TERMINATION_TOO_EARLY', 'termination');

      const skippedSchedule: { id: string }[] = await tx.adjustmentSchedule.findMany({
        where: { contractId, status: ScheduleStatus.Pending },
        select: { id: true },
      });
      const closedAt = new Date();
      await tx.contract.update({
        where: { id: contractId },
        data: {
          status: ContractStatus.Rescindido,
          isActive: false,
          closedAt,
          actualEndDate: date,
          terminationDate: date,
          terminationReason: input.reason,
          deliveredAt,
        },
      });
      await tx.adjustmentSchedule.updateMany({
        where: { contractId, status: ScheduleStatus.Pending },
        data: { status: ScheduleStatus.Skipped },
      });
      // Un seguimiento de vencimiento abierto de un contrato rescindido ya no tiene objeto.
      const closedFollowUps = await this.followUps.closeOpenIds(tx, contractId, FollowUpOutcome.Pendiente);
      // Sin las llaves la propiedad sigue ocupada por este contrato: se libera con «Registrar entrega».
      if (deliveredAt) await this.contracts.releaseProperty(tx, contract);
      // El borrador del mes de la rescisión pasa al alquiler prorrateado hasta la fecha, en la misma transacción.
      const drafts = await this.liquidaciones.recalculateDraftRent(tx, tenantId, contractId, end.month, 'termination-prorate');
      await this.assertMonthStillEditable(tx, end, drafts.recalculated);

      const report: TerminationReport = {
        recalculatedPeriods: drafts.recalculated,
        keptPeriods: drafts.kept,
        settledMonth: end.issuedThatMonth
          ? { liquidacionId: end.issuedThatMonth.id, period: dayIso(new Date(end.issuedThatMonth.period)), status: end.issuedThatMonth.status }
          : null,
        deposit: await pendingDeposit(tx, contractId),
        postTermination: deliveredAt ? postTerminationOf(contract, date, deliveredAt) : null,
        pendingHandover: !deliveredAt,
      };
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Contract',
        entityId: contractId,
        before: auditJson({ status: contract.status, isActive: contract.isActive, actualEndDate: contract.actualEndDate, closedAt: contract.closedAt }),
        after: auditJson({ status: ContractStatus.Rescindido, isActive: false, actualEndDate: date, closedAt, deliveredAt }),
        metadata: {
          operation: 'termination',
          terminationDate: dayIso(date),
          reason: input.reason,
          deliveredAt: deliveredAt ? dayIso(deliveredAt) : null,
          followUpIds: closedFollowUps,
          skippedScheduleIds: skippedSchedule.map((s) => s.id),
          recalculatedPeriods: report.recalculatedPeriods,
          keptPeriods: report.keptPeriods,
          // La liquidación del mes de la rescisión ya emitida por el mes completo queda como estaba: constancia.
          fullMonthSettlement: report.settledMonth,
          depositPending: report.deposit,
          postTermination: report.postTermination,
        },
      });
      return report;
    });

    this.contracts.summarizeClosure(tenantId, contractId);
    this.logger.log('Contract terminated', { contractId, tenantId, terminationDate: dayIso(date) });
    return { ...(await this.contracts.findOne(contractId)), termination: report };
  }

  /**
   * El borrador del mes que la vista previa daba por prorrateado tiene que haberse prorrateado. Si dejó de ser editable
   * entre la evaluación y el recálculo (una aprobación que ganó el bloqueo de la liquidación), la rescisión se deshace
   * con 409 y la liquidación, para mirar otra vez la vista previa: ese mes quedó por el mes entero. Uno con el alquiler
   * cargado a mano, o que el armado ya no prorratea, sigue y se informa en `keptPeriods`.
   */
  private async assertMonthStillEditable(tx: any, end: EndAssessment, recalculated: string[]): Promise<void> {
    for (const s of end.settlements) {
      if (s.outcome !== 'prorated' || recalculated.includes(s.period.slice(0, 7))) continue;
      const now = await tx.liquidacion.findFirst({ where: { id: s.id }, select: { id: true, period: true, status: true } });
      if (now && !EDITABLE_SETTLEMENT.includes(now.status)) {
        throw new ConflictException({
          error: 'TERMINATION_SETTLEMENT_CHANGED', params: { period: s.period.slice(0, 7), status: now.status },
          message: `The settlement of ${s.period.slice(0, 7)} stopped being editable while terminating (${now.status}): review the preview again`,
          settlement: { id: now.id, period: now.period, status: now.status },
        });
      }
    }
  }

  /**
   * Cargo al inquilino por los días que ocupó la propiedad después del fin que se factura (las llaves volvieron después
   * de la fecha de la rescisión). Lo pide Admin o Gerente con el importe (el sugerido es editable) y el motivo; nunca
   * se cobra solo. Es un cargo del sistema que toma el egreso del depósito, igual que cualquier cargo pendiente al
   * inquilino de un contrato cerrado. Con el egreso ya confirmado no hay dónde cobrarlo y se rechaza con lo que hay
   * que hacer. Uno por contrato.
   */
  /**
   * Una rescisión puede agrandar lo que el contrato ocupa: sin las llaves queda pendiente de entrega (sin fin), y con
   * ellas ocupa hasta la posterior entre la fecha y la entrega. Si eso pasa del día que ya ocupaba (su fin real, por
   * ejemplo el que se fijó al cargar el contrato siguiente) y pisa a otro alquiler de la propiedad, 409
   * `TERMINATION_OVERLAPS_CONTRACT` con ese contrato y la última fecha posible (el día anterior a su inicio), como la
   * entrega. Un contrato que ya ocupaba sin fin no agranda nada. Orden de bloqueos: contrato (ya tomado) → propiedad.
   */
  private async assertTerminationFree(tx: any, contract: any, date: Date, deliveredAt: Date | null): Promise<void> {
    if (!occupiesRentalOperation(contract.contractType)) return;
    const prior = occupiedUntil(contract);
    if (!prior) return;
    const newEnd = deliveredAt ? (deliveredAt.getTime() > date.getTime() ? deliveredAt : date) : OPEN_END;
    await this.contracts.lockRentalProperty(tx, contract.propertyId, contract.contractType);
    const other = await rentalOccupyingBetween(tx, contract, prior, newEnd);
    if (!other) return;
    const start = new Date(other.startDate);
    const dayBefore = new Date(start.getTime() - 86_400_000);
    const latest = dayBefore.getTime() > prior.getTime() ? dayBefore : prior;
    throw new ConflictException({
      error: 'TERMINATION_OVERLAPS_CONTRACT',
      message: `Another rental occupies the property since ${dayIso(start)}: terminate on ${dayIso(latest)} at the latest, with the keys returned by then`,
      contract: { id: other.id, startDate: dayIso(start) },
      latestDate: dayIso(latest),
      needsDelivery: !deliveredAt,
    });
  }

  async createPostTerminationCharge(contractId: string, data: unknown) {
    const input = parseOrThrow(PostTerminationChargeSchema, data ?? {}, 'Invalid charge data');
    const tenantId = this.tenantContext.getTenantId()!;
    const userId = this.tenantContext.getUserId() ?? null;

    const charge = await runLocked(this.prisma, async (tx: any) => {
      const contract = await lockContract(tx, tenantId, contractId);
      if (!contract) throw notFound('CONTRACT_NOT_FOUND', 'Contract not found');
      const end = billingEndDate(contract);
      const occupancy =
        contract.status === ContractStatus.Rescindido && contract.deliveredAt && end ? postTerminationOf(contract, end, contract.deliveredAt) : null;
      if (!occupancy || !end) {
        throw conflict('NO_POST_TERMINATION_OCCUPANCY', 'The keys were not returned after the termination date: there is nothing to charge');
      }
      // Los días del cargo no pueden ser días de otro alquiler (un dato anterior a la regla de ocupación hasta la entrega).
      // Se leen con la propiedad bloqueada (orden: contrato → propiedad), como los caminos que la ocupan.
      await this.contracts.lockRentalProperty(tx, contract.propertyId, contract.contractType);
      const other = await rentalOccupyingBetween(tx, contract, end, new Date(contract.deliveredAt));
      if (other) {
        throw new ConflictException({
          error: 'POST_TERMINATION_OVERLAPS_CONTRACT', params: { startDate: dayIso(new Date(other.startDate)) },
          message: `Another rental occupies the property since ${dayIso(new Date(other.startDate))}: those days cannot be charged to the previous tenant`,
          contract: { id: other.id, startDate: dayIso(new Date(other.startDate)) },
        });
      }
      const existing = await tx.pendingCharge.findFirst({
        where: { contractId, sourceType: POST_TERMINATION_SOURCE, sourceId: contractId, status: { not: 'Anulado' } },
        select: { id: true },
      });
      if (existing) {
        throw new ConflictException({
          error: 'POST_TERMINATION_CHARGE_EXISTS',
          message: 'The charge for the occupancy after the termination already exists',
          chargeId: existing.id,
        });
      }
      const moveOut = await tx.moveOutSettlement.findFirst({ where: { contractId }, select: { id: true, status: true } });
      if (moveOut?.status === 'Confirmada') {
        throw new ConflictException({
          error: 'POST_TERMINATION_MOVE_OUT_CONFIRMED',
          message:
            'The move-out is already confirmed and the contract has no next settlement: collect it outside the system and record the payment, it is not left as a charge nobody would collect',
          moveOutId: moveOut.id,
        });
      }
      const row = await tx.pendingCharge.create({
        data: {
          tenantId,
          propertyId: contract.propertyId,
          contractId,
          chargedTo: ChargeTarget.Inquilino,
          kind: PendingChargeKind.Otro,
          description: `Ocupación posterior a la rescisión: ${occupancy.days} días (${occupancy.from} a ${occupancy.to}). ${input.reason}`,
          amount: input.amount,
          currency: contract.rentCurrency,
          incurredAt: contract.deliveredAt,
          sourceType: POST_TERMINATION_SOURCE,
          sourceId: contractId,
          createdById: userId,
        },
      });
      await this.audit.record(tx, {
        action: 'CREATE',
        entity: 'PendingCharge',
        entityId: row.id,
        after: auditJson(row),
        metadata: { operation: 'post-termination-charge', contractId, suggestedAmount: occupancy.suggestedAmount, reason: input.reason, occupancy },
      });
      return row;
    });

    this.logger.log('Post-termination occupancy charge created', { contractId, tenantId, chargeId: charge.id });
    // Lo toma el egreso del depósito (o la liquidación del mes de la rescisión, si todavía no se generó).
    return { charge, collectedBy: 'move-out' as const };
  }
}
