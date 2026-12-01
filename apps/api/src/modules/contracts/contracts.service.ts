import {
  Injectable,
  Logger,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { MANAGEMENT_ROLES } from '../../common/auth/role-groups';
import Decimal from 'decimal.js';
import { assertPersonsActive, assertPropertyActive } from '../../common/errors/assert-active';
import { includeDeleted, onlyDeleted } from '../../common/prisma/soft-delete';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ContractAdjustmentService } from '../index-data/contract-adjustment.service';
import { resolveAdjustmentWindow } from '../index-data/adjustment-window';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import {
  CreateContractSchema,
  ClosePreviousSchema,
  UpdateContractSchema,
  ContractFilterSchema,
  AdjustmentType,
  AdjustmentPeriod,
  AdjustmentBase,
  ContractPeriodKind,
  ContractStatus,
  ContractType,
  Currency,
  DepositHolder,
  DepositRefundRule,
  PaymentFlow,
  PersonRole,
  PropertyOperationType,
  PropertyState,
  ScheduleStatus,
  calculateAdjustment,
  addMonthsClamped,
  periodToMonths,
  findTransitionPath,
  contractMachine,
  isClosedStatus,
  splitEqualPct,
  findInvalidShareDates,
  todayInAR,
} from '@realfy/shared';
import type { InvalidShareDate } from '@realfy/shared';
import { assertTransition } from '../../common/errors/assert-transition';
import { ContractClosureService } from '../ai/contract-closure.service';
import { parseOrThrow } from '../../common/validation/zod';
import { escapeLike, searchWords } from '../../common/validation/search-words';
import { rethrowExternalRefConflict } from '../../common/validation/external-ref';
import { ensureRole } from '../persons/person-roles.service';
import { AuditService } from '../../common/audit/audit.service';
import { auditJson } from '../cash/cash.errors';
import {
  assertContractOpen,
  assertFieldsEditable,
  changedFieldsOf,
  dataToWrite,
  isLockContention,
  lockContract,
  rethrowLockContention,
} from './contract-editable-fields';
import { getApoderadosAt } from './contract-parties';
import { assertLessorAccountsAlive, assertLessorRefs } from './lessor-rules';
import { getEffectiveEndDate } from './contract-terms';
import {
  EDITABLE_SETTLEMENT,
  UNDECIDED_EXPIRED,
  deducedDelivery,
  isUndecidedExpired,
  activeOccupancyEnd,
  isOpenActive,
  OCCUPYING_STATUSES,
  lastAgreedDay,
  closedBillingEnd,
  dayIso,
  monthStart,
  nextDay,
  occupiedUntil,
  occupyingRentalsWhere,
} from './contract-end';
import {
  occupiesRentalOperation,
  occupationOf,
  occupyRentalOperation,
  releaseRentalOperation,
} from './property-occupancy';
import { lockPropertyRow } from '../properties/property-lock';
import { OperationalDefaultsService } from '../tenants/operational-defaults.service';

/**
 * Motivo por el que un contrato no se puede activar. `code` es estable y es lo
 * que la web traduce; el resto es contexto para armar el mensaje.
 */
export interface ActivationProblem {
  code:
    | 'PROPERTY_NOT_FOUND'
    | 'PROPERTY_INACTIVE'
    | 'MISSING_INQUILINO'
    | 'LESSOR_SHARES_INVALID'
    | 'LESSOR_NOT_TITULAR'
    | 'INVALID_DATES'
    | 'OVERLAPPING_CONTRACT'
    | 'RENTAL_OPERATION_ARCHIVED'
    | 'PARTY_INACTIVE'
    | 'LESSOR_INACTIVE';
  contractId?: string;
  /**
   * Para PARTY_INACTIVE y LESSOR_INACTIVE: las personas eliminadas que hay que reemplazar; para
   * LESSOR_NOT_TITULAR: los locadores que no figuran como titulares de la propiedad.
   */
  personIds?: string[];
  startDate?: Date;
  endDate?: Date;
  /**
   * Para OVERLAPPING_CONTRACT: último día que el otro ocupa la propiedad, inclusive (`null`: sin fin, hasta que se
   * cierre) y el primer día en que puede empezar otro alquiler (`null` mientras no tenga fin).
   */
  occupiedUntil?: string | null;
  availableFrom?: string | null;
  /** Para LESSOR_SHARES_INVALID: fechas en que los locadores vigentes no suman 100 %. */
  invalidDates?: InvalidShareDate[];
}

/** Datos del contrato que intervienen en la activación. */
export interface ActivationCandidate {
  id?: string;
  propertyId: string;
  contractType: string;
  startDate: Date;
  endDate: Date;
  /**
   * Fin real con el que queda (una prórroga de palabra). Sin él, un fin pactado ya pasado ocupa la propiedad sin fin
   * (se sigue liquidando hasta que se cierre): ver `occupiedUntil`.
   */
  actualEndDate?: Date | null;
  /** El vencido sin decisión que esta misma transacción cierra antes del inicio del candidato: no cuenta como superposición. */
  closingPreviousId?: string | null;
  /** Roles de las partes que no son locadores (inquilino, garante...). */
  roles: string[];
}

/** Lo que el control de superposición necesita del candidato. */
type OverlapCandidate = Pick<ActivationCandidate, 'id' | 'propertyId' | 'contractType' | 'startDate' | 'endDate' | 'actualEndDate' | 'closingPreviousId'>;

/** Cerrar el vencido sin decisión de la propiedad al crear o activar el contrato siguiente (`closePrevious`). */
interface ClosePrevious {
  contractId: string;
  /** La entrega de un vencido sin decisión. */
  deliveredOn?: Date;
  /** El fin real de un activo sin fin real. */
  endsOn?: Date;
}

/**
 * Registra la entrega del vencido sin decisión dentro de la transacción del alta o la activación del contrato
 * siguiente, con el código de «Registrar entrega» (lo registra el módulo de seguimientos al iniciar).
 */
export type PreviousCloser = (
  tx: any,
  tenantId: string,
  previousId: string,
  deliveredOn: Date,
  next: { id: string | null; startDate: Date; propertyId: string; contractType: string },
) => Promise<unknown>;

/** Locadores sin vigencia cerrada antes de `at`: los vigentes en esa fecha o que entran después. */
function currentLessorWhere(at: Date) {
  return { OR: [{ validTo: null }, { validTo: { gt: at } }] };
}

/** Los contratos que no son de venta necesitan inquilino además de locadores. */
function requiresInquilino(contractType: string): boolean {
  return contractType !== ContractType.Venta;
}

/** Campos de la propiedad por los que busca el listado de contratos. */
const PROPERTY_SEARCH_FIELDS = ['title', 'street', 'number', 'city'] as const;
/** De cada locador, solo lo que muestra la fila del listado. */
/** `deletedAt` marca en la ficha histórica a un locador eliminado (ADR-0020). */
const LESSOR_PERSON = { id: true, firstName: true, lastName: true, deletedAt: true } as const;

@Injectable()
export class ContractsService {
  private readonly logger = new Logger(ContractsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly closureSummaries: ContractClosureService,
    private readonly adjustments: ContractAdjustmentService,
    private readonly operationalDefaults: OperationalDefaultsService,
    private readonly audit: AuditService,
  ) {}

  // ─── List ───────────────────────────────────────────

  async findAll(query: unknown) {
    const filters: any = parseOrThrow(ContractFilterSchema, query, 'Invalid filter parameters');

    const where: any = {};

    if (filters.status) where.status = { in: filters.status };
    if (filters.propertyId) where.propertyId = filters.propertyId;
    if (filters.externalRef) where.externalRef = filters.externalRef;
    if (filters.adjustmentType) where.adjustmentType = { in: filters.adjustmentType };

    const and: any[] = [];

    // Person filter: find contracts linked to this person
    if (filters.personId) {
      and.push({
        OR: [
          { persons: { some: { personId: filters.personId } } },
          { lessors: { some: { personId: filters.personId } } },
        ],
      });
    }

    // Búsqueda: cada palabra debe estar en el nombre de algún inquilino, locador o garante, o en la dirección.
    const words = searchWords(filters.search);
    for (const word of words) {
      const has = { contains: escapeLike(word), mode: 'insensitive' };
      const personMatches = { OR: [{ firstName: has }, { lastName: has }] };
      and.push({
        OR: [
          { persons: { some: { person: personMatches } } },
          { lessors: { some: { person: personMatches } } },
          { property: { OR: PROPERTY_SEARCH_FIELDS.map((field) => ({ [field]: has })) } },
        ],
      });
    }
    if (and.length > 0) where.AND = and;

    // Date range filters
    if (filters.startDateFrom || filters.startDateTo) {
      where.startDate = {};
      if (filters.startDateFrom) where.startDate.gte = new Date(filters.startDateFrom);
      if (filters.startDateTo) where.startDate.lte = new Date(filters.startDateTo);
    }
    // Fin efectivo: el fin real o prórroga de palabra si lo hay, y si no el pactado.
    // Es el que cuenta el panel de inicio para los contratos por vencer.
    if (filters.endDateFrom || filters.endDateTo) {
      const range: Record<string, Date> = {};
      if (filters.endDateFrom) range.gte = new Date(filters.endDateFrom);
      if (filters.endDateTo) range.lte = new Date(filters.endDateTo);
      and.push({ OR: [{ actualEndDate: null, endDate: range }, { actualEndDate: range }] });
      where.AND = and;
    }

    // Guarantee expiry filter: contracts with guarantees expiring within N days
    if (filters.guaranteeExpiringWithinDays) {
      const thresholdDate = new Date();
      thresholdDate.setDate(thresholdDate.getDate() + filters.guaranteeExpiringWithinDays);
      where.guarantees = {
        some: {
          endDate: { lte: thresholdDate },
          status: 'Vigente',
        },
      };
    }

    const skip = (filters.page - 1) * filters.limit;

    const [items, total] = await Promise.all([
      this.prisma.client.contract.findMany({
        where,
        include: {
          persons: { include: { person: true } },
          lessors: {
            select: { id: true, personId: true, payoutPct: true, validFrom: true, validTo: true, person: { select: LESSOR_PERSON } },
            orderBy: [{ validFrom: 'asc' }, { payoutPct: 'desc' }, { id: 'asc' }],
          },
          guarantees: true,
          property: true,
        },
        orderBy: [{ [filters.sortBy]: filters.sortOrder }, { id: 'asc' }],
        skip,
        take: filters.limit,
      }),
      this.prisma.client.contract.count({ where }),
    ]);

    return {
      items,
      total,
      page: filters.page,
      limit: filters.limit,
      totalPages: Math.ceil(total / filters.limit),
    };
  }

  // ─── Detail ─────────────────────────────────────────

  async findOne(id: string) {
    const contract = await this.prisma.client.contract.findFirst({
      where: { id },
      include: {
        persons: { include: { person: true } },
        lessors: {
          include: { person: true, payee: true, bankAccount: true },
          orderBy: [{ validFrom: 'asc' }, { payoutPct: 'desc' }, { id: 'asc' }],
        },
        guarantees: true,
        adjustments: { orderBy: { periodNumber: 'asc' } },
        schedules: { orderBy: { periodNumber: 'asc' } },
        property: true,
      },
    });

    if (!contract) {
      throw new NotFoundException({
        error: 'CONTRACT_NOT_FOUND',
        message: 'Contract not found',
      });
    }

    const apoderados = await getApoderadosAt(this.prisma.client, contract, new Date());
    return { ...contract, apoderados, settlementsAfterEnd: await this.settlementsAfterEnd(contract) };
  }

  /**
   * Borradores o revisiones de meses posteriores al fin de un contrato cerrado: no se pueden aprobar y la ficha los
   * muestra con la acción para anularlos. Pasa con contratos rescindidos antes de que la rescisión fijara el fin real.
   */
  private async settlementsAfterEnd(contract: any): Promise<Array<{ id: string; period: Date; status: string; total: unknown }>> {
    const end = closedBillingEnd(contract);
    if (!end) return [];
    return this.prisma.client.liquidacion.findMany({
      where: { contractId: contract.id, status: { in: EDITABLE_SETTLEMENT as any }, period: { gt: monthStart(end) } },
      select: { id: true, period: true, status: true, total: true },
      orderBy: { period: 'asc' },
    });
  }

  // ─── Create ─────────────────────────────────────────

  async create(data: unknown) {
    const { closePrevious: rawClose, ...rest } = (data ?? {}) as Record<string, unknown>;
    const validated: any = parseOrThrow(CreateContractSchema, rest, 'Invalid contract data');
    const close = this.parseClosePrevious(rawClose);
    if (close && validated.status !== ContractStatus.Activo) {
      throw new BadRequestException({
        error: 'CLOSE_PREVIOUS_ONLY_ACTIVE',
        message: 'closePrevious only applies when the contract is created active (or when it is activated)',
      });
    }

    const tenantId = this.tenantContext.getTenantId()!;

    // Validate property exists (también entre lo eliminado: el error claro, PROPERTY_INACTIVE,
    // lo da assertPropertyActive más abajo).
    const property = await this.prisma.client.property.findFirst({
      where: { id: validated.propertyId, ...includeDeleted() },
    });
    if (!property) {
      throw new BadRequestException({
        error: 'PROPERTY_NOT_FOUND',
        message: `Property ${validated.propertyId} not found`,
      });
    }

    // Los propietarios que vienen en `persons` son locadores: no hacen falta
    // en `ContractPerson`, y no necesitan tener el rol para firmar (se les pone).
    const ownerEntries = validated.persons.filter(
      (cp: { role: string }) => cp.role === PersonRole.Propietario,
    );
    const otherEntries = validated.persons.filter(
      (cp: { role: string }) => cp.role !== PersonRole.Propietario,
    );
    const startDate = new Date(validated.startDate);
    const lessorRows: Array<{
      personId: string;
      capacity: string;
      payoutPct: string;
      payeePersonId: string | null;
      bankAccountId: string | null;
      validFrom: Date;
      validTo: Date | null;
      needsReview: boolean;
    }> =
      validated.lessors.length > 0
        ? validated.lessors.map((l: any) => ({
            personId: l.personId,
            capacity: l.capacity,
            payoutPct: l.payoutPct,
            payeePersonId: l.payeePersonId ?? null,
            bankAccountId: l.bankAccountId ?? null,
            validFrom: l.validFrom ? new Date(l.validFrom) : startDate,
            validTo: l.validTo ? new Date(l.validTo) : null,
            needsReview: false,
          }))
        : (() => {
            const shares = splitEqualPct(Math.max(ownerEntries.length, 1));
            return ownerEntries.map((cp: { personId: string }, i: number) => ({
              personId: cp.personId,
              capacity: 'Propietario',
              payoutPct: shares[i],
              payeePersonId: null,
              bankAccountId: null,
              validFrom: startDate,
              validTo: null,
              needsReview: ownerEntries.length > 1,
            }));
          })();

    // Validate persons exist and have correct roles
    for (const cp of otherEntries) {
      const person = await this.prisma.client.person.findFirst({
        where: { id: cp.personId, ...includeDeleted() },
        include: { roles: true },
      });

      if (!person) {
        throw new BadRequestException({
          error: 'PERSON_NOT_FOUND',
          message: `Person ${cp.personId} not found`,
        });
      }

      const hasRole = person.roles.some(
        (r: any) => r.role === cp.role,
      );
      if (!hasRole) {
        throw new BadRequestException({
          error: 'INVALID_PERSON_ROLE', params: { role: cp.role },
          message: `Person ${cp.personId} does not have ${cp.role} role assignment`,
        });
      }
    }

    // Valores por defecto de la inmobiliaria: de ahí parten las reglas del contrato.
    const defaults = await this.operationalDefaults.get(tenantId);

    // Generate adjustment schedule entries
    const scheduleEntries = this.generateScheduleEntries(
      new Date(validated.startDate),
      new Date(validated.endDate),
      validated.adjustmentPeriod as AdjustmentPeriod,
    );

    // Create contract + nested persons + guarantees + schedules in a transaction
    let closedPreviousId: string | null = null;
    const contract = await this.prisma.client.$transaction(async (tx: any) => {
      // Ni la propiedad ni las personas del contrato pueden estar eliminadas. Dentro de la
      // transacción, con las filas bloqueadas: una baja simultánea espera o falla.
      if (validated.status === ContractStatus.Activo) {
        // Orden de bloqueos: el contrato anterior que se cierra (si lo hay) → propiedad.
        if (close) await lockContract(tx, tenantId, close.contractId);
        await this.lockRentalProperty(tx, validated.propertyId, validated.contractType);
      }
      await assertPropertyActive(tx, validated.propertyId);
      // Dentro de la transacción: la cuenta de cobro elegida queda tomada y no se puede quitar a la vez.
      for (const row of lessorRows) {
        await assertLessorRefs(tx, row, { propertyId: validated.propertyId, at: row.validFrom });
      }
      await assertPersonsActive(tx, [
        ...otherEntries.map((cp: { personId: string }) => cp.personId),
        ...lessorRows.flatMap((row) => [row.personId, row.payeePersonId]),
      ]);
      const created = await tx.contract.create({
        data: {
          tenantId,
          propertyId: validated.propertyId,
          contractType: validated.contractType,
          status: validated.status,
          startDate: new Date(validated.startDate),
          endDate: new Date(validated.endDate),
          rentAmount: validated.rentAmount,
          rentCurrency: validated.rentCurrency,
          depositAmount: validated.depositAmount ?? null,
          depositCurrency: validated.depositCurrency ?? null,
          adjustmentType: validated.adjustmentType,
          adjustmentPeriod: validated.adjustmentPeriod,
          customAdjustmentPct: validated.customAdjustmentPct ?? null,
          notes: validated.notes ?? null,
          externalRef: validated.externalRef ?? null,
        },
      });

      // Período original y primera versión de las reglas: el contrato nunca
      // queda sin ellas (defecto -> contrato).
      await tx.contractPeriod.create({
        data: {
          tenantId,
          contractId: created.id,
          seq: 1,
          kind: ContractPeriodKind.Original,
          startDate: new Date(validated.startDate),
          endDate: new Date(validated.endDate),
          initialRent: validated.rentAmount,
        },
      });
      await tx.contractTermsVersion.create({
        data: {
          tenantId,
          contractId: created.id,
          validFrom: new Date(validated.startDate),
          adjustmentType: validated.adjustmentType,
          adjustmentPeriod: validated.adjustmentPeriod,
          adjustmentBase: AdjustmentBase.Vigente,
          indexLagMonths: defaults.ipcLagMonths,
          customPct: validated.customAdjustmentPct ?? null,
          dueDay: defaults.dueDay,
          paymentFlow: PaymentFlow.Partido,
          // Convenciones de liquidación: las pactadas en el alta o, si no, las de la inmobiliaria.
          prorationMode: validated.liquidationRules?.prorationMode ?? defaults.prorationMode,
          midMonthAdjustmentMode:
            validated.liquidationRules?.midMonthAdjustmentMode ?? defaults.midMonthAdjustmentMode,
          firstDueMode: validated.liquidationRules?.firstDueMode ?? defaults.firstDueMode,
          fixedDiscountProration:
            validated.liquidationRules?.fixedDiscountProration ?? defaults.fixedDiscountProration,
          // Ajuste aplicado después de emitir el mes: el pactado o el de la inmobiliaria (DEF-134).
          lateAdjustmentBilling:
            validated.liquidationRules?.lateAdjustmentBilling ?? defaults.lateAdjustmentBilling,
          // Anticipo del centro de carga: umbral propio (null = el de la inmobiliaria) y su base.
          upfrontThresholdFees: validated.liquidationRules?.upfrontThresholdFees ?? null,
          upfrontBasis: validated.liquidationRules?.upfrontBasis ?? defaults.upfrontBasis,
          // Períodos de ajuste salteados al importar: la convención pactada o la de la inmobiliaria.
          skippedAdjustmentsMode:
            validated.liquidationRules?.skippedAdjustmentsMode ?? defaults.skippedAdjustmentsMode,
          // Qué debe el locador que cobra directamente: null = el de la inmobiliaria.
          lessorDirectOwes: validated.liquidationRules?.lessorDirectOwes ?? null,
          // Reparaciones: límite propio sin consultar al locador (null = el de la inmobiliaria).
          repairPreauthLimitAmount: validated.liquidationRules?.repairPreauthLimitAmount ?? null,
          repairPreauthLimitCurrency: validated.liquidationRules?.repairPreauthLimitAmount
            ? (validated.liquidationRules?.repairPreauthLimitCurrency ?? 'ARS')
            : null,
        },
      });

      // Depósito declarado en el alta: nace pendiente, en una cuota al inicio, con la
      // regla habitual (pesos actualizado en pesos, la misma moneda en los demás).
      if (validated.depositAmount && Number(validated.depositAmount) > 0) {
        const depositCurrency = validated.depositCurrency ?? validated.rentCurrency;
        const heldBy = defaults.deposits.defaultHeldBy;
        const deposit = await tx.contractDeposit.create({
          data: {
            tenantId,
            contractId: created.id,
            amount: validated.depositAmount,
            currency: depositCurrency,
            heldBy,
            heldByPersonId: heldBy === DepositHolder.Locador ? (lessorRows[0]?.personId ?? null) : null,
            refundRule:
              depositCurrency === Currency.ARS ? DepositRefundRule.PesosActualizado : DepositRefundRule.MismaMoneda,
            refundDueDays: defaults.deposits.refundDueDays,
          },
        });
        await tx.contractDepositInstallment.create({
          data: {
            tenantId,
            depositId: deposit.id,
            number: 1,
            dueDate: new Date(validated.startDate),
            amount: validated.depositAmount,
          },
        });
      }

      // Create contract persons (inquilino, garante...) and lessors
      for (const cp of otherEntries) {
        await tx.contractPerson.create({
          data: {
            tenantId,
            contractId: created.id,
            personId: cp.personId,
            role: cp.role,
          },
        });
      }
      for (const row of lessorRows) {
        await tx.contractLessor.create({
          data: { tenantId, contractId: created.id, ...row },
        });
        await ensureRole(tx, row.personId, PersonRole.Propietario);
      }

      // Create guarantees
      for (const g of validated.guarantees) {
        await tx.contractGuarantee.create({
          data: {
            tenantId,
            contractId: created.id,
            type: g.type,
            status: g.status,
            description: g.description ?? null,
            amount: g.amount ?? null,
            currency: g.currency ?? null,
            issuer: g.issuer ?? null,
            policyNumber: g.policyNumber ?? null,
            startDate: g.startDate ? new Date(g.startDate) : null,
            endDate: g.endDate ? new Date(g.endDate) : null,
          },
        });
      }

      // Create adjustment schedule entries
      for (const entry of scheduleEntries) {
        await tx.adjustmentSchedule.create({
          data: {
            tenantId,
            contractId: created.id,
            nextAdjustmentDate: entry.date,
            periodNumber: entry.periodNumber,
            status: ScheduleStatus.Pending,
          },
        });
      }

      // Crear un contrato ya activo es crearlo y activarlo: pasa por las mismas
      // reglas y ocupa la propiedad. Si algo falla, no queda nada creado.
      if (validated.status === ContractStatus.Activo) {
        const candidate: ActivationCandidate = {
          id: created.id,
          propertyId: validated.propertyId,
          contractType: validated.contractType,
          startDate: new Date(validated.startDate),
          endDate: new Date(validated.endDate),
          roles: otherEntries.map((p: { role: string }) => p.role),
        };
        closedPreviousId = await this.activateOverPrevious(tx, tenantId, candidate, close);
        await this.occupyProperty(tx, tenantId, candidate);
      }

      return created;
      // El mismo tiempo y la misma conversión de errores de bloqueo que «Registrar entrega»: con `closePrevious` la
      // transacción también registra la entrega del anterior.
    }, { timeout: 30_000 })
      .catch((err: unknown) => rethrowExternalRefConflict(err, 'contract'))
      .catch(rethrowLockContention);
    if (closedPreviousId) this.summarizeClosure(tenantId, closedPreviousId);

    // Fetch full contract with relations
    const full = await this.findOne(contract.id);

    this.logger.log('Created contract', {
      contractId: contract.id,
      tenantId,
      adjustmentType: validated.adjustmentType,
      personsCount: validated.persons.length,
      lessorsCount: lessorRows.length,
      guaranteesCount: validated.guarantees.length,
      schedulesCount: scheduleEntries.length,
    });

    return full;
  }

  // ─── Update ─────────────────────────────────────────

  async update(id: string, data: unknown) {
    const validated: any = parseOrThrow(UpdateContractSchema, data, 'Invalid contract data');
    const tenantId = this.tenantContext.getTenantId()!;

    // Todo ocurre bajo el bloqueo de la fila del contrato: otra edición, la activación o quitar
    // una parte esperan, y el estado que se valida es el mismo sobre el que se escribe.
    const { justClosed } = await this.prisma.client
      .$transaction(
        async (tx: any) => {
          const existing = await lockContract(tx, tenantId, id);
          if (!existing) {
            throw new NotFoundException({ error: 'CONTRACT_NOT_FOUND', message: 'Contract not found' });
          }
          return this.applyUpdate(tx, existing, validated, tenantId);
        },
        { timeout: 30_000 },
      )
      .catch((err: unknown) => {
        // Primero la contención (se responde 409 para reintentar); lo demás, a la conversión de la referencia externa.
        if (isLockContention(err)) rethrowLockContention(err);
        return rethrowExternalRefConflict(err, 'contract');
      });

    if (justClosed) {
      this.summarizeClosure(tenantId, id);
    }

    return this.findOne(id);
  }

  private async applyUpdate(tx: any, existing: any, validated: any, tenantId: string) {
    const id: string = existing.id;
    const status: string = existing.status;
    const draft = status === ContractStatus.Borrador;
    const active = status === ContractStatus.Activo;
    const liquidationRules = validated.liquidationRules;
    const changed = changedFieldsOf(validated, existing);

    // El PATCH solo archiva: rescindir es `terminate`, Renovado lo fija la renovación, Vencido no tiene cierre manual
    // y activar tiene su ruta. El resto de los campos sigue la tabla por estado.
    const statusChanges = changed.includes('status');
    if (statusChanges) {
      if (validated.status === ContractStatus.Activo) {
        throw new BadRequestException({
          error: 'ACTIVATION_REQUIRED',
          message: 'Use POST /contracts/:id/activate to activate a contract',
        });
      }
      if (validated.status === ContractStatus.Rescindido) {
        throw new ConflictException({
          error: 'USE_TERMINATE',
          message: 'Use POST /contracts/:id/terminate to terminate a contract',
        });
      }
      if (validated.status !== ContractStatus.Archivado) {
        throw new ConflictException({
          error: 'STATUS_CHANGE_NOT_ALLOWED',
          message: 'A PATCH only moves a contract to Archivado: renewal and expiry set the other states',
        });
      }
      this.assertTransition(status, validated.status);
    }
    assertFieldsEditable(
      status,
      changed.filter((f) => f !== 'status'),
    );

    // Las reglas de ajuste de un contrato con convenios cambian por convenio: pisar las columnas
    // dejaría la historia de versiones desactualizada.
    if (this.touchesAdjustmentRules(validated, existing) || changed.includes('liquidationRules')) {
      const versions = await tx.contractTermsVersion.count({ where: { contractId: id } });
      if (versions > 1) {
        throw new ConflictException({
          error: 'RULES_CHANGE_REQUIRES_AGREEMENT',
          message: 'This contract has rule versions: change the rules with an agreement',
        });
      }
    }

    const newStart = validated.startDate ? new Date(validated.startDate) : existing.startDate;
    const newEnd = validated.endDate ? new Date(validated.endDate) : existing.endDate;
    if (newEnd.getTime() <= newStart.getTime()) {
      throw new BadRequestException({ error: 'VALIDATION_ERROR', message: 'endDate must be after startDate' });
    }

    // El porcentaje es obligatorio para porcentaje fijo y personalizado, no solo en la pantalla.
    if (changed.some((f) => ['adjustmentType', 'customAdjustmentPct'].includes(f))) {
      const type = validated.adjustmentType ?? existing.adjustmentType;
      const pct =
        validated.customAdjustmentPct !== undefined ? validated.customAdjustmentPct : existing.customAdjustmentPct;
      if (
        [AdjustmentType.FixedPercent, AdjustmentType.Custom].includes(type) &&
        (pct === null || pct === undefined || !(Number(pct) > 0))
      ) {
        throw new BadRequestException({
          error: 'VALIDATION_ERROR',
          message: 'customAdjustmentPct is required when adjustmentType is FixedPercent or Custom',
        });
      }
    }

    const propertyChanged = changed.includes('propertyId');
    const currencyChanged = changed.includes('rentCurrency');
    const startChanged = changed.includes('startDate');
    const endChanged = changed.includes('endDate');

    if (propertyChanged) {
      const property = await tx.property.findFirst({ where: { id: validated.propertyId, ...includeDeleted() } });
      if (!property) {
        throw new BadRequestException({
          error: 'PROPERTY_NOT_FOUND',
          message: `Property ${validated.propertyId} not found`,
        });
      }
      await assertPropertyActive(tx, validated.propertyId);
      await this.assertNoForeignChargeRules(tx, id, validated.propertyId);
    }
    if (propertyChanged || currencyChanged) {
      await this.assertNoMovements(tx, id, [...(propertyChanged ? ['propertyId'] : []), ...(currencyChanged ? ['rentCurrency'] : [])]);
    }
    // Los honorarios sobre el total del contrato dependen del alquiler y del plazo: con honorarios cargados no se
    // cambian (no se recalculan solos); hay que quitarlos o corregirlos antes.
    const feeFields = ['rentAmount', 'startDate', 'endDate'].filter((f) => changed.includes(f));
    if (draft && feeFields.length > 0) await this.assertNoFees(tx, id, feeFields);
    if (draft && startChanged) {
      // Una regla de cargos que arrancaba con el contrato no puede pasar a un inicio donde el mismo servicio ya tiene otra.
      const moving = await tx.contractChargeRule.findMany({
        where: { contractId: id, validFrom: existing.startDate },
        select: { serviceId: true },
      });
      if (moving.length > 0) {
        const clashRule = await tx.contractChargeRule.findFirst({
          where: { contractId: id, validFrom: newStart, serviceId: { in: moving.map((r: { serviceId: string }) => r.serviceId) } },
          select: { id: true },
        });
        if (clashRule) {
          throw new ConflictException({
            error: 'CHARGE_RULE_EXISTS',
            message: 'A charge rule of the same service already starts on the new start date',
          });
        }
      }
      // Otra versión de reglas con ese inicio chocaría con la clave única de las versiones.
      const clash = await tx.contractTermsVersion.findFirst({
        where: { contractId: id, validFrom: newStart, NOT: { validFrom: existing.startDate } },
        select: { id: true },
      });
      if (clash) {
        throw new ConflictException({
          error: 'TERMS_VERSION_EXISTS',
          message: 'Another rule version already starts on that date: change it with an agreement first',
        });
      }
    }

    // Fin efectivo con los cambios pedidos (la prórroga de palabra no se toca por PATCH).
    const oldEffectiveEnd = getEffectiveEndDate(existing);
    const newEffectiveEnd = getEffectiveEndDate({ endDate: newEnd, actualEndDate: existing.actualEndDate });
    const effectiveEndChanged = newEffectiveEnd.getTime() !== oldEffectiveEnd.getTime();
    if (active && endChanged && newEnd.getTime() < existing.endDate.getTime()) {
      await this.assertEndNotBeforeBilling(tx, id, newEnd);
    }

    // Extender un contrato activo no puede pisar a otro alquiler activo.
    if (active && endChanged && newEffectiveEnd.getTime() > oldEffectiveEnd.getTime() && occupiesRentalOperation(existing.contractType)) {
      // Orden de bloqueos: contrato (ya tomado) → propiedad → control de superposición.
      await this.lockRentalProperty(tx, existing.propertyId, existing.contractType);
      // Solo los días que agrega: los que ya ocupaba se controlaron antes (un par de antes que comparte un día no se
      // bloquea al extender el segundo).
      await this.assertNoOverlap(tx, {
        id,
        propertyId: existing.propertyId,
        contractType: existing.contractType,
        startDate: nextDay(lastAgreedDay(existing.endDate, existing.actualEndDate)),
        endDate: newEnd,
        actualEndDate: existing.actualEndDate,
      });
    }

    // Se escribe solo lo que cambió y que el estado deja tocar.
    const data: Record<string, unknown> = dataToWrite(validated, changed);
    // La moneda del depósito acompaña a la del alquiler solo si coincidían.
    if (draft && currencyChanged && existing.depositCurrency === existing.rentCurrency) {
      data.depositCurrency = validated.rentCurrency;
    }
    // Archivar cierra el contrato: queda inactivo y con su fecha de cierre.
    const archiving = statusChanges;
    // Archivar un borrador no es cerrar una gestión: no hay nada que resumir.
    const justClosed = archiving && !isClosedStatus(status) && !draft;
    if (archiving) {
      data.isActive = false;
      if (!existing.closedAt) data.closedAt = new Date();
    }
    if (Object.keys(data).length > 0) await tx.contract.update({ where: { id }, data });

    const derived: string[] = [];
    await this.syncRulesAfterUpdate(tx, existing, validated);
    if (draft) {
      derived.push(...(await this.syncDraftAfterUpdate(tx, existing, validated, newStart)));
      if (liquidationRules && Object.keys(liquidationRules).length > 0) {
        // Las convenciones de liquidación de un borrador se corrigen en su versión inicial.
        await tx.contractTermsVersion.updateMany({ where: { contractId: id }, data: liquidationRules });
        derived.push('liquidationRules');
      }
    }
    if (archiving) {
      await tx.adjustmentSchedule.updateMany({
        where: { contractId: id, status: ScheduleStatus.Pending },
        data: { status: ScheduleStatus.Skipped },
      });
      await this.closeOpenFollowUps(tx, id);
      derived.push('schedule', 'followUp');
    }

    // Cronograma y seguimiento: nunca en un contrato cerrado, y siempre en la misma transacción.
    const rebuild =
      !archiving &&
      !isClosedStatus(status) &&
      (effectiveEndChanged || startChanged || changed.includes('adjustmentPeriod'));
    if (rebuild) {
      if (newEffectiveEnd.getTime() < oldEffectiveEnd.getTime() && !draft) {
        await this.dropAdjustmentsBeyond(tx, id, newEffectiveEnd);
        derived.push('adjustments');
      }
      await this.rebuildPendingSchedule(id, tx);
      derived.push('schedule');
    }
    if (active && effectiveEndChanged) {
      if (await this.moveOpenFollowUps(tx, id, newEffectiveEnd)) derived.push('followUp');
    }

    const pick = (source: any) =>
      Object.fromEntries(
        changed
          .filter((field) => field !== 'liquidationRules')
          .map((field) => [field, source[field] ?? null]),
      );
    await this.audit.record(tx, {
      action: 'UPDATE',
      entity: 'Contract',
      entityId: id,
      before: auditJson(pick(existing)),
      after: auditJson({ ...pick(validated), ...(liquidationRules ? { liquidationRules } : {}) }),
      metadata: { operation: 'contract.update', derived },
    });

    this.logger.log('Updated contract', { contractId: id, tenantId, fieldsUpdated: changed, derived });
    return { justClosed };
  }

  /** El borrador no puede quedar con reglas de cargos de servicios de otra propiedad. */
  private async assertNoForeignChargeRules(tx: any, contractId: string, propertyId: string): Promise<void> {
    const foreign = await tx.contractChargeRule.findMany({
      where: { contractId, service: { propertyId: { not: propertyId } } },
      select: { id: true, service: { select: { serviceType: true, propertyId: true } } },
    });
    if (foreign.length > 0) {
      throw new ConflictException({
        error: 'CONTRACT_HAS_CHARGE_RULES',
        message: 'Remove the charge rules of the services of the current property before changing it',
        rules: foreign.map((r: any) => ({ id: r.id, serviceType: r.service.serviceType })),
      });
    }
  }

  /** Con honorarios cargados no se cambia lo que los honorarios calculan (alquiler, inicio, fin). */
  private async assertNoFees(tx: any, contractId: string, fields: string[]): Promise<void> {
    const fees = await tx.fee.count({ where: { contractId } });
    if (fees > 0) {
      throw new ConflictException({
        error: 'CONTRACT_HAS_MOVEMENTS',
        message: 'The draft already has fees calculated on the contract: remove them before changing the rent or the term',
        fields,
        movements: { fees },
      });
    }
  }

  /** Propiedad y moneda no se mueven si el borrador ya tiene honorarios, cuotas de depósito cobradas o cargos. */
  private async assertNoMovements(tx: any, contractId: string, fields: string[]): Promise<void> {
    const [fees, installments, charges] = await Promise.all([
      tx.fee.count({ where: { contractId } }),
      tx.contractDepositInstallment.count({ where: { deposit: { contractId }, paidAt: { not: null } } }),
      tx.pendingCharge.count({ where: { contractId } }),
    ]);
    if (fees + installments + charges > 0) {
      throw new ConflictException({
        error: 'CONTRACT_HAS_MOVEMENTS',
        message: 'The draft already has fees, collected deposit installments or charges',
        fields,
        movements: { fees, collectedDepositInstallments: installments, charges },
      });
    }
  }

  /**
   * El fin pactado de un contrato en curso no baja de hoy, ni del fin del último período
   * liquidado, ni de un ajuste ya calculado: adelantarlo más allá se hace rescindiendo.
   */
  private async assertEndNotBeforeBilling(tx: any, contractId: string, newEnd: Date): Promise<void> {
    const [lastBilled, lastAdjustment] = await Promise.all([
      tx.liquidacion.findFirst({
        where: { contractId, status: { notIn: ['Borrador', 'Anulada'] } },
        orderBy: { period: 'desc' },
        select: { period: true },
      }),
      tx.contractAdjustment.findFirst({
        where: { contractId },
        orderBy: { adjustmentDate: 'desc' },
        select: { adjustmentDate: true },
      }),
    ]);
    // Una liquidación en borrador del mes siguiente al fin nuevo queda lista para emitirse: se borra antes.
    const later = await tx.liquidacion.findMany({
      where: { contractId, status: 'Borrador', period: { gt: newEnd } },
      select: { id: true, period: true },
      orderBy: { period: 'asc' },
    });
    if (later.length > 0) {
      throw new ConflictException({
        error: 'CONTRACT_HAS_DRAFT_SETTLEMENTS',
        message: 'There are draft settlements after the new end date: delete them first',
        settlements: later.map((l: { id: string; period: Date }) => ({ id: l.id, period: l.period })),
      });
    }
    const candidates: Date[] = [todayInAR()];
    if (lastBilled) {
      const p = new Date(lastBilled.period);
      candidates.push(new Date(Date.UTC(p.getUTCFullYear(), p.getUTCMonth() + 1, 0)));
    }
    if (lastAdjustment) candidates.push(new Date(lastAdjustment.adjustmentDate));
    const floor = new Date(Math.max(...candidates.map((d) => d.getTime())));
    if (newEnd.getTime() < floor.getTime()) {
      throw new ConflictException({
        error: 'END_DATE_TOO_EARLY', params: { minimumDate: floor.toISOString().slice(0, 10) },
        message: `The agreed end cannot be earlier than ${floor.toISOString().slice(0, 10)} (today, the last settled period or the last adjustment); to end the contract earlier, terminate it`,
        minimum: floor.toISOString().slice(0, 10),
      });
    }
  }

  /** Quita los ajustes calculados sin aplicar y los cronogramas calculados que quedan fuera del nuevo plazo. */
  async dropAdjustmentsBeyond(tx: any, contractId: string, end: Date): Promise<void> {
    await tx.contractAdjustment.deleteMany({
      where: { contractId, appliedAt: null, adjustmentDate: { gt: end } },
    });
    await tx.adjustmentSchedule.deleteMany({
      where: { contractId, status: ScheduleStatus.Calculated, nextAdjustmentDate: { gt: end } },
    });
  }

  /** Cierra los seguimientos abiertos sin resultado (el contrato ya no sigue). */
  private async closeOpenFollowUps(tx: any, contractId: string): Promise<void> {
    await tx.contractFollowUp.updateMany({
      where: { contractId, status: 'Abierto' },
      data: { status: 'Cerrado', outcome: 'Pendiente', closedAt: new Date() },
    });
  }

  /** Los seguimientos abiertos (de renovación o de devolución) siguen al fin efectivo nuevo: no se abre otro. */
  async moveOpenFollowUps(tx: any, contractId: string, to: Date): Promise<boolean> {
    const day = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    const open = await tx.contractFollowUp.findMany({ where: { contractId, status: 'Abierto' } });
    let moved = false;
    for (const row of open) {
      const taken = await tx.contractFollowUp.findFirst({
        where: { contractId, kind: row.kind, dueDate: day(to), NOT: { id: row.id } },
        select: { id: true },
      });
      if (taken || day(row.dueDate).getTime() === day(to).getTime()) continue;
      await tx.contractFollowUp.update({ where: { id: row.id }, data: { dueDate: day(to) } });
      moved = true;
    }
    return moved;
  }

  /**
   * Mantiene a la par del borrador lo que se creó junto con él y depende de su inicio, su
   * alquiler, su moneda o su propiedad. Devuelve qué piezas tocó, para la auditoría.
   */
  private async syncDraftAfterUpdate(tx: any, existing: any, validated: any, newStart: Date): Promise<string[]> {
    const touched: string[] = [];
    const id: string = existing.id;
    const startChanged = newStart.getTime() !== existing.startDate.getTime();
    if (startChanged) {
      await tx.contractPeriod.updateMany({ where: { contractId: id, seq: 1 }, data: { startDate: newStart } });
      await tx.contractTermsVersion.updateMany({
        where: { contractId: id, validFrom: existing.startDate },
        data: { validFrom: newStart },
      });
      await tx.contractLessor.updateMany({
        where: { contractId: id, validFrom: existing.startDate },
        data: { validFrom: newStart },
      });
      // Las reglas de cargos que arrancaban con el contrato siguen al inicio nuevo.
      await tx.contractChargeRule.updateMany({
        where: { contractId: id, validFrom: existing.startDate },
        data: { validFrom: newStart },
      });
      touched.push('period', 'terms', 'lessors', 'chargeRules');
      // Las cuotas del depósito que conservan su fecha derivada (inicio + n-1 meses) la siguen; las pactadas a mano, no.
      const installments = await tx.contractDepositInstallment.findMany({
        where: { deposit: { contractId: id }, paidAt: null },
      });
      for (const row of installments) {
        const derived = addMonthsClamped(existing.startDate, row.number - 1);
        if (new Date(row.dueDate).getTime() === derived.getTime()) {
          await tx.contractDepositInstallment.update({
            where: { id: row.id },
            data: { dueDate: addMonthsClamped(newStart, row.number - 1) },
          });
          if (!touched.includes('deposit')) touched.push('deposit');
        }
      }
    }
    if (validated.rentAmount !== undefined && !new Decimal(validated.rentAmount).equals(existing.rentAmount.toString())) {
      await tx.contractPeriod.updateMany({ where: { contractId: id, seq: 1 }, data: { initialRent: validated.rentAmount } });
      if (!touched.includes('period')) touched.push('period');
    }
    if (validated.rentCurrency !== undefined && validated.rentCurrency !== existing.rentCurrency) {
      // El depósito y la comisión acompañan la moneda nueva solo si estaban en la anterior: uno pactado
      // aparte (un depósito en dólares con alquiler en pesos) no se renombra sin convertir.
      const deposit = await tx.contractDeposit.findFirst({ where: { contractId: id } });
      if (deposit && deposit.currency === existing.rentCurrency) {
        await tx.contractDeposit.update({
          where: { id: deposit.id },
          data: {
            currency: validated.rentCurrency,
            refundRule:
              validated.rentCurrency === Currency.ARS
                ? DepositRefundRule.PesosActualizado
                : DepositRefundRule.MismaMoneda,
          },
        });
        touched.push('deposit');
      }
      const commission = await tx.contractCommission.updateMany({
        where: { contractId: id, currency: existing.rentCurrency },
        data: { currency: validated.rentCurrency },
      });
      if (commission.count > 0) touched.push('commission');
    }
    const propertyId = validated.propertyId ?? existing.propertyId;
    if (startChanged || propertyId !== existing.propertyId) {
      const lessors = await tx.contractLessor.findMany({ where: { contractId: id } });
      for (const row of lessors) {
        await assertLessorRefs(tx, row, {
          contractId: id,
          propertyId,
          at: row.validFrom,
          savedBankAccountId: row.bankAccountId,
        });
      }
    }
    return touched;
  }

  /**
   * Mantiene período y reglas de acuerdo con la edición directa del borrador: la corrección de
   * un dato actualiza la versión inicial; el fin pactado, el último período.
   */
  private async syncRulesAfterUpdate(tx: any, existing: any, validated: any): Promise<void> {
    const touchesRules = this.touchesAdjustmentRules(validated, existing);
    if (touchesRules && existing.status === ContractStatus.Borrador) {
      await tx.contractTermsVersion.updateMany({
        where: { contractId: existing.id },
        data: {
          ...(validated.adjustmentType !== undefined && { adjustmentType: validated.adjustmentType }),
          ...(validated.adjustmentPeriod !== undefined && { adjustmentPeriod: validated.adjustmentPeriod }),
          ...(validated.customAdjustmentPct !== undefined && { customPct: validated.customAdjustmentPct ?? null }),
        },
      });
    }
    if (validated.endDate) {
      const last = await tx.contractPeriod.findFirst({
        where: { contractId: existing.id },
        orderBy: { seq: 'desc' },
        select: { id: true },
      });
      if (last) {
        await tx.contractPeriod.update({ where: { id: last.id }, data: { endDate: new Date(validated.endDate) } });
      }
    }
  }

  /** El cambio pide modificar la modalidad de ajuste respecto de lo guardado. */
  private touchesAdjustmentRules(validated: any, existing: any): boolean {
    return (
      (validated.adjustmentType !== undefined && validated.adjustmentType !== existing.adjustmentType) ||
      (validated.adjustmentPeriod !== undefined && validated.adjustmentPeriod !== existing.adjustmentPeriod) ||
      (validated.customAdjustmentPct !== undefined &&
        String(validated.customAdjustmentPct ?? '') !== String(existing.customAdjustmentPct ?? ''))
    );
  }

  /**
   * Rehace los ajustes pendientes del cronograma con la periodicidad y el fin
   * efectivo vigentes del contrato; los ya calculados o aplicados no se tocan.
   */
  async rebuildPendingSchedule(id: string, tx?: any): Promise<void> {
    const db = tx ?? this.prisma.client;
    const tenantId = this.tenantContext.getTenantId()!;
    const contract = await db.contract.findFirst({ where: { id } });
    if (!contract) return;

    await db.adjustmentSchedule.deleteMany({
      where: { contractId: id, status: ScheduleStatus.Pending },
    });

    // Último período ya resuelto: el del cronograma (aplicado, calculado o salteado) o el del
    // historial de ajustes, que en un contrato importado puede seguir después del fin pactado.
    // Los pendientes arrancan después del más reciente, sin repetir períodos ya aplicados.
    const lastScheduled = await db.adjustmentSchedule.findFirst({
      where: { contractId: id, status: { not: ScheduleStatus.Pending } },
      orderBy: { periodNumber: 'desc' },
    });
    const lastAdjustment = await db.contractAdjustment.findFirst({
      where: { contractId: id },
      orderBy: { periodNumber: 'desc' },
    });
    const anchor =
      lastAdjustment && (!lastScheduled || lastAdjustment.periodNumber > lastScheduled.periodNumber)
        ? { date: lastAdjustment.adjustmentDate, periodNumber: lastAdjustment.periodNumber }
        : lastScheduled
          ? { date: lastScheduled.nextAdjustmentDate, periodNumber: lastScheduled.periodNumber }
          : null;

    const newEntries = this.generateScheduleEntriesFrom(
      anchor ? anchor.date : contract.startDate,
      getEffectiveEndDate(contract),
      contract.adjustmentPeriod as AdjustmentPeriod,
      anchor ? anchor.periodNumber + 1 : 1,
    );

    // Un contrato importado sin historial ni períodos aplicados trae el alquiler vigente a la
    // fecha de la importación: lo vencido hasta entonces queda salteado, como al importarlo con
    // fin real (`importedSchedule`), y no se ajusta dos veces (DEF-173).
    const cutoff = lastAdjustment ? null : await this.importedWithoutAppliedPeriods(contract, db);

    for (const entry of newEntries) {
      await db.adjustmentSchedule.create({
        data: {
          tenantId,
          contractId: id,
          nextAdjustmentDate: entry.date,
          periodNumber: entry.periodNumber,
          status:
            cutoff && entry.date.getTime() <= cutoff.getTime() ? ScheduleStatus.Skipped : ScheduleStatus.Pending,
        },
      });
    }
  }

  /** Fecha de la importación del contrato si no tiene ningún período aplicado ni calculado; si no, `null`. */
  private async importedWithoutAppliedPeriods(
    contract: { id: string; externalRef?: string | null; createdAt?: Date },
    db: any = this.prisma.client,
  ): Promise<Date | null> {
    if (!contract.externalRef || !contract.createdAt) return null;
    const resolved = await db.adjustmentSchedule.findFirst({
      where: { contractId: contract.id, status: { in: [ScheduleStatus.Applied, ScheduleStatus.Calculated] } },
    });
    return resolved ? null : contract.createdAt;
  }

  // ─── Activate ───────────────────────────────────────

  /**
   * Borrador → Activo. Valida que el contrato esté completo y no choque con
   * otro alquiler activo de la misma propiedad, y en la misma transacción
   * deja la operación de alquiler de la propiedad en Alquilado.
   */
  async activate(id: string, data: unknown = {}) {
    const tenantId = this.tenantContext.getTenantId()!;
    const close = this.parseClosePrevious((data as { closePrevious?: unknown } | null)?.closePrevious);
    let closedPreviousId: string | null = null;

    // Bajo el bloqueo del contrato: una edición o quitar al inquilino a la vez esperan, y lo que se
    // valida (propiedad, fechas, partes) es lo que queda activo.
    const existing = await this.prisma.client.$transaction(
      async (tx: any) => {
        const locked = await lockContract(tx, tenantId, id, { persons: true });
        if (!locked) {
          throw new NotFoundException({ error: 'CONTRACT_NOT_FOUND', message: 'Contract not found' });
        }
        // Un contrato vencido se regulariza con la prórroga de palabra o la renovación, no activándolo.
        if (locked.status === ContractStatus.Vencido) {
          throw new ConflictException({
            error: 'EXPIRED_CONTRACT_NEEDS_EXTENSION_OR_RENEWAL',
            message: 'An expired contract is reactivated by an oral extension or a renewal',
          });
        }
        this.assertTransition(locked.status, ContractStatus.Activo);
        // Defensa: un locador vigente no puede cobrar en una cuenta quitada.
        await assertLessorAccountsAlive(tx, id);
        // Orden de bloqueos: contrato (ya tomado) → contrato anterior que se cierra, si lo hay → propiedad → lecturas
        // FOR SHARE de personas → liquidación (la del mes de la entrega del anterior).
        if (close) await lockContract(tx, tenantId, close.contractId);
        await this.lockRentalProperty(tx, locked.propertyId, locked.contractType);

        const candidate: ActivationCandidate = {
          id,
          propertyId: locked.propertyId,
          contractType: locked.contractType,
          startDate: locked.startDate,
          endDate: getEffectiveEndDate(locked),
          actualEndDate: locked.actualEndDate,
          roles: (locked.persons ?? []).map((p: { role: string }) => p.role),
        };
        closedPreviousId = await this.activateOverPrevious(tx, tenantId, candidate, close);
        await tx.contract.update({ where: { id }, data: { status: ContractStatus.Activo, isActive: true } });
        await this.occupyProperty(tx, tenantId, candidate);
        return locked;
      },
      { timeout: 30_000 },
    ).catch(rethrowLockContention);
    if (closedPreviousId) this.summarizeClosure(tenantId, closedPreviousId);

    this.logger.log('Activated contract', {
      contractId: id,
      tenantId,
      propertyId: existing.propertyId,
    });

    return this.findOne(id);
  }

  /**
   * Un activo cuyo fin real ya pasó y que tiene en la misma propiedad otro contrato ya vigente que empezó después de ese
   * fin (su final se fijó para cargar el siguiente, o quedó un posterior activo) tiene su final decidido: pasa a
   * Vencido, inactivo y todavía sin fecha de cierre (falta registrar la entrega de las llaves, que lo cierra). Una
   * prórroga vencida sin un posterior ya vigente queda como está (Activa, con todas sus operaciones). No cambia lo que
   * se factura ni lo que ocupa: los dos llegan hasta su fin real.
   *
   * Los ajustes fechados después del fin real se saltean; los de los meses que se facturan (hasta el fin real) no: el
   * barrido de ajustes y el aviso de ajuste pendiente de las liquidaciones solo miran contratos activos, así que el
   * contrato espera Activo a que se calculen (cuando llega el índice) y pasa en una corrida siguiente. Sus seguimientos
   * abiertos se cierran sin resultado, como en la rescisión, y la auditoría guarda cuáles.
   *
   * Lo corre el proceso diario de vencimientos por inmobiliaria (con la inmobiliaria en el contexto); «pasó» y «ya
   * vigente» son contra el día de Buenos Aires. Devuelve cuántos pasaron.
   */
  async expireAtRealEnd(today: Date = todayInAR()): Promise<number> {
    const tenantId = this.tenantContext.getTenantId()!;
    const due: Array<{ id: string }> = await this.prisma.client.contract.findMany({
      where: { status: ContractStatus.Activo, actualEndDate: { lt: today } },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    let expired = 0;
    for (const { id } of due) {
      const done = await this.prisma.client
        .$transaction(
          async (tx: any) => {
            const contract = await lockContract(tx, tenantId, id);
            if (!contract || contract.status !== ContractStatus.Activo || !contract.actualEndDate || contract.actualEndDate.getTime() >= today.getTime()) {
              return false;
            }
            const end: Date = contract.actualEndDate;
            const later = await tx.contract.findFirst({
              where: {
                propertyId: contract.propertyId,
                contractType: contract.contractType,
                id: { not: id },
                status: { in: OCCUPYING_STATUSES },
                startDate: { gt: end, lte: today },
              },
              select: { id: true },
            });
            if (!later) return false;
            // Un ajuste de un mes que se factura todavía sin calcular (o calculado y sin aplicar): espera Activo.
            const billedPending = await tx.adjustmentSchedule.findFirst({
              where: { contractId: id, status: { in: [ScheduleStatus.Pending, ScheduleStatus.Calculated] }, nextAdjustmentDate: { lte: end } },
              select: { id: true },
            });
            if (billedPending) return false;
            const skipped: Array<{ id: string }> = await tx.adjustmentSchedule.findMany({
              where: { contractId: id, status: ScheduleStatus.Pending, nextAdjustmentDate: { gt: end } },
              select: { id: true },
            });
            await tx.contract.update({ where: { id }, data: { status: ContractStatus.Vencido, isActive: false } });
            if (skipped.length > 0) {
              await tx.adjustmentSchedule.updateMany({ where: { id: { in: skipped.map((s) => s.id) } }, data: { status: ScheduleStatus.Skipped } });
            }
            const followUps: Array<{ id: string }> = await tx.contractFollowUp.findMany({
              where: { contractId: id, status: 'Abierto' },
              select: { id: true },
            });
            await this.closeOpenFollowUps(tx, id);
            await this.audit.record(tx, {
              action: 'UPDATE',
              entity: 'Contract',
              entityId: id,
              before: auditJson({ status: contract.status, isActive: contract.isActive }),
              after: auditJson({ status: ContractStatus.Vencido, isActive: false }),
              metadata: {
                operation: 'expired-at-real-end',
                actualEndDate: dayIso(contract.actualEndDate),
                laterContractId: later.id,
                skippedScheduleIds: skipped.map((s) => s.id),
                followUpIds: followUps.map((f) => f.id),
                previous: auditJson({ status: contract.status, isActive: contract.isActive, closedAt: contract.closedAt }),
              },
            });
            return true;
          },
          { timeout: 30_000 },
        )
        .catch(rethrowLockContention);
      if (done) expired += 1;
    }
    if (expired > 0) this.logger.log(`Contracts expired at their real end: tenantId=${tenantId} count=${expired}`);
    return expired;
  }

  /**
   * Vencido → Activo para un contrato que en la práctica sigue corriendo. Solo
   * lo usan la prórroga de palabra y la renovación, dentro de su transacción:
   * valida la transición y que el nuevo fin efectivo no pise a otro alquiler,
   * lo vuelve a poner activo (sin fecha de cierre) y ocupa la propiedad de nuevo.
   */
  async reactivateExpired(
    tx: any,
    contract: { id: string; status: string; propertyId: string; contractType: string; startDate: Date },
    effectiveEnd: Date,
    /** El fin real con el que vuelve a correr (la prórroga); la renovación lo deja en `null`. */
    actualEndDate: Date | null = effectiveEnd,
  ): Promise<void> {
    this.assertTransition(contract.status, ContractStatus.Activo);
    await this.lockRentalProperty(tx, contract.propertyId, contract.contractType);
    // Un contrato vencido no vuelve a correr sobre una propiedad o personas eliminadas. De los
    // locadores cuentan solo los vigentes desde hoy: uno que ya salió (cedió su parte) es
    // historia y puede estar eliminado.
    await assertPropertyActive(tx, contract.propertyId);
    const [parties, lessors] = await Promise.all([
      tx.contractPerson.findMany({ where: { contractId: contract.id }, select: { personId: true } }),
      tx.contractLessor.findMany({
        where: { contractId: contract.id, ...currentLessorWhere(new Date()) },
        select: { personId: true, payeePersonId: true },
      }),
    ]);
    await assertPersonsActive(tx, [
      ...parties.map((p: { personId: string }) => p.personId),
      ...lessors.flatMap((l: { personId: string; payeePersonId: string | null }) => [l.personId, l.payeePersonId]),
    ]);
    // La cuenta de un locador vigente pudo quitarse mientras el contrato estaba cerrado.
    await assertLessorAccountsAlive(tx, contract.id);
    await this.assertNoOverlap(tx, {
      id: contract.id,
      propertyId: contract.propertyId,
      contractType: contract.contractType,
      startDate: contract.startDate,
      endDate: effectiveEnd,
      actualEndDate,
    });
    await tx.contract.update({
      where: { id: contract.id },
      data: { status: ContractStatus.Activo, isActive: true, closedAt: null },
    });
    await this.occupyProperty(tx, this.tenantContext.getTenantId()!, {
      ...contract,
      endDate: effectiveEnd,
      roles: [],
    });
  }

  private assertTransition(from: string, to: string): void {
    assertTransition(contractMachine, from as ContractStatus, to as ContractStatus);
  }

  /**
   * Junta todos los motivos por los que el contrato no puede quedar activo,
   * para que quien lo carga los corrija de una vez en lugar de ir
   * descubriéndolos de a uno.
   */
  private async activationProblems(
    tx: any,
    candidate: ActivationCandidate,
  ): Promise<ActivationProblem[]> {
    const problems: ActivationProblem[] = [];

    const property = await tx.property.findFirst({
      where: { id: candidate.propertyId, ...includeDeleted() },
    });
    if (!property) {
      problems.push({ code: 'PROPERTY_NOT_FOUND' });
    } else if (property.deletedAt) {
      problems.push({ code: 'PROPERTY_INACTIVE' });
    }

    // Los locadores vigentes tienen que sumar exactamente 100 % el día en que
    // empieza el contrato y cada vez que alguien entra o sale.
    const lessors = await tx.contractLessor.findMany({
      where: { contractId: candidate.id },
      select: { payoutPct: true, validFrom: true, validTo: true },
    });
    const invalidDates = findInvalidShareDates(
      lessors,
      candidate.startDate,
      candidate.endDate,
    );
    if (invalidDates.length > 0) {
      problems.push({ code: 'LESSOR_SHARES_INVALID', invalidDates });
    }
    // Si la propiedad tiene titulares cargados, quien cobra el alquiler tiene que ser uno de ellos.
    if (property) {
      const [titulares, lessorPersons] = await Promise.all([
        tx.propertyOwnership.findMany({
          where: { propertyId: candidate.propertyId },
          select: { personId: true, since: true, until: true },
        }),
        tx.contractLessor.findMany({ where: { contractId: candidate.id }, select: { personId: true } }),
      ]);
      const valid = new Set(
        titulares
          .filter(
            (o: { since: Date | null; until: Date | null }) =>
              (!o.since || o.since.getTime() <= candidate.startDate.getTime()) &&
              (!o.until || o.until.getTime() >= candidate.startDate.getTime()),
          )
          .map((o: { personId: string }) => o.personId),
      );
      const outside = [...new Set<string>(lessorPersons.map((l: { personId: string }) => l.personId))].filter(
        (personId) => !valid.has(personId),
      );
      if (titulares.length > 0 && outside.length > 0) {
        problems.push({ code: 'LESSOR_NOT_TITULAR', personIds: outside });
      }
    }
    if (
      requiresInquilino(candidate.contractType) &&
      !candidate.roles.includes(PersonRole.Inquilino)
    ) {
      problems.push({ code: 'MISSING_INQUILINO' });
    }
    if (candidate.id) problems.push(...(await this.deletedPeopleProblems(tx, candidate.id, candidate.startDate)));

    const datesValid =
      candidate.endDate.getTime() > candidate.startDate.getTime();
    if (!datesValid) {
      problems.push({ code: 'INVALID_DATES' });
    }

    if (property && occupiesRentalOperation(candidate.contractType)) {
      if (datesValid) {
        problems.push(...(await this.overlapProblems(tx, candidate)));
      }

      const target = occupationOf(candidate.contractType)!;
      const operation = await tx.propertyOperation.findFirst({
        where: {
          propertyId: candidate.propertyId,
          operationType: target.operationType,
        },
      });
      if (
        operation &&
        findTransitionPath(
          target.operationType,
          operation.state as PropertyState,
          target.state,
        ) === null
      ) {
        problems.push({ code: 'RENTAL_OPERATION_ARCHIVED' });
      }
    }

    return problems;
  }

  /**
   * Un borrador puede arrastrar personas eliminadas después de cargarlo: inquilinos, garantes,
   * locadores que siguen vigentes al empezar o sus cobradores. Activarlo es un vínculo nuevo
   * con todos ellos, así que cada grupo es un motivo con las personas a reemplazar.
   */
  private async deletedPeopleProblems(tx: any, contractId: string, startDate: Date): Promise<ActivationProblem[]> {
    const [parties, lessors] = await Promise.all([
      tx.contractPerson.findMany({ where: { contractId }, select: { personId: true } }),
      tx.contractLessor.findMany({
        where: { contractId, ...currentLessorWhere(startDate) },
        select: { personId: true, payeePersonId: true },
      }),
    ]);
    const partyIds: string[] = parties.map((p: { personId: string }) => p.personId);
    const lessorIds: string[] = lessors.flatMap((l: { personId: string; payeePersonId: string | null }) =>
      [l.personId, l.payeePersonId].filter((id): id is string => !!id),
    );
    const ids = [...new Set([...partyIds, ...lessorIds])];
    if (!ids.length) return [];
    const rows: { id: string }[] = await tx.person.findMany({ where: { id: { in: ids }, ...onlyDeleted() }, select: { id: true } });
    const deleted = new Set<string>(rows.map((p) => p.id));
    const problems: ActivationProblem[] = [];
    const deletedParties = [...new Set(partyIds.filter((id) => deleted.has(id)))];
    const deletedLessors = [...new Set(lessorIds.filter((id) => deleted.has(id)))];
    if (deletedParties.length) problems.push({ code: 'PARTY_INACTIVE', personIds: deletedParties });
    if (deletedLessors.length) problems.push({ code: 'LESSOR_INACTIVE', personIds: deletedLessors });
    return problems;
  }

  /**
   * Alquileres activos de la misma propiedad cuyas fechas se pisan con las del
   * contrato. Se pisan si uno empieza antes de que el otro termine; que uno
   * termine el mismo día en que empieza el siguiente no es pisarse.
   */
  private async overlapProblems(tx: any, candidate: OverlapCandidate): Promise<ActivationProblem[]> {
    // Hasta cuándo ocuparía el candidato: sin fin real, sin fin (se lo liquida hasta que alguien decide su final).
    const end = activeOccupancyEnd(candidate.actualEndDate ?? null);
    if (candidate.startDate.getTime() > end.getTime()) return [];
    const overlapping = await tx.contract.findMany({
      // Lo que ocupa la propiedad algún día de ese período, los dos extremos incluidos (la misma regla que el importador).
      where: occupyingRentalsWhere({ ...candidate, endDate: end }) as any,
      select: { id: true, status: true, startDate: true, endDate: true, actualEndDate: true, deliveredAt: true, terminationDate: true, closedAt: true, isActive: true },
      orderBy: { startDate: 'asc' },
    });

    return overlapping.filter((other: any) => other.id !== candidate.closingPreviousId).map((other: any) => {
      // Hasta cuándo ocupa el otro (`null`: sin fin, hasta que se cierre) y desde cuándo puede empezar uno nuevo.
      const until = occupiedUntil(other) ?? null;
      return {
        code: 'OVERLAPPING_CONTRACT' as const,
        contractId: other.id,
        startDate: other.startDate,
        endDate: until ?? getEffectiveEndDate(other),
        occupiedUntil: until ? dayIso(until) : null,
        availableFrom: until ? dayIso(nextDay(until)) : null,
      };
    });
  }

  /** Lo registra el módulo de seguimientos: la entrega del vencido sin decisión con el código de «Registrar entrega». */
  private previousCloser: PreviousCloser | null = null;

  registerPreviousCloser(closer: PreviousCloser): void {
    this.previousCloser = closer;
  }

  /** `closePrevious` del cuerpo: con el formato correcto y solo de quien puede registrar una entrega. */
  private parseClosePrevious(raw: unknown): ClosePrevious | null {
    if (raw === undefined || raw === null) return null;
    const parsed = parseOrThrow(ClosePreviousSchema, raw, 'Invalid closePrevious');
    if (!this.tenantContext.hasAnyRole(MANAGEMENT_ROLES)) {
      throw new ForbiddenException({
        error: 'CLOSE_PREVIOUS_FORBIDDEN',
        message: 'Only a role that can register a handover can close the previous contract',
      });
    }
    const day = (v?: string) => (v ? new Date(`${v}T00:00:00.000Z`) : undefined);
    return { contractId: parsed.contractId, deliveredOn: day(parsed.deliveredOn), endsOn: day(parsed.endsOn) };
  }

  /**
   * Activa el candidato sobre una propiedad que puede tener un contrato anterior sin final decidido, que la ocupa sin fin:
   * un vencido sin decisión o un activo sin fin real (el generador lo sigue liquidando). Sin `closePrevious`, 409 con
   * ese contrato, sus inquilinos y la fecha sugerida (el menor entre su fin pactado y el día anterior al inicio del
   * candidato): `PREVIOUS_CONTRACT_UNDECIDED` con `suggestedDeliveredOn` para el vencido, `PREVIOUS_CONTRACT_OPEN` con
   * `suggestedEndsOn` para el activo. Con él, valida el resto de la activación sin contar a ese contrato y, en esta misma
   * transacción, registra la entrega del vencido (`deliveredOn`, con el código de «Registrar entrega») o fija el fin
   * real del activo (`endsOn`). Devuelve el id del contrato cerrado.
   */
  private async activateOverPrevious(tx: any, tenantId: string, candidate: ActivationCandidate, close: ClosePrevious | null): Promise<string | null> {
    const found = occupiesRentalOperation(candidate.contractType)
      ? await tx.contract.findFirst({
          where: {
            propertyId: candidate.propertyId,
            contractType: candidate.contractType,
            ...(candidate.id ? { id: { not: candidate.id } } : {}),
            OR: [UNDECIDED_EXPIRED, { status: ContractStatus.Activo, actualEndDate: null }],
            startDate: { lt: candidate.startDate },
          },
          select: {
            id: true,
            status: true,
            isActive: true,
            closedAt: true,
            actualEndDate: true,
            deliveredAt: true,
            startDate: true,
            endDate: true,
            persons: { where: { role: PersonRole.Inquilino }, select: { person: { select: { firstName: true, lastName: true } } } },
          },
          orderBy: [{ startDate: 'desc' }, { id: 'asc' }],
        })
      : null;
    const previous = found && (isUndecidedExpired(found) || isOpenActive(found)) ? found : null;
    const open = previous ? isOpenActive(previous) : false;
    if (!close) {
      if (previous) {
        const suggested = dayIso(deducedDelivery(previous.endDate, candidate.startDate));
        throw new ConflictException({
          error: open ? 'PREVIOUS_CONTRACT_OPEN' : 'PREVIOUS_CONTRACT_UNDECIDED',
          message: open
            ? 'The current contract of this property has no real end and is still billed: set its end in the same request (closePrevious.endsOn)'
            : 'The previous contract of this property is expired without a handover: register it in the same request (closePrevious.deliveredOn)',
          previous: {
            id: previous.id,
            startDate: dayIso(previous.startDate),
            endDate: dayIso(previous.endDate),
            tenants: previous.persons.map((p: { person: { firstName: string; lastName: string } }) => `${p.person.firstName} ${p.person.lastName}`),
          },
          ...(open ? { suggestedEndsOn: suggested } : { suggestedDeliveredOn: suggested }),
        });
      }
      await this.assertActivatable(tx, candidate);
      return null;
    }
    if (!previous || previous.id !== close.contractId) {
      throw new ConflictException({
        error: 'PREVIOUS_CONTRACT_MISMATCH',
        message: 'That contract is not the previous contract without a decided end of this property (it may have been closed already)',
      });
    }
    if (open ? !close.endsOn : !close.deliveredOn) {
      throw new BadRequestException({
        error: 'CLOSE_PREVIOUS_WRONG_FIELD',
        message: open ? 'The previous contract is active: send closePrevious.endsOn to set its end' : 'The previous contract is expired: send closePrevious.deliveredOn to register its handover',
      });
    }
    await this.assertActivatable(tx, { ...candidate, closingPreviousId: previous.id });
    const next = { id: candidate.id ?? null, startDate: candidate.startDate, propertyId: candidate.propertyId, contractType: candidate.contractType };
    if (open) {
      await this.fixPreviousEnd(tx, tenantId, previous.id, close.endsOn!, next);
    } else {
      if (!this.previousCloser) throw new Error('The handover of the previous contract is not available');
      await this.previousCloser(tx, tenantId, previous.id, close.deliveredOn!, next);
    }
    return previous.id;
  }

  /**
   * Fija el fin real de un activo sin fin real en el mismo paso en que se carga el contrato siguiente: desde el día
   * siguiente deja de facturarse y de ocupar la propiedad. La fecha no es anterior a su inicio y es anterior al inicio
   * del siguiente; si alguna liquidación suya (en borrador o emitida) cubre días posteriores, se rechaza con la lista y
   * no se tocan. Con auditoría y el cronograma de ajustes rehecho hasta ese fin.
   */
  private async fixPreviousEnd(
    tx: any,
    tenantId: string,
    previousId: string,
    endsOn: Date,
    next: { id: string | null; startDate: Date; propertyId: string; contractType: string },
  ): Promise<void> {
    const previous = await lockContract(tx, tenantId, previousId);
    if (!previous || !isOpenActive(previous) || previous.propertyId !== next.propertyId || previous.contractType !== next.contractType) {
      throw new ConflictException({
        error: 'PREVIOUS_CONTRACT_MISMATCH',
        message: 'That contract is not the previous contract without a decided end of this property (it may have been closed already)',
      });
    }
    if (endsOn.getTime() < new Date(previous.startDate).getTime()) {
      throw new BadRequestException({ error: 'PREVIOUS_END_BEFORE_START', message: 'The end of the previous contract cannot be before it starts' });
    }
    if (endsOn.getTime() >= next.startDate.getTime()) {
      throw new BadRequestException({ error: 'PREVIOUS_END_NOT_BEFORE_START', message: 'The end of the previous contract must be before the new contract starts' });
    }
    const month = monthStart(endsOn);
    const lastDayOfMonth = new Date(Date.UTC(endsOn.getUTCFullYear(), endsOn.getUTCMonth() + 1, 0));
    const later: Array<{ id: string; period: Date; status: string }> = await tx.liquidacion.findMany({
      where: {
        contractId: previousId,
        status: { not: 'Anulada' },
        OR: [{ period: { gt: month } }, ...(endsOn.getTime() < lastDayOfMonth.getTime() ? [{ period: month }] : [])],
      },
      select: { id: true, period: true, status: true },
      orderBy: [{ period: 'asc' }, { id: 'asc' }],
    });
    if (later.length > 0) {
      throw new ConflictException({
        error: 'PREVIOUS_HAS_LATER_SETTLEMENTS',
        message: 'The previous contract has settlements covering days after that end: void them first or pick a later end',
        settlements: later.map((l) => ({ id: l.id, period: dayIso(new Date(l.period)), status: l.status })),
      });
    }
    await tx.contract.update({ where: { id: previousId }, data: { actualEndDate: endsOn } });
    // Los ajustes calculados y programados posteriores al fin ya no corresponden (el mismo criterio que acortar el fin).
    const dropped: Array<{ id: string }> = await tx.contractAdjustment.findMany({
      where: { contractId: previousId, appliedAt: null, adjustmentDate: { gt: endsOn } },
      select: { id: true },
    });
    await this.dropAdjustmentsBeyond(tx, previousId, endsOn);
    await this.rebuildPendingSchedule(previousId, tx);
    await this.audit.record(tx, {
      action: 'UPDATE',
      entity: 'Contract',
      entityId: previousId,
      before: auditJson({ actualEndDate: null }),
      after: auditJson({ actualEndDate: endsOn }),
      metadata: {
        operation: 'end-fixed-for-next-contract',
        nextContractId: next.id,
        nextStart: dayIso(next.startDate),
        endDate: dayIso(new Date(previous.endDate)),
        droppedAdjustmentIds: dropped.map((a) => a.id),
      },
    });
  }

  private throwNotActivatable(problems: ActivationProblem[]): never {
    throw new BadRequestException({
      error: 'CONTRACT_NOT_ACTIVATABLE',
      message: `Contract cannot be activated: ${problems.map((p) => p.code).join(', ')}`,
      problems,
    });
  }

  private async assertActivatable(
    tx: any,
    candidate: ActivationCandidate,
  ): Promise<void> {
    const problems = await this.activationProblems(tx, candidate);
    if (problems.length > 0) this.throwNotActivatable(problems);
  }

  async assertNoOverlap(tx: any, candidate: OverlapCandidate): Promise<void> {
    const problems = await this.overlapProblems(tx, candidate);
    if (problems.length > 0) this.throwNotActivatable(problems);
  }

  /**
   * Bloqueo exclusivo de la fila de la propiedad para todo lo que la ocupa (crear activo, activar, reactivar,
   * extender, prorrogar y renovar). Va AL PRINCIPIO de la transacción: antes de cualquier lectura `FOR SHARE` de la
   * misma propiedad y antes del control de superposición. Si dos pedidos tomaran primero `FOR SHARE` y después
   * `FOR UPDATE`, Postgres abortaría uno por interbloqueo. Es el único lugar donde se toma, para poder reordenarlo
   * si otro bloqueo (por contrato) tiene que ir antes.
   */
  async lockRentalProperty(tx: any, propertyId: string, contractType: string): Promise<void> {
    if (!occupiesRentalOperation(contractType)) return;
    await lockPropertyRow(tx, propertyId);
  }

  /** Ocupa la operación de alquiler al activar (ver `occupyRentalOperation`). */
  async occupyProperty(
    tx: any,
    tenantId: string,
    candidate: ActivationCandidate,
  ): Promise<void> {
    if (!occupiesRentalOperation(candidate.contractType)) return;
    // `unreachable` ya se rechazó al validar la activación.
    const result = await occupyRentalOperation(tx, tenantId, candidate.propertyId, candidate.contractType);
    if (result.outcome === 'created') {
      this.logger.log(
        `Rental operation created as Alquilado: propertyId=${candidate.propertyId} contractId=${candidate.id}`,
      );
    } else if (result.outcome === 'moved') {
      this.logger.log(
        `State transition: operationId=${result.operationId} ${result.steps.join(' → ')} (contractId=${candidate.id})`,
      );
    }
  }

  /** Libera la operación de alquiler al dejar de estar activo (ver `releaseRentalOperation`). */
  async releaseProperty(
    tx: any,
    contract: { id: string; propertyId: string; contractType: string },
  ): Promise<void> {
    const released = await releaseRentalOperation(tx, contract);
    if (released) {
      this.logger.log(
        `State transition: operationId=${released.operationId} ${released.from} → Disponible (contractId=${contract.id})`,
      );
    }
  }

  /**
   * Pide el resumen de gestión del contrato recién cerrado sin esperarlo.
   *
   * La redacción puede tardar lo que tarde el modelo de lenguaje, y cerrar un
   * contrato no puede quedar esperando eso desde la pantalla. La generación
   * registra sus propias fallas, y si el resumen no queda escrito la ficha del
   * contrato ofrece generarlo.
   */
  summarizeClosure(tenantId: string, contractId: string): void {
    // El estado ya cambió: lo que la ficha leyó antes ("contrato abierto") deja de valer
    // ahora, no cuando termine de redactarse el resumen.
    this.closureSummaries.bust(tenantId, contractId);
    this.closureSummaries.generateOnClosure(tenantId, contractId).catch((err: unknown) => {
      this.logger.warn('Closure summary generation failed', {
        contractId,
        tenantId,
        reason: err instanceof Error ? err.message : String(err),
      });
    });
  }

  // ─── Calculate Adjustment ───────────────────────────

  async calculateAdjustment(contractId: string, scheduleId: string) {
    const tenantId = this.tenantContext.getTenantId()!;

    // El contrato se bloquea primero: un PATCH que acorta el fin o una rescisión a la vez esperan, y el
    // ajuste no se cuela después del piso recién validado.
    return this.prisma.client
      .$transaction(
        async (tx: any) => {
          const contract = await lockContract(tx, tenantId, contractId, {
            adjustments: { orderBy: { periodNumber: 'desc' }, take: 1 },
          });
          if (!contract) {
            throw new NotFoundException({ error: 'CONTRACT_NOT_FOUND', message: 'Contract not found' });
          }
          this.assertNotClosed(contract.status);

          const schedule = await tx.adjustmentSchedule.findFirst({ where: { id: scheduleId, contractId } });
          if (!schedule) {
            throw new NotFoundException({
              error: 'SCHEDULE_NOT_FOUND',
              message: 'Adjustment schedule entry not found',
            });
          }
          if (schedule.status !== ScheduleStatus.Pending) {
            throw new BadRequestException({
              error: 'SCHEDULE_NOT_PENDING', params: { status: schedule.status },
              message: `Schedule is already ${schedule.status}`,
            });
          }

          // Índices desde el último ajuste aplicado o el inicio del contrato (DEF-07).
          // La modalidad se traduce a parámetros en un solo lugar: el servicio de ajustes.
          const window = await resolveAdjustmentWindow(tx, contract, schedule.nextAdjustmentDate);
          const loaded = await this.adjustments.loadParams(contract, window, { tenantId });
          if (loaded.fixedInitial) {
            // Dentro de los meses fijos iniciales no hay ajuste que calcular: el
            // barrido diario saltea el cronograma.
            throw new ConflictException({
              error: 'FIXED_INITIAL_PERIOD',
              message: 'The contract rent is fixed during its initial months; there is no adjustment to calculate',
            });
          }
          const adjustmentType = loaded.adjustmentType;
          const result = calculateAdjustment(loaded.params);

          const adjustment = await tx.contractAdjustment.create({
            data: {
              tenantId,
              contractId,
              periodNumber: schedule.periodNumber,
              adjustmentDate: schedule.nextAdjustmentDate,
              previousAmount: contract.rentAmount,
              newAmount: result.newRent.toString(),
              percentage: result.percentage.toDecimalPlaces(4).toString(),
              currency: contract.rentCurrency,
              indexType: adjustmentType,
              indexValues: this.adjustments.buildIndexValues(loaded) as any,
              notes: loaded.isProvisional ? 'PROVISIONAL' : null,
              calculatedAt: new Date(),
              isProvisional: loaded.isProvisional,
            },
          });
          await tx.adjustmentSchedule.update({ where: { id: scheduleId }, data: { status: ScheduleStatus.Calculated } });

          this.logger.log('Calculated adjustment', {
            contractId,
            tenantId,
            adjustmentType,
            periodNumber: schedule.periodNumber,
            previousAmount: contract.rentAmount.toString(),
            newAmount: result.newRent.toString(),
            percentage: result.percentage.toDecimalPlaces(4).toString(),
          });
          return adjustment;
        },
        { timeout: 30_000 },
      )
      .catch(rethrowLockContention);
  }

  /** Un contrato cerrado no recibe ajustes, convenios ni cambios de depósito. */
  assertNotClosed(status: string): void {
    assertContractOpen(status);
  }

  // ─── Apply Adjustment ───────────────────────────────

  async applyAdjustment(contractId: string, adjustmentId: string) {
    const tenantId = this.tenantContext.getTenantId()!;

    // Primero el contrato, después el ajuste y su cronograma: el mismo orden que el PATCH, sin interbloqueo.
    const adjustment = await this.prisma.client
      .$transaction(
        async (tx: any) => {
          const contract = await lockContract(tx, tenantId, contractId);
          if (!contract) {
            throw new NotFoundException({ error: 'CONTRACT_NOT_FOUND', message: 'Contract not found' });
          }
          this.assertNotClosed(contract.status);
          const found = await tx.contractAdjustment.findFirst({ where: { id: adjustmentId, contractId } });
          if (!found) {
            throw new NotFoundException({ error: 'ADJUSTMENT_NOT_FOUND', message: 'Adjustment not found' });
          }
          if (found.appliedAt) {
            throw new BadRequestException({
              error: 'ADJUSTMENT_ALREADY_APPLIED',
              message: 'Adjustment has already been applied',
            });
          }
          // Mark adjustment as applied and update contract rentAmount
          await tx.contractAdjustment.update({ where: { id: adjustmentId }, data: { appliedAt: new Date() } });
          await tx.contract.update({ where: { id: contractId }, data: { rentAmount: found.newAmount } });
          // Update the corresponding schedule to Applied
          await tx.adjustmentSchedule.updateMany({
            where: { contractId, periodNumber: found.periodNumber },
            data: { status: ScheduleStatus.Applied },
          });
          return found;
        },
        { timeout: 30_000 },
      )
      .catch(rethrowLockContention);

    this.logger.log('Applied adjustment', {
      contractId,
      tenantId,
      adjustmentId,
      newRentAmount: adjustment.newAmount.toString(),
    });
    // Los borradores de liquidación del contrato pasan al alquiler nuevo (DEF-133).
    await this.adjustments.notifyApplied({
      tenantId,
      contractId,
      adjustmentId,
      adjustmentDate: adjustment.adjustmentDate,
    });

    return this.findOne(contractId);
  }

  // ─── List Adjustments ───────────────────────────────

  async findAdjustments(contractId: string, options: { pendingTrueUp?: boolean; upTo?: string } = {}) {
    const contract = await this.prisma.client.contract.findFirst({
      where: { id: contractId },
    });

    if (!contract) {
      throw new NotFoundException({
        error: 'CONTRACT_NOT_FOUND',
        message: 'Contract not found',
      });
    }

    // Correcciones de ajustes provisorios sin facturar: lo que lee el armado de liquidaciones.
    if (options.pendingTrueUp) {
      if (options.upTo !== undefined && !/^\d{4}-(0[1-9]|1[0-2])$/.test(options.upTo)) {
        throw new BadRequestException({
          error: 'VALIDATION_ERROR',
          message: 'upTo must be YYYY-MM',
        });
      }
      return this.adjustments.getPendingTrueUps(contractId, options.upTo);
    }

    return this.prisma.client.contractAdjustment.findMany({
      where: { contractId },
      orderBy: { periodNumber: 'asc' },
    });
  }

  // ─── Helpers ────────────────────────────────────────

  private generateScheduleEntries(
    startDate: Date,
    endDate: Date,
    period: AdjustmentPeriod,
  ): { date: Date; periodNumber: number }[] {
    return this.generateScheduleEntriesFrom(
      startDate,
      endDate,
      period,
      1,
    );
  }

  /**
   * Fechas `anchor + k períodos` (k = 1, 2, ...) hasta `endDate`. `anchor` es
   * el inicio del contrato o la fecha del último ajuste ya aplicado.
   */
  private generateScheduleEntriesFrom(
    anchor: Date,
    endDate: Date,
    period: AdjustmentPeriod,
    startPeriod: number,
  ): { date: Date; periodNumber: number }[] {
    const entries: { date: Date; periodNumber: number }[] = [];
    const months = periodToMonths(period);
    // Cada fecha se calcula desde el ancla, no desde la anterior: encadenar
    // con recorte a fin de mes arrastra el desvío.
    for (let k = 1; ; k++) {
      const date = addMonthsClamped(anchor, k * months);
      if (date > endDate) break;
      entries.push({ date, periodNumber: startPeriod + k - 1 });
    }

    return entries;
  }
}
