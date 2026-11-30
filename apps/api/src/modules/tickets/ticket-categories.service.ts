import {
  Injectable,
  Logger,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import {
  CreateTicketCategorySchema,
  UpdateTicketCategorySchema,
} from '@realfy/shared';
import { parseOrThrow } from '../../common/validation/zod';
import { softDeleteData } from '../../common/prisma/soft-delete';

@Injectable()
export class TicketCategoriesService {
  private readonly logger = new Logger(TicketCategoriesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  // ─── Create ───────────────────────────────────────────

  async create(body: unknown) {
    const validated: any = parseOrThrow(CreateTicketCategorySchema, body, 'Invalid category data');

    const tenantId = this.tenantContext.getTenantId()!;

    // Check for duplicate name within tenant
    const existing = await this.prisma.client.ticketCategory.findFirst({
      where: { tenantId, name: validated.name },
    });
    if (existing && !existing.isActive) {
      // Recrear una categoría pausada la reactiva con los datos nuevos. Una eliminada no se encuentra acá (ADR-0020):
      // su nombre queda libre y se crea otra.
      const reactivated = await this.prisma.client.ticketCategory.update({
        where: { id: existing.id },
        data: {
          isActive: true,
          // Lo que el cliente no manda se conserva; null borra el icono o el color.
          icon: wasSent(body, 'icon') ? validated.icon ?? null : existing.icon,
          color: wasSent(body, 'color') ? validated.color ?? null : existing.color,
          sortOrder: wasSent(body, 'sortOrder') ? validated.sortOrder : existing.sortOrder,
        },
      });
      this.logger.log(`Category reactivated: id=${reactivated.id}, name=${reactivated.name}`);
      return reactivated;
    }
    if (existing) {
      throw new BadRequestException({
        error: 'DUPLICATE_CATEGORY', params: { name: validated.name },
        message: `Category "${validated.name}" already exists`,
      });
    }

    const category = await this.prisma.client.ticketCategory.create({
      data: {
        tenantId,
        name: validated.name,
        icon: validated.icon ?? null,
        color: validated.color ?? null,
        sortOrder: validated.sortOrder ?? 0,
      },
    });

    this.logger.log(`Category created: id=${category.id}, name=${category.name}`);
    return category;
  }

  // ─── List ─────────────────────────────────────────────

  async findAll(activeOnly = true) {
    const where: any = {};
    if (activeOnly) {
      where.isActive = true;
    }

    return this.prisma.client.ticketCategory.findMany({
      where,
      orderBy: { sortOrder: 'asc' },
    });
  }

  // ─── Update ───────────────────────────────────────────

  async update(id: string, body: unknown) {
    const validated: any = parseOrThrow(UpdateTicketCategorySchema, body, 'Invalid category data');

    const existing = await this.prisma.client.ticketCategory.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException({
        error: 'CATEGORY_NOT_FOUND',
        message: `Category ${id} not found`,
      });
    }

    const category = await this.prisma.client.ticketCategory.update({
      where: { id },
      data: validated,
    });

    this.logger.log(`Category updated: id=${category.id}`);
    return category;
  }

  // ─── Soft Delete ──────────────────────────────────────

  /**
   * Eliminación lógica (ADR-0020): `deletedAt` y `deletedById`, y `isActive = false` por la escritura doble. Sale de
   * los listados y de las altas de reclamos, y su nombre queda libre (único parcial); los reclamos que ya la tenían la
   * siguen mostrando. No se reactiva. Pausar es `PATCH { isActive: false }`.
   */
  async softDelete(id: string) {
    const existing = await this.prisma.client.ticketCategory.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException({
        error: 'CATEGORY_NOT_FOUND',
        message: `Category ${id} not found`,
      });
    }

    const category = await this.prisma.client.ticketCategory.update({
      where: { id },
      data: { ...softDeleteData(this.tenantContext.getUserId()), isActive: false },
    });

    this.logger.log(`Category soft-deleted: id=${category.id}`);
    return category;
  }
}

/** El cliente mandó el campo (aunque sea null): el esquema rellena los que faltan con valores por defecto. */
function wasSent(body: unknown, key: string): boolean {
  return typeof body === 'object' && body !== null && key in body && (body as Record<string, unknown>)[key] !== undefined;
}
