import { Injectable, Logger } from '@nestjs/common';
import {
  ContractAgreementKind,
  ContractPeriodKind,
  ContractStatus,
  FollowUpOutcome,
  PersonRole,
  RenewContractSchema,
  todayInAR,
} from '@realfy/shared';
import type { TermsPatch } from '@realfy/shared';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { parseOrThrow } from '../../common/validation/zod';
import { auditJson, badRequest, conflict, dayStart, notFound } from '../cash/cash.errors';
import { ContractRulesService } from '../contracts/contract-rules.service';
import { ContractsService } from '../contracts/contracts.service';
import { getEffectiveEndDate } from '../contracts/contract-terms';
import { lastAgreedDay, nextDay } from '../contracts/contract-end';
import { FollowUpsService } from './follow-ups.service';
import { FeesService } from '../fees/fees.service';
import { assertPersonsActive } from '../../common/errors/assert-active';
import { withParams } from '../../common/errors/error-params';

/**
 * Renovación como período del mismo contrato (4.3). No se clona el contrato:
 * se agrega un período `Renovacion` con su alquiler inicial, un convenio
 * `Renovacion` con la versión de reglas nueva (alquiler y regla de ajuste) y
 * el fin pactado pasa a ser el del período. Garantes y honorarios quedan
 * anotados en el período, y los honorarios pactados se cargan como honorario
 * de renovación con sus cuotas (D10). Los seguimientos abiertos se cierran como renovados.
 */
@Injectable()
export class ContractRenewalService {
  private readonly logger = new Logger(ContractRenewalService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
    private readonly rules: ContractRulesService,
    private readonly contracts: ContractsService,
    private readonly followUps: FollowUpsService,
    private readonly fees: FeesService,
  ) {}

  async renew(contractId: string, data: unknown) {
    const input = parseOrThrow(RenewContractSchema, data, 'Invalid renewal data');
    const contract = await this.prisma.client.contract.findFirst({ where: { id: contractId } });
    if (!contract) throw notFound('CONTRACT_NOT_FOUND', 'Contract not found');
    const wasExpired = contract.status === ContractStatus.Vencido;
    if (contract.status !== ContractStatus.Activo && !wasExpired) {
      throw conflict('CONTRACT_NOT_ACTIVE', 'Only an active or expired contract can be renewed');
    }

    const start = dayStart(input.start);
    const end = dayStart(input.end);
    const last = await this.prisma.client.contractPeriod.findFirst({
      where: { contractId },
      orderBy: { seq: 'desc' },
    });
    if (last && start.getTime() <= last.startDate.getTime()) {
      throw badRequest('RENEWAL_BEFORE_PERIOD_START', 'The renewal must start after the current period starts');
    }
    const laterTerms = await this.prisma.client.contractTermsVersion.count({
      where: { contractId, validFrom: { gte: start } },
    });
    if (laterTerms > 0) {
      throw conflict('TERMS_VERSION_EXISTS', 'There is already a rules version starting on or after that date');
    }
    await this.assertGuarantors(contractId, input.guarantorPersonIds ?? []);

    const termsPatch: TermsPatch = { rentOverride: input.rent, ...input.adjustment };
    const tenantId = this.tenantContext.getTenantId()!;
    const startsAlready = start.getTime() <= todayInAR().getTime();

    await this.rules.createAgreement(
      contractId,
      {
        kind: ContractAgreementKind.Renovacion,
        effectiveFrom: start,
        effectiveTo: end,
        notes: input.notes ?? null,
        termsPatch,
      },
      async (tx, agreementId, locked) => {
        // Estado revalidado sobre la lectura bloqueada: una rescisión a la vez ya no se pisa.
        if (locked.status !== ContractStatus.Activo && locked.status !== ContractStatus.Vencido) {
          throw conflict('CONTRACT_NOT_ACTIVE', 'Only an active or expired contract can be renewed');
        }
        const wasExpiredNow = locked.status === ContractStatus.Vencido;
        // Orden de bloqueos: contrato (ya tomado) → propiedad → lecturas FOR SHARE de personas.
        await this.contracts.lockRentalProperty(tx, locked.propertyId, locked.contractType);
        // El período y las versiones se releen con el contrato bloqueado.
        const lastNow = await tx.contractPeriod.findFirst({ where: { contractId }, orderBy: { seq: 'desc' } });
        if (lastNow && start.getTime() <= lastNow.startDate.getTime()) {
          throw badRequest('RENEWAL_BEFORE_PERIOD_START', 'The renewal must start after the current period starts');
        }
        const period = await tx.contractPeriod.create({
          data: {
            tenantId,
            contractId,
            seq: (lastNow?.seq ?? 0) + 1,
            kind: ContractPeriodKind.Renovacion,
            startDate: start,
            endDate: end,
            initialRent: input.rent,
            signedAt: input.signedAt ? dayStart(input.signedAt) : null,
            feeAmount: input.fee?.amount ?? null,
            feeCurrency: input.fee?.currency ?? null,
            guarantorPersonIds: input.guarantorPersonIds ?? [],
          },
        });
        // El honorario pactado se cobra como un honorario de renovación (D10).
        const feeIds = input.fee
          ? await this.fees.createRenewalFee(tx, tenantId, {
              contractId,
              contractPeriodId: period.id,
              amount: input.fee.amount,
              currency: input.fee.currency,
              firstDueDate: start,
            })
          : [];
        if (wasExpiredNow) {
          // La renovación deja el fin real en `null`: corre hasta el fin pactado nuevo.
          await this.contracts.reactivateExpired(tx, locked, end, null);
        } else {
          // Un activo que se renueva extiende su ocupación: los días que agrega no pueden pisar a otro alquiler de la
          // propiedad (la misma regla que la prórroga; el vencido la controla al reactivarse).
          await this.contracts.assertNoOverlap(tx, {
            id: contractId,
            propertyId: locked.propertyId,
            contractType: locked.contractType,
            startDate: nextDay(lastAgreedDay(locked.endDate, locked.actualEndDate)),
            endDate: end,
            actualEndDate: null,
          });
        }
        // El fin pactado pasa a ser el del período; la prórroga de palabra queda absorbida.
        await tx.contract.update({
          where: { id: contractId },
          data: { endDate: end, actualEndDate: null, ...(startsAlready && { rentAmount: input.rent }) },
        });
        const closed = await this.followUps.closeOpenForContract(tx, contractId, FollowUpOutcome.Renovado);
        // El cronograma de ajustes llega hasta el nuevo fin.
        await this.contracts.rebuildPendingSchedule(contractId, tx);
        await this.audit.record(tx, {
          action: 'UPDATE',
          entity: 'Contract',
          entityId: contractId,
          before: auditJson({
            status: contract.status,
            endDate: contract.endDate,
            actualEndDate: contract.actualEndDate,
            rentAmount: contract.rentAmount,
          }),
          after: auditJson({
            status: ContractStatus.Activo,
            endDate: end,
            actualEndDate: null,
            rent: input.rent,
            start,
          }),
          metadata: {
            operation: 'renewal',
            agreementId,
            followUpsClosed: closed,
            fee: input.fee ?? null,
            feeIds,
            reactivated: wasExpiredNow,
          },
        });
      },
    );

    this.logger.log('Renewal recorded', {
      contractId,
      tenantId,
      previousEnd: getEffectiveEndDate(contract).toISOString().slice(0, 10),
      end: input.end,
    });

    const periods = await this.rules.listPeriods(contractId);
    return { period: periods[periods.length - 1], contract: await this.contracts.findOne(contractId) };
  }

  /** Cada garante que reafirma tiene que ser un garante de este contrato. */
  private async assertGuarantors(contractId: string, personIds: string[]) {
    if (personIds.length === 0) return;
    const rows = await this.prisma.client.contractPerson.findMany({
      where: { contractId, role: PersonRole.Garante, personId: { in: personIds } },
      select: { personId: true },
    });
    const found = new Set(rows.map((r: { personId: string }) => r.personId));
    const missing = personIds.filter((id) => !found.has(id));
    if (missing.length > 0) {
      throw withParams(badRequest('GUARANTOR_NOT_IN_CONTRACT', `Not guarantors of this contract: ${missing.join(', ')}`), { missing });
    }
    // Reafirmar la garantía de un período nuevo es un vínculo nuevo: el garante tiene que estar vivo.
    await assertPersonsActive(this.prisma.client, personIds);
  }
}
