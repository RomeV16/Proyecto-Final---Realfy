import { ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PiiService } from '../../common/pii/pii.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { includeDeleted, softDeleteData } from '../../common/prisma/soft-delete';
import { assertNotDeleted } from '../../common/errors/assert-active';
import { OPEN_CONTRACT } from '../../common/errors/assert-person-removable';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import {
  CreatePersonBankAccountSchema,
  UpdatePersonBankAccountSchema,
  Currency,
  canReadResource,
  personName,
  UserRole,
} from '@realfy/shared';
import { parseOrThrow } from '../../common/validation/zod';
import { AccessLogService } from '../../common/files/access-log.service';
import { ReadPolicyService } from '../../common/read-policy/read-policy.service';

/**
 * Cuentas bancarias de una persona, una o más por moneda. Regla: por cada
 * moneda con cuentas hay exactamente una predeterminada; el servicio la
 * mantiene al crear, editar y quitar. Todo cuenta solo las cuentas vivas.
 *
 * Quitar una cuenta es una eliminación lógica (ADR-0020): la fila queda con
 * `deletedAt` y `deletedById`, sale del listado y de la ficha y no se puede
 * elegir como cuenta de cobro de un locador (la busca filtrada `assertLessorRefs`).
 * Un locador que ya la nombra la sigue mostrando, marcada (relación a-uno).
 */
@Injectable()
export class PersonBankAccountsService {
  private readonly logger = new Logger(PersonBankAccountsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly pii: PiiService = new PiiService(),
    @Optional() private readonly readPolicy?: ReadPolicyService,
    @Optional() private readonly accessLog?: AccessLogService,
  ) {}

  /**
   * Quien no puede leer las cuentas (política `persons.bankAccounts`) tampoco las cambia: no ve cuáles hay ni qué
   * predeterminada, y un alta podría desplazar a la oculta. 403 `BANK_ACCOUNTS_READ_REQUIRED`, sin haber escrito.
   */
  private async assertCanReadAccounts() {
    if (!this.readPolicy) return;
    const policy = await this.readPolicy.getPolicy(this.tenantContext.getTenantId()!);
    if (canReadResource(policy, 'persons.bankAccounts', this.tenantContext.getUserRoles())) return;
    throw new ForbiddenException({
      error: 'BANK_ACCOUNTS_READ_REQUIRED',
      message: 'Para cambiar las cuentas bancarias de una ficha hace falta poder verlas.',
    });
  }

  /** La ficha de una persona eliminada sigue mostrando sus cuentas; cambiarlas no (409). */
  private async assertPerson(personId: string, { write = false } = {}) {
    const person = await this.prisma.client.person.findFirst({ where: { id: personId, ...includeDeleted() } });
    if (!person) {
      throw new NotFoundException({ error: 'PERSON_NOT_FOUND', message: 'Person not found' });
    }
    if (write) assertNotDeleted(person, 'person');
    return person;
  }

  private async findAccount(personId: string, accountId: string) {
    const account = await this.prisma.client.personBankAccount.findFirst({
      where: { id: accountId, personId },
    });
    if (!account) {
      throw new NotFoundException({
        error: 'BANK_ACCOUNT_NOT_FOUND',
        message: 'Bank account not found',
      });
    }
    return account;
  }

  async list(personId: string) {
    await this.assertPerson(personId);
    const accounts = await this.prisma.client.personBankAccount.findMany({
      where: { personId },
      orderBy: [{ currency: 'asc' }, { isDefault: 'desc' }, { createdAt: 'asc' }],
    });
    await this.recordUnmaskedRead(personId, accounts.length);
    return accounts;
  }

  /**
   * La lectura de las cuentas sin máscara (el rol las puede leer) deja una fila en el registro de accesos, con la
   * persona como sujeto. Lo que se lee tapado no se registra: no se entregó nada.
   */
  private async recordUnmaskedRead(personId: string, count: number): Promise<void> {
    if (!this.accessLog || !this.readPolicy || count === 0) return;
    const tenantId = this.tenantContext.getTenantId()!;
    const roles = this.tenantContext.getUserRoles();
    // Con una política guardada inválida la lectura sigue abierta solo para el Admin (lee por esquema), y se registra igual.
    let unmasked: boolean;
    try {
      unmasked = canReadResource(await this.readPolicy.getPolicy(tenantId), 'persons.bankAccounts', roles);
    } catch {
      unmasked = roles.includes(UserRole.Admin);
    }
    if (!unmasked) return;
    await this.accessLog.record({
      tenantId,
      resource: 'persons.bankAccounts',
      subjectId: personId,
      actor: { type: 'Staff', id: this.tenantContext.getUserId() ?? null, role: roles.join(',') || null },
      action: 'View',
      outcome: 'Granted',
      ipAddress: this.tenantContext.getIpAddress() ?? null,
    });
  }

  async create(personId: string, data: unknown) {
    await this.assertCanReadAccounts();
    const validated = parseOrThrow(CreatePersonBankAccountSchema, data, 'Invalid bank account data');
    const person = await this.assertPerson(personId, { write: true });
    const tenantId = this.tenantContext.getTenantId()!;

    const sameCurrency = await this.prisma.client.personBankAccount.count({
      where: { personId, currency: validated.currency },
    });
    // La primera cuenta de una moneda es la predeterminada; si no, solo si se pide.
    const isDefault = sameCurrency === 0 ? true : validated.isDefault === true;

    // El id se define antes: va en los datos asociados del cifrado.
    const id = randomUUID();
    const create = this.prisma.client.personBankAccount.create({
      data: {
        id,
        tenantId,
        personId,
        currency: validated.currency,
        bankName: validated.bankName ?? null,
        ...(await this.pii.bankAccountData(tenantId, id, {
          cbu: validated.cbu ?? null,
          alias: validated.alias ?? null,
          holder: validated.holder ?? personName(person),
        })),
        isDefault,
      },
    });

    if (isDefault && sameCurrency > 0) {
      const demote = this.prisma.client.personBankAccount.updateMany({
        where: { personId, currency: validated.currency, isDefault: true },
        data: { isDefault: false },
      });
      const [, created] = await this.prisma.client.$transaction([demote, create]);
      this.logger.log(`Bank account created (default swapped): personId=${personId}`);
      return created;
    }

    const created = await create;
    this.logger.log(`Bank account created: personId=${personId} accountId=${created.id}`);
    return created;
  }

  async update(personId: string, accountId: string, data: unknown) {
    await this.assertCanReadAccounts();
    const validated = parseOrThrow(UpdatePersonBankAccountSchema, data, 'Invalid bank account data');
    await this.assertPerson(personId, { write: true });
    const account = await this.findAccount(personId, accountId);

    if (validated.isDefault === false && account.isDefault) {
      throw this.defaultRequired(account.currency);
    }

    const { isDefault, cbu, alias, holder, ...fields } = validated;
    const update = this.prisma.client.personBankAccount.update({
      where: { id: accountId },
      data: {
        ...fields,
        ...(await this.pii.bankAccountData(account.tenantId, accountId, { cbu, alias, holder })),
        ...(isDefault === true ? { isDefault: true } : {}),
      },
    });

    if (isDefault === true && !account.isDefault) {
      const demote = this.prisma.client.personBankAccount.updateMany({
        where: { personId, currency: account.currency, isDefault: true },
        data: { isDefault: false },
      });
      const [, updated] = await this.prisma.client.$transaction([demote, update]);
      return updated;
    }
    return update;
  }

  async remove(personId: string, accountId: string) {
    await this.assertCanReadAccounts();
    await this.assertPerson(personId, { write: true });
    const tenantId = this.tenantContext.getTenantId()!;

    await this.prisma.client.$transaction(async (tx: any) => {
      // Cerrojo entre quitar y asignar la cuenta a un locador (o repuntarla en una unión): quien asigna la toma en
      // compartido, así que un locador vigente que la nombra ya se ve acá o su asignación espera.
      const locked: { id: string }[] = await tx.$queryRaw(
        Prisma.sql`SELECT id FROM person_bank_accounts WHERE id = ${accountId} AND "personId" = ${personId} AND "tenantId" = ${tenantId} AND "deletedAt" IS NULL FOR UPDATE`,
      );
      if (locked.length === 0) {
        throw new NotFoundException({ error: 'BANK_ACCOUNT_NOT_FOUND', message: 'Bank account not found' });
      }
      const account = await tx.personBankAccount.findFirst({ where: { id: accountId, personId } });
      if (!account) {
        throw new NotFoundException({ error: 'BANK_ACCOUNT_NOT_FOUND', message: 'Bank account not found' });
      }

      if (account.isDefault) {
        const others = await tx.personBankAccount.count({
          where: { personId, currency: account.currency, id: { not: accountId } },
        });
        if (others > 0) throw this.defaultRequired(account.currency);
      }

      await this.assertNotPayoutAccount(tx, accountId);
      // La cuenta quitada deja de ser predeterminada: no queda otra marcada (la última de su moneda se quita sola).
      await tx.personBankAccount.update({
        where: { id: accountId },
        data: { ...softDeleteData(this.tenantContext.getUserId()), isDefault: false },
      });
    });
    this.logger.log(`Bank account deleted: personId=${personId} accountId=${accountId}`);
    return { deleted: true };
  }

  /**
   * La cuenta donde cobra un locador vigente (sin fin o con fin futuro) de un contrato abierto no se quita: las
   * rendiciones y transferencias que vienen irían a una cuenta que ya no está. Primero se cambia la cuenta del locador.
   * Un contrato cerrado no lo impide: su locador la sigue nombrando como historia.
   */
  private async assertNotPayoutAccount(db: any, accountId: string) {
    const now = new Date();
    const contracts = await db.contract.findMany({
      where: {
        ...OPEN_CONTRACT,
        lessors: { some: { bankAccountId: accountId, OR: [{ validTo: null }, { validTo: { gt: now } }] } },
      },
      select: { id: true, property: { select: { title: true } } },
      orderBy: { startDate: 'asc' },
      take: 5,
    });
    if (contracts.length === 0) return;
    throw new ConflictException({
      error: 'BANK_ACCOUNT_IN_USE',
      message: 'A current lessor of an open contract is paid to this account; change the lessor account first',
      items: contracts.map((c: { id: string; property: { title: string } | null }) => ({
        entity: 'Contract',
        id: c.id,
        label: c.property?.title ?? c.id,
        href: `/contracts/${c.id}`,
      })),
    });
  }

  private defaultRequired(currency: string) {
    return new ConflictException({
      error: 'BANK_ACCOUNT_DEFAULT_REQUIRED', params: { currency },
      message: `Mark another ${currency} account as default first`,
    });
  }
}
