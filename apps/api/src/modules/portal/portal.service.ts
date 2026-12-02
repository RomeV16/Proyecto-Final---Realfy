import {
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { LiquidacionesService } from '../liquidaciones/liquidaciones.service';
import { Prisma } from '@prisma/client';
import { LiquidacionStatus, type PortalMe } from '@realfy/shared';
import { PortalAccessService } from '../../common/access/portal-access.service';

/**
 * Lo que el portal muestra de una liquidación. Lista cerrada: la fila tiene notas internas, el
 * enlace al PDF, el número de recibo, los renglones con su origen y otros datos que son del personal.
 */
const PORTAL_LIQUIDACION_SELECT = {
  id: true,
  period: true,
  status: true,
  dueDate: true,
  total: true,
  currency: true,
  sentAt: true,
  paidAt: true,
  contract: {
    select: {
      id: true,
      property: { select: { id: true, title: true, street: true, number: true, city: true } },
    },
  },
} as const;

/**
 * Qué liquidaciones llegaron al inquilino: las enviadas, vencidas y pagadas. Una en borrador, en
 * revisión o aprobada todavía es del personal. Una anulada solo se muestra si ya se había enviado
 * (el inquilino la recibió y tiene que ver que no vale); la anulada antes de salir no existe para él.
 */
const PORTAL_VISIBLE_LIQUIDACIONES: Prisma.LiquidacionWhereInput = {
  OR: [
    { status: { in: [LiquidacionStatus.Enviada, LiquidacionStatus.Vencida, LiquidacionStatus.Pagada] } },
    { status: LiquidacionStatus.Anulada, sentAt: { not: null } },
  ],
};

/**
 * Del comprobante en PDF se entregan solo las vigentes: una anulada se sigue listando como anulada, pero
 * su PDF saldría igual que el de una válida (`generatePdf` no marca el estado), así que responde 404.
 */
const PORTAL_PDF_LIQUIDACIONES: Prisma.LiquidacionWhereInput = {
  status: { in: [LiquidacionStatus.Enviada, LiquidacionStatus.Vencida, LiquidacionStatus.Pagada] },
};

/** Días después de emitida una liquidación en que el inquilino sigue viendo un contrato cerrado (para ver y pagar el último mes). */
const CLOSED_CONTRACT_VISIBLE_DAYS = 60;

/**
 * Contratos que el inquilino ve (el contrato y sus liquidaciones): los no borrador que siguen activos, y los ya
 * cerrados (por ejemplo, con la entrega registrada) mientras tengan liquidaciones sin pagar o emitidas en los
 * últimos 60 días. Un contrato cerrado se ve solo para eso: no ofrece cronograma ni reclamos de uno en curso.
 */
export function portalVisibleContract(now: Date = new Date()): Prisma.ContractWhereInput {
  const since = new Date(now.getTime() - CLOSED_CONTRACT_VISIBLE_DAYS * 24 * 60 * 60 * 1000);
  return {
    status: { not: 'Borrador' },
    OR: [
      { isActive: true },
      { liquidaciones: { some: { status: { in: [LiquidacionStatus.Enviada, LiquidacionStatus.Vencida] } } } },
      {
        liquidaciones: {
          some: {
            status: { in: [LiquidacionStatus.Enviada, LiquidacionStatus.Vencida, LiquidacionStatus.Pagada] },
            sentAt: { gte: since },
          },
        },
      },
    ],
  };
}

@Injectable()
export class PortalService {
  private readonly logger = new Logger(PortalService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly liquidacionesService: LiquidacionesService,
    private readonly portalAccess: PortalAccessService,
  ) {}

  /** Quién es la persona de la sesión y a qué secciones del portal accede hoy. Sin datos de contacto. */
  async me(): Promise<PortalMe> {
    const personId = this.tenantContext.getPersonId();
    const tenantId = this.tenantContext.getTenantId();
    if (!personId || !tenantId) {
      throw new ForbiddenException({ error: 'PORTAL_NO_PERSON', message: 'No person context found for portal request' });
    }
    const person = await this.prisma.client.person.findFirst({ where: { id: personId }, select: { firstName: true, lastName: true } });
    if (!person) {
      throw new ForbiddenException({ error: 'PORTAL_NO_PERSON', message: 'No person context found for portal request' });
    }
    return { person: { firstName: person.firstName, lastName: person.lastName }, access: await this.portalAccess.accessFor(personId, tenantId) };
  }

  /**
   * Get active contracts for the authenticated inquilino.
   * Scoped via ContractPerson join where personId = authenticated person
   * and role = 'Inquilino'.
   */
  async getContracts() {
    const personId = this.tenantContext.getPersonId();
    if (!personId) {
      throw new ForbiddenException({
        error: 'PORTAL_NO_PERSON',
        message: 'No person context found for portal request',
      });
    }

    const contractPersons = await this.prisma.client.contractPerson.findMany({
      where: {
        personId,
        role: 'Inquilino',
        contract: portalVisibleContract(),
      },
      include: {
        contract: {
          include: {
            property: true,
            adjustments: {
              orderBy: { adjustmentDate: 'desc' },
              take: 1,
            },
            schedules: {
              where: {
                nextAdjustmentDate: { gt: new Date() },
                status: 'Pending',
              },
              orderBy: { nextAdjustmentDate: 'asc' },
              take: 1,
            },
          },
        },
      },
    });

    return contractPersons
      // La visibilidad (sin borradores; cerrados solo con liquidaciones por ver o pagar) ya la resolvió la consulta.
      .map((cp: any) => {
        const c = (cp as any).contract;
        return {
          id: c.id,
          propertyId: c.propertyId,
          property: c.property
            ? {
                id: c.property.id,
                name: c.property.title ?? null,
                address:
                  [c.property.street, c.property.number].filter(Boolean).join(' ') || null,
              }
            : null,
          contractType: c.contractType,
          status: c.status,
          startDate: c.startDate,
          endDate: c.endDate,
          rentAmount: c.rentAmount.toString(),
          rentCurrency: c.rentCurrency,
          adjustmentType: c.adjustmentType,
          adjustmentPeriod: c.adjustmentPeriod,
          nextAdjustmentDate: c.schedules?.[0]?.nextAdjustmentDate ?? null,
          lastAdjustmentDate: c.adjustments?.[0]?.adjustmentDate ?? null,
        };
      });
  }

  /**
   * Get paginated liquidaciones for the authenticated inquilino's contracts.
   * First resolves the inquilino's contract IDs, then queries liquidaciones
   * scoped to those contracts.
   */
  async getLiquidaciones(query: { page?: number; limit?: number }) {
    const personId = this.tenantContext.getPersonId();
    if (!personId) {
      throw new ForbiddenException({
        error: 'PORTAL_NO_PERSON',
        message: 'No person context found for portal request',
      });
    }

    const page = query.page && query.page > 0 ? query.page : 1;
    const limit =
      query.limit && query.limit > 0 ? Math.min(query.limit, 100) : 20;
    const skip = (page - 1) * limit;

    // Get the inquilino's contract IDs
    const contractPersons = await this.prisma.client.contractPerson.findMany({
      where: {
        personId,
        role: 'Inquilino',
        contract: portalVisibleContract(),
      },
      select: { contractId: true },
    });

    const contractIds = contractPersons.map((cp: any) => cp.contractId);

    if (contractIds.length === 0) {
      return { items: [], total: 0, page, limit, totalPages: 0 };
    }

    const where = { contractId: { in: contractIds }, ...PORTAL_VISIBLE_LIQUIDACIONES };

    const [items, total] = await Promise.all([
      this.prisma.client.liquidacion.findMany({
        where,
        select: PORTAL_LIQUIDACION_SELECT,
        orderBy: { period: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.client.liquidacion.count({ where }),
    ]);

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  /**
   * Generate PDF for a specific liquidacion, with ownership check.
   * Verifies the liquidacion belongs to one of the inquilino's contracts
   * before delegating to LiquidacionesService.generatePdf.
   */
  async getLiquidacionPdf(liquidacionId: string): Promise<Buffer> {
    const personId = this.tenantContext.getPersonId();
    if (!personId) {
      throw new ForbiddenException({
        error: 'PORTAL_NO_PERSON',
        message: 'No person context found for portal request',
      });
    }

    // Un comprobante ajeno, sin emitir o inexistente responde igual: 404.
    const liquidacion = await this.prisma.client.liquidacion.findFirst({
      where: {
        id: liquidacionId,
        ...PORTAL_PDF_LIQUIDACIONES,
        contract: { ...portalVisibleContract(), persons: { some: { personId, role: 'Inquilino' } } },
      },
      select: { id: true },
    });

    if (!liquidacion) {
      throw new NotFoundException({
        error: 'LIQUIDACION_NOT_FOUND',
        message: 'Liquidación not found',
      });
    }

    this.logger.log(
      `Portal PDF download: personId=${personId}, liquidacionId=${liquidacionId}`,
    );

    return this.liquidacionesService.generatePdf(liquidacionId);
  }
}
