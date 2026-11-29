import {
  Injectable,
  Logger,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { MediaService } from '../../common/media/media.service';
import {
  CreatePropertySchema,
  UpdatePropertySchema,
  PropertyFilterSchema,
  CreatePropertyOperationSchema,
  TransitionPropertyStateSchema,
  PropertyState,
  ContractStatus,
  OPEN_SALES_STATUSES,
} from '@realfy/shared';
import { applyOperationTransition } from './operation-state';
import { parseOrThrow } from '../../common/validation/zod';
import { escapeLike, searchWords } from '../../common/validation/search-words';
import { rethrowExternalRefConflict, rethrowIfDeletedOwnerConflict } from '../../common/validation/external-ref';
import { includeDeleted, softDeleteData } from '../../common/prisma/soft-delete';
import { assertDeletedFilterAllowed, deletedWhere, withDeletedBy } from '../../common/prisma/deleted-filter';
import { MANAGEMENT_ROLES } from '../../common/auth/role-groups';
import { assertNotDeleted, assertPropertyActive } from '../../common/errors/assert-active';

/** Campo único → 409 cuando el valor es de una propiedad eliminada (ADR-0020). */
const DELETED_OWNER_CODES = { externalRef: 'PROPERTY_EXTERNAL_REF_BELONGS_TO_DELETED' } as const;

/** Campos de la propiedad por los que busca el listado. */
const PROPERTY_SEARCH_FIELDS = ['title', 'street', 'number', 'city'] as const;

@Injectable()
export class PropertiesService {
  private readonly logger = new Logger(PropertiesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly media: MediaService,
  ) {}

  // ─── List ───────────────────────────────────────────

  async findAll(query: unknown) {
    const filters: any = parseOrThrow(PropertyFilterSchema, query, 'Invalid filter parameters');

    // Lo eliminado se ve solo si se pide; la vista de eliminados, solo quien puede eliminar.
    assertDeletedFilterAllowed(filters.deleted, this.tenantContext.getUserRole(), MANAGEMENT_ROLES);
    const where: any = { ...deletedWhere(filters.deleted) };

    if (filters.type) where.type = { in: filters.type };
    if (filters.externalRef) where.externalRef = filters.externalRef;
    if (filters.parentPropertyId) where.parentPropertyId = filters.parentPropertyId;
    if (filters.city) where.city = { contains: filters.city, mode: 'insensitive' };
    if (filters.province) where.province = filters.province;
    // Cada palabra debe estar en el título, la calle, el número o la ciudad ("Belgrano 100").
    const words = searchWords(filters.search);
    if (words.length > 0) {
      where.AND = words.map((word) => ({
        OR: PROPERTY_SEARCH_FIELDS.map((field) => ({ [field]: { contains: escapeLike(word), mode: 'insensitive' } })),
      }));
    }

    // Price range filter on the property's display price
    if (filters.minPrice !== undefined || filters.maxPrice !== undefined) {
      where.price = {};
      if (filters.minPrice !== undefined) where.price.gte = filters.minPrice;
      if (filters.maxPrice !== undefined) where.price.lte = filters.maxPrice;
    }
    if (filters.currency) where.currency = filters.currency;

    // Area range
    if (filters.minArea !== undefined || filters.maxArea !== undefined) {
      where.area = {};
      if (filters.minArea !== undefined) where.area.gte = filters.minArea;
      if (filters.maxArea !== undefined) where.area.lte = filters.maxArea;
    }
    if (filters.minRooms !== undefined) where.rooms = { gte: filters.minRooms };
    if (filters.bedrooms !== undefined) where.bedrooms = { gte: filters.bedrooms };

    // Filter by operation type/state via nested operations
    if (filters.operationType || filters.state) {
      where.operations = { some: {} };
      if (filters.operationType) where.operations.some.operationType = { in: filters.operationType };
      if (filters.state) where.operations.some.state = { in: filters.state };
    }

    const skip = (filters.page - 1) * filters.limit;

    const [items, total] = await Promise.all([
      this.prisma.client.property.findMany({
        where,
        include: {
          operations: true,
          media: {
            where: { isPrimary: true },
            take: 1,
          },
          personRoles: {
            include: {
              person: {
                select: { id: true, firstName: true, lastName: true, deletedAt: true },
              },
            },
          },
        },
        orderBy: [{ [filters.sortBy]: filters.sortOrder }, { id: 'asc' }],
        skip,
        take: filters.limit,
      }),
      this.prisma.client.property.count({ where }),
    ]);

    return {
      items: filters.deleted === 'exclude' ? items : await withDeletedBy(this.prisma.client, items),
      total,
      page: filters.page,
      limit: filters.limit,
      totalPages: Math.ceil(total / filters.limit),
    };
  }

  // ─── Detail ─────────────────────────────────────────

  /**
   * La ficha también existe para una propiedad eliminada: los contratos, tickets y
   * liquidaciones enlazan a ella. `deletedAt` y `deletedBy` la marcan.
   */
  async findOne(id: string) {
    const property = await this.prisma.client.property.findFirst({
      where: { id, ...includeDeleted() },
      include: {
        operations: true,
        media: { orderBy: { sortOrder: 'asc' } },
        priceHistory: { orderBy: { changedAt: 'desc' } },
        personRoles: {
          include: {
            person: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
                phone: true,
                deletedAt: true,
              },
            },
          },
        },
      },
    });

    if (!property) {
      throw new NotFoundException({
        error: 'PROPERTY_NOT_FOUND',
        message: 'Property not found',
      });
    }

    const [marked] = await withDeletedBy(this.prisma.client, [property]);
    return marked;
  }

  // ─── Create ─────────────────────────────────────────

  async create(data: unknown) {
    const validated: any = parseOrThrow(CreatePropertySchema, data, 'Invalid property data');

    const tenantId = this.tenantContext.getTenantId()!;

    await this.assertValidParent(null, validated.parentPropertyId);

    let property;
    try {
      property = await this.prisma.client.property.create({
        data: {
          ...validated,
          tenantId,
        },
        include: {
          operations: true,
          media: true,
        },
      });
    } catch (err) {
      await rethrowIfDeletedOwnerConflict(err, this.prisma.client.property, validated, DELETED_OWNER_CODES, 'propertyId');
      rethrowExternalRefConflict(err, 'property');
    }

    // If price is set, create initial PriceHistory record
    if (validated.price !== undefined && validated.price !== null) {
      await this.prisma.client.priceHistory.create({
        data: {
          propertyId: property.id,
          price: validated.price,
          currency: validated.currency ?? 'ARS',
          changedByUserId: this.tenantContext.getUserId() ?? null,
          tenantId,
        },
      });
    }

    return property;
  }

  /**
   * El edificio padre debe existir en la misma inmobiliaria (el cliente con
   * filtro de tenant devuelve null para el de otra), no puede ser la propia
   * propiedad y no puede formar un ciclo (un edificio dentro de su unidad).
   */
  private async assertValidParent(propertyId: string | null, parentId?: string | null, currentParentId?: string | null) {
    if (!parentId) return;
    if (propertyId && parentId === propertyId) {
      throw new BadRequestException({
        error: 'PROPERTY_SELF_PARENT',
        message: 'A property cannot be its own parent',
      });
    }
    const parent = await this.prisma.client.property.findFirst({ where: { id: parentId, ...includeDeleted() } });
    if (!parent) {
      throw new NotFoundException({
        error: 'PARENT_PROPERTY_NOT_FOUND',
        message: 'Parent property not found',
      });
    }
    // Un edificio eliminado no recibe unidades nuevas; la unidad que ya colgaba de él no cambia.
    if (parent.id !== currentParentId) assertNotDeleted(parent, 'property');
    // Recorre la cadena de ancestros del padre buscando esta propiedad.
    let cursor: string | null = parent.parentPropertyId;
    for (let depth = 0; propertyId && cursor && depth < 50; depth++) {
      if (cursor === propertyId) {
        throw new BadRequestException({
          error: 'PROPERTY_PARENT_CYCLE',
          message: 'The parent property is already inside this property',
        });
      }
      // Los ancestros eliminados también cuentan: un ciclo a través de ellos sigue siendo un ciclo.
      const next = await this.prisma.client.property.findFirst({ where: { id: cursor, ...includeDeleted() } });
      cursor = next?.parentPropertyId ?? null;
    }
  }

  // ─── Update ─────────────────────────────────────────

  async update(id: string, data: unknown) {
    const validated: any = parseOrThrow(UpdatePropertySchema, data, 'Invalid property data');

    // Fetch existing to check existence and compare price
    const existing = await this.prisma.client.property.findFirst({
      where: { id, ...includeDeleted() },
    });

    if (!existing) {
      throw new NotFoundException({
        error: 'PROPERTY_NOT_FOUND',
        message: 'Property not found',
      });
    }

    // Una propiedad eliminada se ve en su ficha pero no se edita: 409 claro en lugar de 404.
    assertNotDeleted(existing, 'property');

    if (validated.parentPropertyId !== undefined) {
      await this.assertValidParent(id, validated.parentPropertyId, existing.parentPropertyId);
    }

    let updated;
    try {
      updated = await this.prisma.client.property.update({
        where: { id },
        data: validated,
        include: {
          operations: true,
          media: true,
        },
      });
    } catch (err) {
      await rethrowIfDeletedOwnerConflict(err, this.prisma.client.property, validated, DELETED_OWNER_CODES, 'propertyId');
      rethrowExternalRefConflict(err, 'property');
    }

    // Track price changes in PriceHistory
    const priceChanged =
      validated.price !== undefined &&
      String(validated.price) !== String(existing.price);
    const currencyChanged =
      validated.currency !== undefined &&
      validated.currency !== existing.currency;

    if (priceChanged || currencyChanged) {
      const tenantId = this.tenantContext.getTenantId()!;
      await this.prisma.client.priceHistory.create({
        data: {
          propertyId: id,
          price: validated.price ?? Number(existing.price),
          currency: validated.currency ?? existing.currency,
          changedByUserId: this.tenantContext.getUserId() ?? null,
          tenantId,
        },
      });
      this.logger.log(
        `Price history recorded: propertyId=${id} price=${validated.price ?? existing.price} currency=${validated.currency ?? existing.currency}`,
      );
    }

    return updated;
  }

  // ─── Soft Delete ────────────────────────────────────

  async softDelete(id: string) {
    const existing = await this.prisma.client.property.findFirst({
      where: { id },
    });

    if (!existing) {
      throw new NotFoundException({
        error: 'PROPERTY_NOT_FOUND',
        message: 'Property not found',
      });
    }

    const openContracts = await this.prisma.client.contract.findMany({
      where: {
        propertyId: id,
        status: { in: [ContractStatus.Activo, ContractStatus.Borrador, ContractStatus.Vencido] },
      },
      select: { id: true, status: true, startDate: true, endDate: true },
      orderBy: { startDate: 'asc' },
      take: 5,
    });

    if (openContracts.length > 0) {
      const named = openContracts
        .map(
          (c: any) =>
            `${c.status}, ${c.startDate.toISOString().slice(0, 10)} a ${c.endDate.toISOString().slice(0, 10)}`,
        )
        .join('; ');
      throw new ConflictException({
        error: 'PROPERTY_HAS_ACTIVE_CONTRACTS',
        message: `No se puede eliminar: la propiedad tiene contratos Activos, Vencidos o en Borrador (${named}). Resolvelos primero.`,
        activeContracts: openContracts.length,
        contracts: openContracts.map((c: any) => ({
          id: c.id,
          status: c.status,
          startDate: c.startDate.toISOString().slice(0, 10),
          endDate: c.endDate.toISOString().slice(0, 10),
        })),
      });
    }

    const openSales = await this.prisma.client.salesOperation.count({
      where: { propertyId: id, status: { in: [...OPEN_SALES_STATUSES] } },
    });
    if (openSales > 0) {
      throw new ConflictException({
        error: 'PROPERTY_HAS_OPEN_SALES',
        message: 'No se puede eliminar: la propiedad tiene una operación de venta abierta. Cerrala o cancelala primero.',
      });
    }

    // Los servicios conservan su estado: los procesos que los toman ignoran los de una
    // propiedad eliminada, y así se distingue un servicio pausado a mano de uno de una baja.
    // `isActive = false` por la escritura doble de la transición (ADR-0020).
    return this.prisma.client.property.update({
      where: { id },
      data: { ...softDeleteData(this.tenantContext.getUserId()), isActive: false },
    });
  }

  // ─── Operations ─────────────────────────────────────

  async addOperation(propertyId: string, data: unknown) {
    const validated: any = parseOrThrow(CreatePropertyOperationSchema, {
        ...((data as any) || {}),
        propertyId,
      }, 'Invalid operation data');

    // Check property exists
    const property = await this.prisma.client.property.findFirst({
      where: { id: propertyId, ...includeDeleted() },
    });

    if (!property) {
      throw new NotFoundException({
        error: 'PROPERTY_NOT_FOUND',
        message: 'Property not found',
      });
    }
    assertNotDeleted(property, 'property');

    // Check uniqueness — the schema has @@unique([propertyId, operationType])
    const existing = await this.prisma.client.propertyOperation.findFirst({
      where: {
        propertyId,
        operationType: validated.operationType,
      },
    });

    if (existing) {
      throw new BadRequestException({
        error: 'OPERATION_ALREADY_EXISTS',
        message: `Property already has a ${validated.operationType} operation`,
      });
    }

    const tenantId = this.tenantContext.getTenantId()!;

    return this.prisma.client.propertyOperation.create({
      data: {
        propertyId,
        operationType: validated.operationType,
        state: (validated.state as any) ?? 'Borrador',
        price: validated.price,
        currency: validated.currency,
        tenantId,
      },
    });
  }

  // ─── State Transitions ──────────────────────────────

  async transitionState(
    propertyId: string,
    operationId: string,
    data: unknown,
  ) {
    const validated: any = parseOrThrow(TransitionPropertyStateSchema, {
        ...((data as any) || {}),
        operationId,
      }, 'Invalid state transition data');

    // Fetch the operation
    const operation = await this.prisma.client.propertyOperation.findFirst({
      where: { id: operationId, propertyId },
    });

    if (!operation) {
      throw new NotFoundException({
        error: 'OPERATION_NOT_FOUND',
        message: 'Property operation not found',
      });
    }

    // Cambiar el estado de una operación (ponerla Disponible, por ejemplo) es una escritura sobre la
    // propiedad: no sobre una eliminada.
    await assertPropertyActive(this.prisma.client, propertyId);

    const fromState = operation.state as PropertyState;
    const toState = validated.toState as PropertyState;

    const updated = await applyOperationTransition(
      this.prisma.client,
      operation,
      toState,
    );

    this.logger.log(
      `State transition: operationId=${operationId} ${fromState} → ${toState}`,
    );

    return updated;
  }

  // ─── Media ──────────────────────────────────────────

  async uploadMedia(
    propertyId: string,
    file: { buffer: Buffer; mimetype: string; originalname: string },
  ) {
    // Check property exists first
    const property = await this.prisma.client.property.findFirst({
      where: { id: propertyId, ...includeDeleted() },
    });

    if (!property) {
      throw new NotFoundException({
        error: 'PROPERTY_NOT_FOUND',
        message: 'Property not found',
      });
    }
    assertNotDeleted(property, 'property');

    const tenantId = this.tenantContext.getTenantId()!;

    // Generate a unique media ID for the S3 key prefix
    const mediaId = crypto.randomUUID();
    const keyPrefix = `${tenantId}/properties/${propertyId}/${mediaId}`;

    // Upload to S3 BEFORE creating DB record — prevents orphan records on upload failure
    const processed = await this.media.processAndUpload(file, keyPrefix, { propertyPhoto: true });

    // Get current media count for sort order
    const mediaCount = await this.prisma.client.propertyMedia.count({
      where: { propertyId },
    });

    const mediaRecord = await this.prisma.client.propertyMedia.create({
      data: {
        id: mediaId,
        propertyId,
        url: processed.url,
        thumbnailUrl: processed.thumbnailUrl,
        mimeType: 'image/jpeg',
        sizeBytes: processed.sizeBytes,
        width: processed.width,
        height: processed.height,
        sortOrder: mediaCount,
        isPrimary: mediaCount === 0, // first image is primary by default
        tenantId,
      },
    });

    return mediaRecord;
  }

  async deleteMedia(propertyId: string, mediaId: string) {
    const mediaRecord = await this.prisma.client.propertyMedia.findFirst({
      where: { id: mediaId, propertyId },
    });

    if (!mediaRecord) {
      throw new NotFoundException({
        error: 'MEDIA_NOT_FOUND',
        message: 'Media not found',
      });
    }

    const tenantId = this.tenantContext.getTenantId()!;
    const keyPrefix = `${tenantId}/properties/${propertyId}/${mediaId}`;

    // Delete from S3 (best-effort) and database
    await this.media.deleteMedia(keyPrefix);
    await this.prisma.client.propertyMedia.delete({
      where: { id: mediaId },
    });

    return { deleted: true };
  }

  async reorderMedia(propertyId: string, mediaIds: string[]) {
    if (!Array.isArray(mediaIds) || mediaIds.length === 0) {
      throw new BadRequestException({
        error: 'VALIDATION_ERROR',
        message: 'mediaIds must be a non-empty array of media IDs',
      });
    }

    // Verify property exists
    const property = await this.prisma.client.property.findFirst({
      where: { id: propertyId, ...includeDeleted() },
    });

    if (!property) {
      throw new NotFoundException({
        error: 'PROPERTY_NOT_FOUND',
        message: 'Property not found',
      });
    }
    assertNotDeleted(property, 'property');

    // Update sort order for each media record
    const updates = mediaIds.map((id, index) =>
      this.prisma.client.propertyMedia.updateMany({
        where: { id, propertyId },
        data: { sortOrder: index },
      }),
    );

    await Promise.all(updates);

    return this.prisma.client.propertyMedia.findMany({
      where: { propertyId },
      orderBy: { sortOrder: 'asc' },
    });
  }
}
