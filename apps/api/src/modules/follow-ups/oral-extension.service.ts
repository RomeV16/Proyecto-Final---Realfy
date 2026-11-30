import { Injectable, Logger } from '@nestjs/common';
import {
  ContractAgreementKind,
  ContractStatus,
  FollowUpOutcome,
  OralExtensionSchema,
} from '@realfy/shared';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { parseOrThrow } from '../../common/validation/zod';
import { auditJson, badRequest, conflict, dayStart, notFound } from '../cash/cash.errors';
import { ContractsService } from '../contracts/contracts.service';
import { lockContract, runLocked } from '../contracts/contract-editable-fields';
import { getEffectiveEndDate } from '../contracts/contract-terms';
import { activeOccupancyEnd, nextDay } from '../contracts/contract-end';
import { FollowUpsService } from './follow-ups.service';

/**
 * Prórroga de palabra: el inquilino sigue más allá del fin firmado sin papeles.
 * Se registra como convenio, mueve el fin efectivo (`actualEndDate`) y deja
 * intacto el fin pactado (`endDate`). Los seguimientos abiertos se cierran como
 * prorrogados; el proceso diario abre otro cuando el nuevo fin se acerque.
 */
@Injectable()
export class OralExtensionService {
  private readonly logger = new Logger(OralExtensionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
    private readonly contracts: ContractsService,
    private readonly followUps: FollowUpsService,
  ) {}

  async extend(contractId: string, data: unknown) {
    const input = parseOrThrow(OralExtensionSchema, data, 'Invalid extension data');
    const tenantId = this.tenantContext.getTenantId()!;
    const until = dayStart(input.until);

    // El contrato se bloquea primero y el estado se revalida sobre esa lectura: una rescisión a la vez no se pisa.
    const agreement = await runLocked(this.prisma, async (tx: any) => {
      const contract = await lockContract(tx, tenantId, contractId);
      if (!contract) throw notFound('CONTRACT_NOT_FOUND', 'Contract not found');
      const wasExpired = contract.status === ContractStatus.Vencido;
      if (contract.status !== ContractStatus.Activo && !wasExpired) {
        throw conflict('CONTRACT_NOT_ACTIVE', 'Only an active or expired contract can be extended');
      }
      const currentEnd = getEffectiveEndDate(contract);
      if (until.getTime() <= currentEnd.getTime()) {
        throw badRequest('EXTENSION_NOT_AFTER_END', 'The extension must end after the current effective end');
      }
      // Orden de bloqueos: contrato (ya tomado) → propiedad → control de superposición.
      await this.contracts.lockRentalProperty(tx, contract.propertyId, contract.contractType);
      // Otro alquiler de la propiedad no se pisa, tampoco el de un contrato vencido que vuelve a correr.
      if (!wasExpired) {
        // Solo los días que agrega: un par de antes que comparte un día no se bloquea al prorrogar el segundo.
        await this.contracts.assertNoOverlap(tx, {
          id: contractId,
          propertyId: contract.propertyId,
          contractType: contract.contractType,
          startDate: nextDay(activeOccupancyEnd(contract.endDate, contract.actualEndDate)),
          endDate: until,
          actualEndDate: until,
        });
      }

      const created = await tx.contractAgreement.create({
        data: {
          tenantId,
          contractId,
          kind: ContractAgreementKind.Prorroga,
          effectiveFrom: currentEnd,
          effectiveTo: until,
          notes: input.note,
          createdById: this.tenantContext.getUserId() ?? null,
        },
      });
      if (wasExpired) await this.contracts.reactivateExpired(tx, contract, until);
      await tx.contract.update({ where: { id: contractId }, data: { actualEndDate: until } });
      const closedIds = await this.followUps.closeOpenIds(tx, contractId, FollowUpOutcome.Prorrogado);
      // El cronograma de ajustes llega hasta el fin efectivo.
      await this.contracts.rebuildPendingSchedule(contractId, tx);
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Contract',
        entityId: contractId,
        before: auditJson({ status: contract.status, actualEndDate: contract.actualEndDate, endDate: contract.endDate }),
        after: auditJson({
          status: wasExpired ? ContractStatus.Activo : contract.status,
          actualEndDate: until,
          endDate: contract.endDate,
        }),
        metadata: {
          operation: 'oral-extension',
          agreementId: created.id,
          note: input.note,
          followUpsClosed: closedIds.length,
          // Para deshacer la prórroga: los seguimientos que cerró y, si reactivó un vencido, cómo estaba.
          followUpIds: closedIds,
          reactivated: wasExpired,
          previous: auditJson({ status: contract.status, isActive: contract.isActive, closedAt: contract.closedAt }),
        },
      });
      return created;
    });

    this.logger.log('Oral extension recorded', { contractId, tenantId, until: input.until });
    return { agreement, contract: await this.contracts.findOne(contractId) };
  }
}
