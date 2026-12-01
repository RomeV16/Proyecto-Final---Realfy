import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { assertChangedPersonsActive, assertPersonsActive } from '../../common/errors/assert-active';
import {
  ContractStatus,
  CreateContractLessorSchema,
  PersonRole,
  ReplaceContractLessorsSchema,
  UpdateContractLessorSchema,
} from '@realfy/shared';
import { AuditService } from '../../common/audit/audit.service';
import { auditJson } from '../cash/cash.errors';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { parseOrThrow } from '../../common/validation/zod';
import { ensureRole } from '../persons/person-roles.service';
import { getLessorsAt } from './contract-parties';
import { assertLessorAccountsAlive, assertLessorRefs, assertLessorShares } from './lessor-rules';
import { OPEN_CONTRACT } from '../../common/errors/assert-person-removable';
import { assertContractOpen, lockContract, runLocked } from './contract-editable-fields';

const INCLUDE = { person: true, payee: true, bankAccount: true } as const;

/**
 * Locadores de un contrato: quién alquila y cuánto del cobro le corresponde.
 *
 * Las altas, cambios y bajas sueltas de un contrato que ya salió de Borrador
 * tienen que dejar a los locadores vigentes sumando 100 % en cada fecha; como
 * eso a veces exige cambiar varias filas a la vez (repartir entre dos, ceder a
 * otro), `replace` cambia todo el conjunto en una transacción. En Borrador el
 * conjunto se puede armar de a una fila y la suma se exige al activar.
 */
@Injectable()
export class ContractLessorsService {
  private readonly logger = new Logger(ContractLessorsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
  ) {}

  private async loadContract(id: string) {
    const contract = await this.prisma.client.contract.findFirst({ where: { id } });
    if (!contract) {
      throw new NotFoundException({ error: 'CONTRACT_NOT_FOUND', message: 'Contract not found' });
    }
    return contract;
  }

  /** Bloquea el contrato como primer paso y revalida su estado sobre la lectura bloqueada. */
  private async lockOpen(tx: any, contractId: string) {
    const locked = await lockContract(tx, this.tenantContext.getTenantId()!, contractId);
    if (!locked) {
      throw new NotFoundException({ error: 'CONTRACT_NOT_FOUND', message: 'Contract not found' });
    }
    assertContractOpen(locked.status);
    return locked;
  }

  private async findLessor(contractId: string, lessorId: string, db: any = this.prisma.client) {
    const lessor = await db.contractLessor.findFirst({ where: { id: lessorId, contractId } });
    if (!lessor) {
      throw new NotFoundException({ error: 'LESSOR_NOT_FOUND', message: 'Lessor not found' });
    }
    return lessor;
  }

  async list(contractId: string, at?: string) {
    const contract = await this.loadContract(contractId);
    if (at) {
      return getLessorsAt(this.prisma.client, contractId, new Date(at));
    }
    return this.prisma.client.contractLessor.findMany({
      where: { contractId: contract.id },
      include: INCLUDE,
      orderBy: [{ validFrom: 'asc' }, { payoutPct: 'desc' }, { id: 'asc' }],
    });
  }

  async create(contractId: string, data: unknown) {
    const validated: any = parseOrThrow(CreateContractLessorSchema, data, 'Invalid lessor data');
    const contract = await this.loadContract(contractId);
    const tenantId = this.tenantContext.getTenantId()!;
    await runLocked(this.prisma, async (tx: any) => {
      // Bajo el bloqueo del contrato: la activación a la vez ve o espera este cambio, no lo pisa.
      Object.assign(contract, await this.lockOpen(tx, contractId));
      // El inicio se lee con el contrato ya bloqueado: un cambio de inicio a la vez no deja la fecha vieja.
      const validFrom = validated.validFrom ? new Date(validated.validFrom) : contract.startDate;
      await assertLessorRefs(tx, validated, {
        contractId,
        propertyId: contract.propertyId,
        at: validFrom,
      });
      await assertPersonsActive(tx, [validated.personId, validated.payeePersonId]);
      await tx.contractLessor.create({
        data: {
          tenantId,
          contractId,
          personId: validated.personId,
          capacity: validated.capacity,
          payoutPct: validated.payoutPct,
          payeePersonId: validated.payeePersonId ?? null,
          bankAccountId: validated.bankAccountId ?? null,
          validFrom,
          validTo: validated.validTo ? new Date(validated.validTo) : null,
        },
      });
      await ensureRole(tx, validated.personId, PersonRole.Propietario);
      await this.assertAccountsAliveIfOpen(tx, contractId);
      await this.assertSharesUnlessDraft(tx, contract);
    });

    this.logger.log(`Lessor added: contractId=${contractId} personId=${validated.personId}`);
    return this.list(contractId);
  }

  async update(contractId: string, lessorId: string, data: unknown) {
    const validated: any = parseOrThrow(UpdateContractLessorSchema, data, 'Invalid lessor data');
    const contract = await this.loadContract(contractId);

    await runLocked(this.prisma, async (tx: any) => {
      // Bajo el bloqueo del contrato: la activación a la vez ve o espera este cambio, no lo pisa.
      Object.assign(contract, await this.lockOpen(tx, contractId));
      const current = await this.findLessor(contractId, lessorId, tx);
      const next = {
        personId: current.personId,
        bankAccountId:
          validated.bankAccountId !== undefined ? validated.bankAccountId : current.bankAccountId,
        payeePersonId:
          validated.payeePersonId !== undefined ? validated.payeePersonId : current.payeePersonId,
      };
      const validFrom = validated.validFrom ? new Date(validated.validFrom) : current.validFrom;
      const validTo =
        validated.validTo !== undefined
          ? validated.validTo
            ? new Date(validated.validTo)
            : null
          : current.validTo;
      if (validTo && validTo.getTime() <= validFrom.getTime()) {
        throw new BadRequestException({
          error: 'VALIDATION_ERROR',
          message: 'validTo must be after validFrom',
        });
      }
      // Solo se revisa al cobrador que se cambia: el resto ya estaba en el contrato. Va antes
      // que el resto de las reglas, para que una persona eliminada dé su 409 claro.
      await assertChangedPersonsActive(tx, [current.personId, current.payeePersonId], [next.payeePersonId]);
      await assertLessorRefs(tx, next, {
        contractId,
        propertyId: contract.propertyId,
        at: validFrom,
        savedBankAccountId: current.bankAccountId,
      });
      await tx.contractLessor.update({
        where: { id: lessorId },
        data: {
          ...(validated.capacity ? { capacity: validated.capacity } : {}),
          ...(validated.payoutPct ? { payoutPct: validated.payoutPct } : {}),
          payeePersonId: next.payeePersonId,
          bankAccountId: next.bankAccountId,
          validFrom,
          validTo,
          // Tocar el reparto o confirmarlo a mano baja la marca de revisión.
          needsReview: validated.needsReview ?? (validated.payoutPct ? false : current.needsReview),
        },
      });
      await this.assertAccountsAliveIfOpen(tx, contractId);
      await this.assertSharesUnlessDraft(tx, contract);
    });

    return this.list(contractId);
  }

  async remove(contractId: string, lessorId: string) {
    const contract = await this.loadContract(contractId);
    await runLocked(this.prisma, async (tx: any) => {
      // Bajo el bloqueo del contrato: la activación a la vez ve o espera este cambio, no lo pisa.
      Object.assign(contract, await this.lockOpen(tx, contractId));
      const lessor = await this.findLessor(contractId, lessorId, tx);
      await tx.contractLessor.delete({ where: { id: lessorId } });
      await this.audit.record(tx, {
        action: 'DELETE',
        entity: 'ContractLessor',
        entityId: lessorId,
        before: auditJson(lessor),
        metadata: { operation: 'contract.lessor.remove', parent: { entity: 'Contract', id: contractId } },
      });
      await this.assertSharesUnlessDraft(tx, contract);
    });
    this.logger.log(`Lessor removed: contractId=${contractId} lessorId=${lessorId}`);
    return { deleted: true };
  }

  /** Reemplaza todo el conjunto de locadores; siempre exige que sumen 100 %. */
  async replace(contractId: string, data: unknown) {
    const validated: any = parseOrThrow(ReplaceContractLessorsSchema, data, 'Invalid lessors data');
    const contract = await this.loadContract(contractId);
    const tenantId = this.tenantContext.getTenantId()!;

    await runLocked(this.prisma, async (tx: any) => {
      // Bajo el bloqueo del contrato: la activación a la vez ve o espera este cambio, no lo pisa.
      Object.assign(contract, await this.lockOpen(tx, contractId));
      const before = await tx.contractLessor.findMany({
        where: { contractId },
        orderBy: [{ validFrom: 'asc' }, { id: 'asc' }],
      });
      const keep = new Set<string>();
      for (const row of validated.lessors) {
        if (row.id) {
          await this.findLessor(contractId, row.id, tx);
          keep.add(row.id);
        }
      }
      await tx.contractLessor.deleteMany({
        where: { contractId, ...(keep.size > 0 ? { id: { notIn: [...keep] } } : {}) },
      });

      for (const row of validated.lessors) {
        const validFrom = row.validFrom ? new Date(row.validFrom) : contract.startDate;
        // Una fila nueva, o una existente cuyo locador o cobrador cambia, es un vínculo nuevo:
        // la persona nueva tiene que estar viva. Lo que la fila ya tenía se conserva. Va antes
        // que el resto de las reglas, para que una persona eliminada dé su 409 claro.
        const saved = row.id ? before.find((b: { id: string }) => b.id === row.id) : undefined;
        await assertChangedPersonsActive(tx, saved ? [saved.personId, saved.payeePersonId] : [], [row.personId, row.payeePersonId]);
        await assertLessorRefs(tx, row, {
          contractId,
          propertyId: contract.propertyId,
          at: validFrom,
          savedBankAccountId: saved?.bankAccountId,
        });
        const fields = {
          personId: row.personId,
          capacity: row.capacity,
          payoutPct: row.payoutPct,
          payeePersonId: row.payeePersonId ?? null,
          bankAccountId: row.bankAccountId ?? null,
          validFrom,
          validTo: row.validTo ? new Date(row.validTo) : null,
          needsReview: false,
        };
        if (row.id) {
          await tx.contractLessor.update({ where: { id: row.id }, data: fields });
        } else {
          await tx.contractLessor.create({ data: { tenantId, contractId, ...fields } });
        }
        await ensureRole(tx, row.personId, PersonRole.Propietario);
      }

      await this.assertAccountsAliveIfOpen(tx, contractId);
      await assertLessorShares(tx, contract);

      const after = await tx.contractLessor.findMany({
        where: { contractId },
        orderBy: [{ validFrom: 'asc' }, { id: 'asc' }],
      });
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Contract',
        entityId: contractId,
        before: auditJson(before),
        after: auditJson(after),
        metadata: { operation: 'contract.lessors.replace', collection: 'ContractLessor' },
      });
    });

    this.logger.log(`Lessors replaced: contractId=${contractId} count=${validated.lessors.length}`);
    return this.list(contractId);
  }

  /**
   * En un contrato abierto, un locador que sigue vigente tras el cambio no puede cobrar en una cuenta quitada
   * (por ejemplo, al mover la fecha de cesión de uno que ya figuraba como terminado).
   */
  private async assertAccountsAliveIfOpen(tx: any, contractId: string) {
    if (await tx.contract.count({ where: { id: contractId, ...OPEN_CONTRACT } })) {
      await assertLessorAccountsAlive(tx, contractId);
    }
  }

  private async assertSharesUnlessDraft(
    tx: any,
    contract: { id: string; status: string; startDate: Date; endDate: Date },
  ) {
    if (contract.status === ContractStatus.Borrador) return;
    await assertLessorShares(tx, contract);
  }
}
