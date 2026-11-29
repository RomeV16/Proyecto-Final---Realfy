import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  AddContractPersonSchema,
  ContractStatus,
  CreateGuaranteeSchema,
  PersonRole,
  UpdateGuaranteeSchema,
} from '@realfy/shared';
import { AuditService } from '../../common/audit/audit.service';
import { assertPersonsActive } from '../../common/errors/assert-active';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { parseOrThrow } from '../../common/validation/zod';
import { auditJson } from '../cash/cash.errors';

/** Estados en los que todavía se pueden corregir las partes y garantías. */
const EDITABLE: readonly string[] = [ContractStatus.Borrador, ContractStatus.Activo];

/**
 * Inquilinos, garantes y garantías de un contrato ya creado.
 *
 * Borrador: se arma y se corrige todo. Activo: se pueden sumar y quitar garantes y
 * corregir las garantías (renovar una póliza, cambiar a un garante), que no mueven
 * liquidaciones emitidas; el inquilino solo se cambia en Borrador, porque a él están
 * dirigidas las liquidaciones. En un contrato cerrado no se toca nada.
 */
@Injectable()
export class ContractMembersService {
  private readonly logger = new Logger(ContractMembersService.name);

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

  private assertEditable(contract: { status: string }) {
    if (!EDITABLE.includes(contract.status)) {
      throw new ConflictException({
        error: 'CONTRACT_CLOSED',
        message: 'A closed contract cannot be edited',
      });
    }
  }

  private assertTenantEditable(contract: { status: string }, role: string) {
    if (role === PersonRole.Inquilino && contract.status !== ContractStatus.Borrador) {
      throw new ConflictException({
        error: 'CONTRACT_NOT_DRAFT',
        message: 'The tenant of a contract in force is changed with a renewal, not by editing it',
        fields: ['persons'],
      });
    }
  }

  // ─── Inquilinos y garantes ──────────────────────────

  async addPerson(contractId: string, data: unknown) {
    const validated = parseOrThrow(AddContractPersonSchema, data, 'Invalid contract person');
    const contract = await this.loadContract(contractId);
    this.assertEditable(contract);
    this.assertTenantEditable(contract, validated.role);
    const tenantId = this.tenantContext.getTenantId()!;

    const person = await this.prisma.client.person.findFirst({
      where: { id: validated.personId },
      include: { roles: true },
    });
    if (!person) {
      throw new BadRequestException({ error: 'PERSON_NOT_FOUND', message: `Person ${validated.personId} not found` });
    }
    if (!person.roles.some((r: { role: string }) => r.role === validated.role)) {
      throw new BadRequestException({
        error: 'INVALID_PERSON_ROLE',
        message: `Person ${validated.personId} does not have ${validated.role} role assignment`,
      });
    }
    await assertPersonsActive(this.prisma.client, [validated.personId]);

    const exists = await this.prisma.client.contractPerson.findFirst({
      where: { contractId, personId: validated.personId, role: validated.role },
    });
    if (exists) {
      throw new ConflictException({
        error: 'CONTRACT_PERSON_DUPLICATE',
        message: 'The person is already part of the contract with that role',
      });
    }

    const created = await this.prisma.client.$transaction(async (tx: any) => {
      const row = await tx.contractPerson.create({
        data: { tenantId, contractId, personId: validated.personId, role: validated.role },
        include: { person: true },
      });
      await this.audit.record(tx, {
        action: 'CREATE',
        entity: 'ContractPerson',
        entityId: row.id,
        after: auditJson({ id: row.id, personId: row.personId, role: row.role }),
        metadata: { operation: 'contract.person.add', parent: { entity: 'Contract', id: contractId } },
      });
      return row;
    });
    this.logger.log(`Contract person added: contractId=${contractId} role=${validated.role}`);
    return created;
  }

  async removePerson(contractId: string, contractPersonId: string) {
    const contract = await this.loadContract(contractId);
    this.assertEditable(contract);
    await this.prisma.client.$transaction(async (tx: any) => {
      const row = await tx.contractPerson.findFirst({ where: { id: contractPersonId, contractId } });
      if (!row) {
        throw new NotFoundException({ error: 'CONTRACT_PERSON_NOT_FOUND', message: 'Contract person not found' });
      }
      this.assertTenantEditable(contract, row.role);
      await tx.contractPerson.delete({ where: { id: contractPersonId } });
      await this.audit.record(tx, {
        action: 'DELETE',
        entity: 'ContractPerson',
        entityId: contractPersonId,
        before: auditJson(row),
        metadata: { operation: 'contract.person.remove', parent: { entity: 'Contract', id: contractId } },
      });
    });
    this.logger.log(`Contract person removed: contractId=${contractId}`);
    return { deleted: true };
  }

  // ─── Garantías ──────────────────────────────────────

  async createGuarantee(contractId: string, data: unknown) {
    const validated = parseOrThrow(CreateGuaranteeSchema, data, 'Invalid guarantee');
    const contract = await this.loadContract(contractId);
    this.assertEditable(contract);
    const tenantId = this.tenantContext.getTenantId()!;
    return this.prisma.client.$transaction(async (tx: any) => {
      const row = await tx.contractGuarantee.create({
        data: {
          tenantId,
          contractId,
          type: validated.type,
          status: validated.status,
          description: validated.description ?? null,
          amount: validated.amount ?? null,
          currency: validated.currency ?? null,
          issuer: validated.issuer ?? null,
          policyNumber: validated.policyNumber ?? null,
          startDate: validated.startDate ? new Date(validated.startDate) : null,
          endDate: validated.endDate ? new Date(validated.endDate) : null,
        },
      });
      await this.audit.record(tx, {
        action: 'CREATE',
        entity: 'ContractGuarantee',
        entityId: row.id,
        after: auditJson(row),
        metadata: { operation: 'contract.guarantee.create', parent: { entity: 'Contract', id: contractId } },
      });
      return row;
    });
  }

  async updateGuarantee(contractId: string, guaranteeId: string, data: unknown) {
    const validated = parseOrThrow(UpdateGuaranteeSchema, data, 'Invalid guarantee');
    const contract = await this.loadContract(contractId);
    this.assertEditable(contract);
    return this.prisma.client.$transaction(async (tx: any) => {
      const before = await tx.contractGuarantee.findFirst({ where: { id: guaranteeId, contractId } });
      if (!before) {
        throw new NotFoundException({ error: 'GUARANTEE_NOT_FOUND', message: 'Guarantee not found' });
      }
      const row = await tx.contractGuarantee.update({
        where: { id: guaranteeId },
        data: {
          ...(validated.type !== undefined && { type: validated.type }),
          ...(validated.status !== undefined && { status: validated.status }),
          ...(validated.description !== undefined && { description: validated.description }),
          ...(validated.amount !== undefined && { amount: validated.amount }),
          ...(validated.currency !== undefined && { currency: validated.currency }),
          ...(validated.issuer !== undefined && { issuer: validated.issuer }),
          ...(validated.policyNumber !== undefined && { policyNumber: validated.policyNumber }),
          ...(validated.startDate !== undefined && {
            startDate: validated.startDate ? new Date(validated.startDate) : null,
          }),
          ...(validated.endDate !== undefined && {
            endDate: validated.endDate ? new Date(validated.endDate) : null,
          }),
        },
      });
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'ContractGuarantee',
        entityId: guaranteeId,
        before: auditJson(before),
        after: auditJson(row),
        metadata: { operation: 'contract.guarantee.update', parent: { entity: 'Contract', id: contractId } },
      });
      return row;
    });
  }

  /**
   * Quita una garantía de un borrador. En un contrato en curso no se borra: se
   * pasa a Cancelada, para que quede constancia de la que hubo.
   */
  async removeGuarantee(contractId: string, guaranteeId: string) {
    const contract = await this.loadContract(contractId);
    this.assertEditable(contract);
    if (contract.status !== ContractStatus.Borrador) {
      throw new ConflictException({
        error: 'CONTRACT_NOT_DRAFT',
        message: 'A guarantee of a contract in force is cancelled (status Cancelada), not deleted',
        fields: ['guarantees'],
      });
    }
    await this.prisma.client.$transaction(async (tx: any) => {
      const before = await tx.contractGuarantee.findFirst({ where: { id: guaranteeId, contractId } });
      if (!before) {
        throw new NotFoundException({ error: 'GUARANTEE_NOT_FOUND', message: 'Guarantee not found' });
      }
      await tx.contractGuarantee.delete({ where: { id: guaranteeId } });
      await this.audit.record(tx, {
        action: 'DELETE',
        entity: 'ContractGuarantee',
        entityId: guaranteeId,
        before: auditJson(before),
        metadata: { operation: 'contract.guarantee.remove', parent: { entity: 'Contract', id: contractId } },
      });
    });
    return { deleted: true };
  }
}
