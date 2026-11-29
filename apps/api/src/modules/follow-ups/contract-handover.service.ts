import { ConflictException, Injectable, Logger } from '@nestjs/common';
import {
  ContractAgreementKind,
  ContractStatus,
  FollowUpOutcome,
  HandoverSchema,
  ScheduleStatus,
  todayInAR,
} from '@realfy/shared';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { parseOrThrow } from '../../common/validation/zod';
import { auditJson, badRequest, conflict, dayStart, notFound } from '../cash/cash.errors';
import { lockContract, runLocked } from '../contracts/contract-editable-fields';
import { getEffectiveEndDate } from '../contracts/contract-terms';
import { ContractsService } from '../contracts/contracts.service';
import { FollowUpsService } from './follow-ups.service';

/** Fin del mes de un período (los períodos se guardan al primer día del mes). */
const endOfMonth = (period: Date) =>
  new Date(Date.UTC(period.getUTCFullYear(), period.getUTCMonth() + 1, 0));

/**
 * Entrega de la propiedad y deshacer una prórroga de palabra.
 *
 * Registrar la entrega es el cierre normal de un contrato cuyo inquilino se fue: la fecha queda como fin
 * real (el último mes se prorratea hasta ella), el contrato pasa a Vencido, inactivo y con fecha de cierre,
 * y deja de ocupar la propiedad. Rescindir, en cambio, es terminar antes de plazo con su motivo.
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
  ) {}

  async register(contractId: string, data: unknown) {
    const input = parseOrThrow(HandoverSchema, data, 'Invalid handover data');
    const tenantId = this.tenantContext.getTenantId()!;
    const deliveredAt = dayStart(input.deliveredAt);
    if (deliveredAt.getTime() > todayInAR().getTime()) {
      throw badRequest('HANDOVER_IN_FUTURE', 'The handover date cannot be in the future');
    }

    // Primero el contrato (bloqueado) y el estado releído; después liquidaciones, seguimientos y propiedad.
    await runLocked(this.prisma, async (tx: any) => {
      const contract = await lockContract(tx, tenantId, contractId);
      if (!contract) throw notFound('CONTRACT_NOT_FOUND', 'Contract not found');
      if (contract.status !== ContractStatus.Activo) {
        throw conflict('CONTRACT_NOT_ACTIVE', 'Only an active contract can be handed over');
      }
      if (deliveredAt.getTime() < contract.startDate.getTime()) {
        throw badRequest('HANDOVER_BEFORE_START', 'The handover cannot be before the contract starts');
      }

      const lastBilled = await tx.liquidacion.findFirst({
        where: { contractId, status: { notIn: ['Borrador', 'Anulada'] } },
        orderBy: { period: 'desc' },
        select: { period: true },
      });
      if (lastBilled && deliveredAt.getTime() < endOfMonth(new Date(lastBilled.period)).getTime()) {
        const minimum = endOfMonth(new Date(lastBilled.period)).toISOString().slice(0, 10);
        throw new ConflictException({
          error: 'HANDOVER_TOO_EARLY',
          message: `The handover cannot be before ${minimum}, the end of the last settled period`,
          minimum,
        });
      }
      const drafts = await tx.liquidacion.findMany({
        where: { contractId, status: 'Borrador', period: { gt: deliveredAt } },
        select: { id: true, period: true },
        orderBy: { period: 'asc' },
      });
      if (drafts.length > 0) {
        throw new ConflictException({
          error: 'CONTRACT_HAS_DRAFT_SETTLEMENTS',
          message: 'There are draft settlements after the handover date: delete them first',
          settlements: drafts.map((l: { id: string; period: Date }) => ({ id: l.id, period: l.period })),
        });
      }

      const oldEnd = getEffectiveEndDate(contract);
      await tx.contract.update({
        where: { id: contractId },
        data: { actualEndDate: deliveredAt, status: ContractStatus.Vencido, isActive: false, closedAt: new Date() },
      });
      await tx.adjustmentSchedule.updateMany({
        where: { contractId, status: ScheduleStatus.Pending },
        data: { status: ScheduleStatus.Skipped },
      });
      const closed = await this.followUps.closeOpenForContract(tx, contractId, FollowUpOutcome.Devuelto);
      await this.contracts.releaseProperty(tx, contract);
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Contract',
        entityId: contractId,
        before: auditJson({ status: contract.status, isActive: contract.isActive, actualEndDate: contract.actualEndDate, endDate: contract.endDate }),
        after: auditJson({ status: ContractStatus.Vencido, isActive: false, actualEndDate: deliveredAt, endDate: contract.endDate }),
        metadata: { operation: 'handover', previousEffectiveEnd: oldEnd, note: input.note ?? null, followUpsClosed: closed },
      });
    });

    this.contracts.summarizeClosure(tenantId, contractId);
    this.logger.log('Handover recorded', { contractId, tenantId, deliveredAt: input.deliveredAt });
    return this.contracts.findOne(contractId);
  }

  /**
   * Deshace la última prórroga de palabra: el fin real vuelve al anterior y el convenio se anula. Solo si no hay
   * liquidaciones (emitidas ni en borrador) más allá del fin anterior.
   */
  async undoExtension(contractId: string) {
    const tenantId = this.tenantContext.getTenantId()!;

    await runLocked(this.prisma, async (tx: any) => {
      const contract = await lockContract(tx, tenantId, contractId);
      if (!contract) throw notFound('CONTRACT_NOT_FOUND', 'Contract not found');
      if (contract.status !== ContractStatus.Activo) {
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

      const restored = previousEnd.getTime() === contract.endDate.getTime() ? null : previousEnd;
      await tx.contractAgreement.delete({ where: { id: agreement.id } });
      await tx.contract.update({ where: { id: contractId }, data: { actualEndDate: restored } });
      const newEnd = getEffectiveEndDate({ endDate: contract.endDate, actualEndDate: restored });
      await this.contracts.dropAdjustmentsBeyond(tx, contractId, newEnd);
      await this.contracts.rebuildPendingSchedule(contractId, tx);
      await this.contracts.moveOpenFollowUps(tx, contractId, newEnd);
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Contract',
        entityId: contractId,
        before: auditJson({ actualEndDate: contract.actualEndDate, agreement }),
        after: auditJson({ actualEndDate: restored }),
        metadata: { operation: 'oral-extension-undo', agreementId: agreement.id },
      });
    });

    this.logger.log('Oral extension undone', { contractId, tenantId });
    return this.contracts.findOne(contractId);
  }
}
