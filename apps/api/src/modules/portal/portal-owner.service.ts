import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  OwnerLedgerFilterSchema,
  OwnerStatementStatus,
  RendicionStatus,
  propertyLabel,
  statementPeriodRange,
} from '@realfy/shared';
import Decimal from 'decimal.js';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { parseOrThrow } from '../../common/validation/zod';
import { PROPERTY_LABEL } from '../owner-accounts/owner-ledger.service';
import { byLedgerOrder } from '../owner-accounts/ledger-posting';
import { ownerFacingDescription } from '../owner-accounts/owner-audience';
import { OwnerStatementsService } from '../owner-accounts/owner-statements.service';
import { RenditionsService } from '../renditions/renditions.service';
import { OperationalDefaultsService } from '../tenants/operational-defaults.service';
import { OwnerScopeService } from './owner-scope.service';
import { byCode } from '../../common/compare';

/**
 * Lo que el portal del titular muestra. Listas cerradas: las filas tienen CUIT, DNI, notas, el origen de cada asiento
 * y datos de contacto del inquilino, que son del personal. Las lecturas del personal no se reusan: no filtran por persona.
 */
const PROPERTY_FIELDS = { id: true, title: true, type: true, street: true, number: true, floor: true, apartment: true, city: true, province: true } as const;

const PORTAL_OWNER_OWNERSHIP_SELECT = { id: true, propertyId: true, sharePct: true, title: true, property: { select: PROPERTY_FIELDS } } as const;

const PORTAL_OWNER_CONTRACT_SELECT = {
  id: true,
  status: true,
  startDate: true,
  endDate: true,
  rentAmount: true,
  rentCurrency: true,
  adjustmentType: true,
  adjustmentPeriod: true,
  property: { select: PROPERTY_FIELDS },
  persons: { where: { role: 'Inquilino' }, select: { person: { select: { firstName: true, lastName: true } } } },
  schedules: {
    where: { nextAdjustmentDate: { gt: new Date(0) }, status: 'Pending' },
    orderBy: { nextAdjustmentDate: 'asc' },
    take: 1,
    select: { nextAdjustmentDate: true },
  },
} as const;

const PORTAL_OWNER_STATEMENT_SELECT = {
  id: true,
  period: true,
  currency: true,
  status: true,
  opening: true,
  credits: true,
  debits: true,
  payouts: true,
  closing: true,
  issuedAt: true,
  sentAt: true,
} as const;

const PORTAL_OWNER_RENDITION_SELECT = {
  id: true,
  period: true,
  currency: true,
  status: true,
  rentCollected: true,
  commissionAmount: true,
  adminFeeAmount: true,
  deductionTotal: true,
  netDeposit: true,
  sentAt: true,
  depositedAt: true,
  contract: { select: { id: true, property: { select: PROPERTY_FIELDS } } },
} as const;

const AFTER_LAST_LIMIT = 100;
/** Una rendición se ve cuando la inmobiliaria la entregó: aprobada y sin enviar todavía no. */
const SENT_RENDITIONS = [RendicionStatus.Enviada, RendicionStatus.Depositada];
const ISSUED = [OwnerStatementStatus.Emitido, OwnerStatementStatus.Enviado];
const money = (v: unknown) => new Decimal(String(v)).toFixed(2);
const day = (d: Date) => d.toISOString().slice(0, 10);

function paging(query: { page?: string; limit?: string }) {
  const page = Number(query.page) > 0 ? Math.floor(Number(query.page)) : 1;
  const limit = Number(query.limit) > 0 ? Math.min(Math.floor(Number(query.limit)), 100) : 20;
  return { page, limit, skip: (page - 1) * limit };
}

const notFound = (error: string, message: string) => new NotFoundException({ error, message });

/**
 * Portal de titulares: sus propiedades, contratos en curso, cuenta corriente, estados de cuenta y rendiciones.
 * Lo ajeno y lo inexistente responden igual (404). Los PDF reusan los generadores del personal después de comprobar
 * que el documento es de la sesión.
 */
@Injectable()
export class PortalOwnerService {
  private readonly logger = new Logger(PortalOwnerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly scope: OwnerScopeService,
    private readonly statements: OwnerStatementsService,
    private readonly renditions: RenditionsService,
    private readonly defaults: OperationalDefaultsService,
  ) {}

  /** Propiedades vigentes. De una compartida solo se sabe que lo es y la parte propia: nunca los otros titulares. */
  async properties() {
    const now = new Date();
    const rows = await this.prisma.client.propertyOwnership.findMany({
      where: this.scope.ownershipWhere(now),
      select: PORTAL_OWNER_OWNERSHIP_SELECT,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const mine = this.scope.personIds();
    const others = rows.length
      ? await this.prisma.client.propertyOwnership.groupBy({
          by: ['propertyId'],
          where: {
            propertyId: { in: rows.map((r) => r.propertyId) },
            personId: { notIn: mine },
            AND: [{ OR: [{ since: null }, { since: { lte: now } }] }, { OR: [{ until: null }, { until: { gt: now } }] }],
          },
          _count: { _all: true },
        })
      : [];
    const shared = new Set(others.map((o) => o.propertyId));
    return {
      items: rows.map((r) => ({
        id: r.id,
        property: { ...r.property, label: propertyLabel(r.property) },
        sharePct: r.sharePct === null ? null : new Decimal(String(r.sharePct)).toString(),
        title: r.title,
        shared: shared.has(r.propertyId),
      })),
    };
  }

  /** Contratos en curso de los que la persona es locadora hoy. */
  async contracts() {
    const now = new Date();
    const rows = await this.prisma.client.contractLessor.findMany({
      where: this.scope.lessorWhere(now),
      select: { payoutPct: true, contract: { select: this.contractSelect(now) } },
      orderBy: [{ contract: { startDate: 'desc' } }, { id: 'asc' }],
    });
    return { items: rows.map((r) => this.contractView(r)) };
  }

  async contract(contractId: string) {
    const now = new Date();
    const row = await this.prisma.client.contractLessor.findFirst({
      where: { ...this.scope.lessorWhere(now), contractId },
      select: { payoutPct: true, contract: { select: this.contractSelect(now) } },
    });
    if (!row) throw notFound('CONTRACT_NOT_FOUND', 'Contract not found');
    return this.contractView(row);
  }

  /**
   * Cuenta corriente al cierre del último estado emitido en la moneda: los asientos bloqueados en los estados emitidos,
   * con el saldo del propio estado. Lo asentado después (sin estado, aunque tenga fecha dentro del período cerrado)
   * va aparte en `afterLastStatement`, igual que la pantalla del personal. Sin estado emitido, vacía.
   */
  async ledger(query: Record<string, unknown>) {
    const filters = parseOrThrow(OwnerLedgerFilterSchema, { currency: query.currency, page: query.page, limit: query.limit }, 'Invalid filter parameters');
    const personId = this.scope.sessionPersonId();
    const tenantId = this.tenantContext.getTenantId()!;
    const currencies = await this.issuedCurrencies(personId);
    const last = await this.prisma.client.ownerStatement.findFirst({
      where: { personId, currency: filters.currency, status: { in: ISSUED } },
      orderBy: { period: 'desc' },
      select: { id: true, period: true, closing: true },
    });
    const page = { page: filters.page, limit: filters.limit };
    if (!last) {
      return { currency: filters.currency, currencies, cutoff: null, lastStatement: null, closing: '0.00', items: [], afterLastStatement: { total: 0, items: [] }, total: 0, ...page, totalPages: 1 };
    }
    const { ownerAccounts } = await this.defaults.get(tenantId);
    const cutoff = day(statementPeriodRange(last.period, ownerAccounts.statementCloseDay).to);
    const include = { property: { select: PROPERTY_LABEL }, statement: { select: { id: true, period: true } } };
    const base = { personId, currency: filters.currency };
    const locked: any[] = await this.prisma.client.ownerLedgerEntry.findMany({ where: { ...base, statement: { status: { in: ISSUED } } }, include });
    const pending: any[] = await this.prisma.client.ownerLedgerEntry.findMany({ where: { ...base, statementId: null }, include });
    locked.sort(byLedgerOrder);
    pending.sort(byLedgerOrder);
    const closing = new Decimal(String(last.closing));
    const view = (rows: any[], from: Decimal) => {
      let running = from;
      return rows.map((e) => {
        running = running.plus(String(e.amount));
        return {
          id: e.id,
          date: e.date,
          period: e.period,
          type: e.type,
          amount: money(e.amount),
          balance: running.toFixed(2),
          description: ownerFacingDescription(e.type, e.description),
          property: e.property ? propertyLabel(e.property) : null,
          statement: e.statement ? { id: e.statement.id, period: e.statement.period } : null,
        };
      });
    };
    const all = view(locked, new Decimal(0));
    const start = (filters.page - 1) * filters.limit;
    return {
      currency: filters.currency,
      currencies,
      cutoff,
      lastStatement: { id: last.id, period: last.period },
      closing: closing.toFixed(2),
      items: all.slice(start, start + filters.limit),
      afterLastStatement: { total: pending.length, items: view(pending, closing).slice(0, AFTER_LAST_LIMIT) },
      total: all.length,
      ...page,
      totalPages: Math.max(1, Math.ceil(all.length / filters.limit)),
    };
  }

  async statementList(query: { page?: string; limit?: string }) {
    const { page, limit, skip } = paging(query);
    const where = { personId: this.scope.sessionPersonId(), status: { in: ISSUED } };
    const [rows, total] = await Promise.all([
      this.prisma.client.ownerStatement.findMany({
        where,
        select: PORTAL_OWNER_STATEMENT_SELECT,
        orderBy: [{ period: 'desc' }, { currency: 'asc' }],
        skip,
        take: limit,
      }),
      this.prisma.client.ownerStatement.count({ where }),
    ]);
    return {
      items: rows.map((s) => ({
        id: s.id,
        period: s.period,
        currency: s.currency,
        status: s.status,
        opening: money(s.opening),
        credits: money(s.credits),
        debits: money(s.debits),
        payouts: money(s.payouts),
        closing: money(s.closing),
        issuedAt: s.issuedAt,
        sentAt: s.sentAt,
      })),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async statementPdf(id: string): Promise<{ buffer: Buffer; filename: string }> {
    const personId = this.scope.sessionPersonId();
    const mine = await this.prisma.client.ownerStatement.findFirst({
      where: { id, personId, status: { in: ISSUED } },
      select: { id: true },
    });
    if (!mine) throw notFound('STATEMENT_NOT_FOUND', 'Owner statement not found');
    this.logger.log(`Portal PDF download: personId=${personId}, estadoDeCuentaId=${mine.id}`);
    return this.statements.pdf(mine.id, [], { audience: 'owner' });
  }

  async renditionList(query: { page?: string; limit?: string }) {
    const { page, limit, skip } = paging(query);
    const where = { tenantId: this.tenantContext.getTenantId()!, ownerId: this.scope.sessionPersonId(), status: { in: SENT_RENDITIONS } };
    const [rows, total] = await Promise.all([
      this.prisma.client.ownerRendicion.findMany({
        where,
        select: PORTAL_OWNER_RENDITION_SELECT,
        orderBy: [{ period: 'desc' }, { id: 'asc' }],
        skip,
        take: limit,
      }),
      this.prisma.client.ownerRendicion.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        period: r.period,
        currency: r.currency,
        status: r.status,
        rentCollected: money(r.rentCollected),
        commissionAmount: money(r.commissionAmount),
        adminFeeAmount: money(r.adminFeeAmount),
        deductionTotal: money(r.deductionTotal),
        netDeposit: money(r.netDeposit),
        sentAt: r.sentAt,
        depositedAt: r.depositedAt,
        property: r.contract?.property ? { ...r.contract.property, label: propertyLabel(r.contract.property) } : null,
      })),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async renditionPdf(id: string): Promise<Buffer> {
    const personId = this.scope.sessionPersonId();
    const mine = await this.prisma.client.ownerRendicion.findFirst({
      where: { id, tenantId: this.tenantContext.getTenantId()!, ownerId: personId, status: { in: SENT_RENDITIONS } },
      select: { id: true },
    });
    if (!mine) throw notFound('RENDICION_NOT_FOUND', 'Rendición not found');
    this.logger.log(`Portal PDF download: personId=${personId}, rendicionId=${mine.id}`);
    return this.renditions.generatePdf(mine.id, { audience: 'owner' });
  }

  private contractSelect(now: Date) {
    return { ...PORTAL_OWNER_CONTRACT_SELECT, schedules: { ...PORTAL_OWNER_CONTRACT_SELECT.schedules, where: { nextAdjustmentDate: { gt: now }, status: 'Pending' as const } } };
  }

  private contractView(row: any) {
    const c = row.contract;
    return {
      id: c.id,
      status: c.status,
      property: { ...c.property, label: propertyLabel(c.property) },
      startDate: c.startDate,
      endDate: c.endDate,
      rentAmount: money(c.rentAmount),
      rentCurrency: c.rentCurrency,
      adjustmentType: c.adjustmentType,
      adjustmentPeriod: c.adjustmentPeriod,
      nextAdjustmentDate: c.schedules?.[0]?.nextAdjustmentDate ?? null,
      payoutPct: new Decimal(String(row.payoutPct)).toString(),
      tenants: (c.persons ?? []).map((p: any) => ({ firstName: p.person.firstName, lastName: p.person.lastName })),
    };
  }

  private async issuedCurrencies(personId: string): Promise<string[]> {
    const rows = await this.prisma.client.ownerStatement.groupBy({ by: ['currency'], where: { personId, status: { in: ISSUED } } });
    const list = rows.map((r) => r.currency as string).sort(byCode);
    return list.length ? list : ['ARS'];
  }
}
