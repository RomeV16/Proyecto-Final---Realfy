import { Injectable, Logger } from '@nestjs/common';
import { ContractStatus, FollowUpOutcome, ScheduleStatus, TerminateContractSchema, todayInAR } from '@realfy/shared';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { parseOrThrow } from '../../common/validation/zod';
import { auditJson, badRequest, conflict, dayStart, notFound } from '../cash/cash.errors';
import { lockContract, runLocked } from '../contracts/contract-editable-fields';
import { assertEndAllowed, assessContractEnd, dayIso, endProblem, type EndAssessment } from '../contracts/contract-end';
import { ContractsService } from '../contracts/contracts.service';
import { LiquidacionesService } from '../liquidaciones/liquidaciones.service';
import { FollowUpsService } from './follow-ups.service';
import { pendingDeposit, type HandoverReport } from './contract-handover.service';

/** Lo que la rescisión informa además del contrato: lo mismo que la entrega. */
export type TerminationReport = HandoverReport;

/** Un contrato se rescinde estando Activo o Vencido sin decisión (sigue activo y sin fecha de cierre). */
function terminable(contract: { status: string; isActive: boolean; closedAt: Date | null }): boolean {
  if (contract.status === ContractStatus.Activo) return true;
  return contract.status === ContractStatus.Vencido && contract.isActive && !contract.closedAt;
}

/**
 * Rescindir un contrato: terminarlo antes de plazo por decisión de las partes, con fecha efectiva y motivo.
 *
 * La fecha queda como fin real con las mismas reglas que la entrega (`contract-end.ts`): no anterior al inicio ni al
 * comienzo del último período emitido, sin borradores de meses posteriores, el borrador del mes prorrateado y el mes
 * ya emitido sin tocar. El contrato pasa a Rescindido, inactivo y con fecha de cierre; el cronograma pendiente se
 * saltea, los seguimientos abiertos se cierran y la propiedad queda libre. Las llaves se registran después con la
 * entrega, que no deja de ser una rescisión (ADR-0023).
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

    // Orden de bloqueos: contrato → propiedad (al liberarla) → liquidación del mes (al recalcularla).
    const report = await runLocked(this.prisma, async (tx: any): Promise<TerminationReport> => {
      const contract = await lockContract(tx, tenantId, contractId);
      if (!contract) throw notFound('CONTRACT_NOT_FOUND', 'Contract not found');
      this.assertTerminable(contract, date);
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
        },
      });
      await tx.adjustmentSchedule.updateMany({
        where: { contractId, status: ScheduleStatus.Pending },
        data: { status: ScheduleStatus.Skipped },
      });
      // Un seguimiento de vencimiento abierto de un contrato rescindido ya no tiene objeto.
      const closedFollowUps = await this.followUps.closeOpenIds(tx, contractId, FollowUpOutcome.Pendiente);
      await this.contracts.releaseProperty(tx, contract);
      // El borrador del mes de la rescisión pasa al alquiler prorrateado hasta la fecha, en la misma transacción.
      const drafts = await this.liquidaciones.recalculateDraftRent(tx, tenantId, contractId, end.month, 'termination-prorate');

      const report: TerminationReport = {
        recalculatedPeriods: drafts.recalculated,
        keptPeriods: drafts.kept,
        settledMonth: end.issuedThatMonth
          ? { liquidacionId: end.issuedThatMonth.id, period: dayIso(new Date(end.issuedThatMonth.period)), status: end.issuedThatMonth.status }
          : null,
        deposit: await pendingDeposit(tx, contractId),
      };
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Contract',
        entityId: contractId,
        before: auditJson({ status: contract.status, isActive: contract.isActive, actualEndDate: contract.actualEndDate, closedAt: contract.closedAt }),
        after: auditJson({ status: ContractStatus.Rescindido, isActive: false, actualEndDate: date, closedAt }),
        metadata: {
          operation: 'termination',
          terminationDate: dayIso(date),
          reason: input.reason,
          followUpIds: closedFollowUps,
          skippedScheduleIds: skippedSchedule.map((s) => s.id),
          recalculatedPeriods: report.recalculatedPeriods,
          keptPeriods: report.keptPeriods,
          // La liquidación del mes de la rescisión ya emitida por el mes completo queda como estaba: constancia.
          fullMonthSettlement: report.settledMonth,
          depositPending: report.deposit,
        },
      });
      return report;
    });

    this.contracts.summarizeClosure(tenantId, contractId);
    this.logger.log('Contract terminated', { contractId, tenantId, terminationDate: dayIso(date) });
    return { ...(await this.contracts.findOne(contractId)), termination: report };
  }
}

