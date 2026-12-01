import {
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { includeDeleted, softDeleteData } from '../../common/prisma/soft-delete';
import { assertNotDeleted } from '../../common/errors/assert-active';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import {
  CreateValuationSchema,
  UpdateValuationSchema,
  ValuationFilterSchema,
} from '@realfy/shared';
import { parseOrThrow } from '../../common/validation/zod';

@Injectable()
export class ValuationsService {
  private readonly logger = new Logger(ValuationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  // ─── List valuations for a property ─────────────────

  async findAll(propertyId: string, query: unknown) {
    const filters: any = parseOrThrow(ValuationFilterSchema, query, 'Invalid filter parameters');

    await this.ensurePropertyExists(propertyId);

    const where: any = { propertyId };
    if (filters.method) where.method = filters.method;

    const skip = (filters.page - 1) * filters.limit;

    const [items, total] = await Promise.all([
      this.prisma.client.propertyValuation.findMany({
        where,
        orderBy: { valuationDate: 'desc' },
        skip,
        take: filters.limit,
      }),
      this.prisma.client.propertyValuation.count({ where }),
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

  async findOne(propertyId: string, valuationId: string) {
    const valuation = await this.prisma.client.propertyValuation.findFirst({
      where: { id: valuationId, propertyId },
    });

    if (!valuation) {
      throw new NotFoundException({
        error: 'VALUATION_NOT_FOUND',
        message: 'Valuation not found',
      });
    }

    return valuation;
  }

  // ─── Create ─────────────────────────────────────────

  async create(propertyId: string, data: unknown) {
    const validated: any = parseOrThrow(CreateValuationSchema, {
        ...((data as any) || {}),
        propertyId,
      }, 'Invalid valuation data');

    await this.ensurePropertyExists(propertyId, { write: true });

    const tenantId = this.tenantContext.getTenantId()!;

    const valuation = await this.prisma.client.propertyValuation.create({
      data: {
        propertyId,
        valuationDate: new Date(validated.valuationDate),
        value: validated.value,
        currency: validated.currency,
        method: validated.method,
        appraiser: validated.appraiser ?? null,
        notes: validated.notes ?? null,
        tenantId,
      },
    });

    this.logger.log(
      `Valuation created: id=${valuation.id} propertyId=${propertyId} value=${validated.value} method=${validated.method}`,
    );

    return valuation;
  }

  // ─── Update ─────────────────────────────────────────

  async update(propertyId: string, valuationId: string, data: unknown) {
    const validated: any = parseOrThrow(UpdateValuationSchema, data, 'Invalid valuation data');

    const existing = await this.prisma.client.propertyValuation.findFirst({
      where: { id: valuationId, propertyId },
    });

    if (!existing) {
      throw new NotFoundException({
        error: 'VALUATION_NOT_FOUND',
        message: 'Valuation not found',
      });
    }

    const updateData: any = { ...validated };
    if (validated.valuationDate) {
      updateData.valuationDate = new Date(validated.valuationDate);
    }

    const updated = await this.prisma.client.propertyValuation.update({
      where: { id: valuationId },
      data: updateData,
    });

    this.logger.log(
      `Valuation updated: id=${valuationId} propertyId=${propertyId}`,
    );

    return updated;
  }

  // ─── Delete ─────────────────────────────────────────

  async remove(propertyId: string, valuationId: string) {
    const existing = await this.prisma.client.propertyValuation.findFirst({
      where: { id: valuationId, propertyId },
    });

    if (!existing) {
      throw new NotFoundException({
        error: 'VALUATION_NOT_FOUND',
        message: 'Valuation not found',
      });
    }

    // Eliminación lógica (ADR-0020): sale del historial y de la última tasación; los honorarios que la citan la conservan.
    await this.prisma.client.propertyValuation.update({
      where: { id: valuationId },
      data: softDeleteData(this.tenantContext.getUserId()),
    });

    this.logger.log(
      `Valuation deleted: id=${valuationId} propertyId=${propertyId}`,
    );

    return { deleted: true };
  }

  // ─── Comparable Properties ──────────────────────────

  /**
   * Finds properties comparable to the given one based on:
   * - Same city
   * - Same property type
   * - Similar room count (±1)
   * - Excludes the current property
   * Returns each comparable with its latest valuation.
   */
  async findComparables(propertyId: string) {
    const property = await this.prisma.client.property.findFirst({
      where: { id: propertyId, ...includeDeleted() },
    });

    if (!property) {
      throw new NotFoundException({
        error: 'PROPERTY_NOT_FOUND',
        message: 'Property not found',
      });
    }

    // Build comparable filter: same city, same type, rooms ±1
    const where: any = {
      id: { not: propertyId },
      type: property.type,
    };

    if (property.city) {
      where.city = { equals: property.city, mode: 'insensitive' };
    }

    if (property.rooms !== null && property.rooms !== undefined) {
      where.rooms = {
        gte: property.rooms - 1,
        lte: property.rooms + 1,
      };
    }

    const comparables = await this.prisma.client.property.findMany({
      where,
      include: {
        valuations: {
          orderBy: { valuationDate: 'desc' },
          take: 1,
        },
      },
      take: 20,
    });

    return comparables.map((comp: any) => ({
      id: comp.id,
      title: comp.title,
      type: comp.type,
      city: comp.city,
      rooms: comp.rooms,
      area: comp.area,
      price: comp.price,
      currency: comp.currency,
      latestValuation: comp.valuations[0] ?? null,
    }));
  }

  // ─── Helpers ────────────────────────────────────────

  /** La ficha de una propiedad eliminada sigue mostrando sus tasaciones; cargarle una nueva o cambiarla, no. */
  private async ensurePropertyExists(propertyId: string, { write = false } = {}) {
    const property = await this.prisma.client.property.findFirst({
      where: { id: propertyId, ...includeDeleted() },
    });

    if (!property) {
      throw new NotFoundException({
        error: 'PROPERTY_NOT_FOUND',
        message: 'Property not found',
      });
    }
    if (write) assertNotDeleted(property, 'property');

    return property;
  }
}
