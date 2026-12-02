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
import { FileService } from '../../common/files/file.service';
import { PublicMediaService } from '../../common/files/public-media.service';
import { AuditService } from '../../common/audit/audit.service';
import { lockPropertyRow } from './property-lock';
import { auditJson } from '../cash/cash.errors';
import { assertManualTransition } from './operation-state-rules';
import { parsePropertyInput } from './property-input-errors';
import {
  CreatePropertySchema,
  UpdatePropertySchema,
  PropertyFilterSchema,
  CreatePropertyOperationSchema,
  TransitionPropertyStateSchema,
  PropertyState,
  ListingStatus,
} from '@realfy/shared';
import { applyOperationTransition } from './operation-state';
import { parseOrThrow } from '../../common/validation/zod';
import { escapeLike, searchWords } from '../../common/validation/search-words';
import { rethrowExternalRefConflict, rethrowIfDeletedOwnerConflict } from '../../common/validation/external-ref';
import { includeDeleted, restoreData, softDeleteData } from '../../common/prisma/soft-delete';
import { assertDeletedFilterAllowed, deletedWhere, withDeletedBy } from '../../common/prisma/deleted-filter';
import { MANAGEMENT_ROLES } from '../../common/auth/role-groups';
import { assertNotDeleted, assertPropertyActive } from '../../common/errors/assert-active';
import { assertPropertyRemovable, lockForRemoval } from '../../common/errors/assert-person-removable';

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
    private readonly files: FileService,
    private readonly publicMedia: PublicMediaService,
    private readonly audit: AuditService,
  ) {}

  // ─── List ───────────────────────────────────────────

  async findAll(query: unknown) {
    const filters: any = parseOrThrow(PropertyFilterSchema, query, 'Invalid filter parameters');

    // Lo eliminado se ve solo si se pide; la vista de eliminados, solo quien puede eliminar.
    assertDeletedFilterAllowed(filters.deleted, this.tenantContext.getUserRoles(), MANAGEMENT_ROLES);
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
    const validated: any = parsePropertyInput(CreatePropertySchema, data, 'Invalid property data');

    const tenantId = this.tenantContext.getTenantId()!;

    await this.assertValidParent(null, validated.parentPropertyId);

    const { initialOperation, ...propertyData } = validated;

    // La propiedad, su precio inicial y su operación inicial se crean juntos: o quedan los
    // tres o no queda ninguno.
    let property;
    try {
      property = await this.prisma.client.$transaction(async (tx: any) => {
        const created = await tx.property.create({
          data: { ...propertyData, tenantId },
        });

        // If price is set, create initial PriceHistory record
        if (validated.price !== undefined && validated.price !== null) {
          await tx.priceHistory.create({
            data: {
              propertyId: created.id,
              price: validated.price,
              currency: validated.currency ?? 'ARS',
              changedByUserId: this.tenantContext.getUserId() ?? null,
              tenantId,
            },
          });
        }

        if (initialOperation) {
          await tx.propertyOperation.create({
            data: {
              propertyId: created.id,
              operationType: initialOperation.operationType,
              state: initialOperation.state ?? 'Borrador',
              price: initialOperation.price,
              currency: initialOperation.currency,
              tenantId,
            },
          });
        }

        return tx.property.findFirstOrThrow({
          where: { id: created.id },
          include: { operations: true, media: true },
        });
      });
    } catch (err) {
      await rethrowIfDeletedOwnerConflict(err, this.prisma.client.property, validated, DELETED_OWNER_CODES, 'propertyId');
      rethrowExternalRefConflict(err, 'property');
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
    const validated: any = parsePropertyInput(UpdatePropertySchema, data, 'Invalid property data');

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
      validated.price !== null &&
      String(validated.price) !== String(existing.price);
    const currencyChanged =
      validated.currency !== undefined &&
      validated.currency !== existing.currency;

    // Sin precio (nunca lo tuvo o se vació) no hay nada que registrar.
    const nextPrice = validated.price === undefined ? existing.price : validated.price;
    if ((priceChanged || currencyChanged) && nextPrice !== null) {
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

    // Los servicios conservan su estado: los procesos que los toman ignoran los de una
    // propiedad eliminada, y así se distingue un servicio pausado a mano de uno de una baja.
    // `isActive = false` por la escritura doble de la transición (ADR-0020). La comprobación y la
    // baja van en la misma transacción.
    const removed = await this.prisma.client.$transaction(async (tx: any) => {
      await lockForRemoval(tx, 'properties', existing.tenantId, id);
      await assertPropertyRemovable(tx, id);
      return tx.property.update({
        where: { id },
        data: { ...softDeleteData(this.tenantContext.getUserId()), isActive: false },
      });
    });
    // Una propiedad eliminada no se publica: sus fotos dejan el bucket público.
    await this.publicMedia.syncPropertyQuietly(id);
    return removed;
  }

  // ─── Restore ────────────────────────────────────────

  /**
   * Restaura una propiedad eliminada (ADR-0020). En una transacción y con su fila bloqueada primero (el mismo
   * bloqueo que la baja): dos restauraciones o una baja simultáneas se turnan, y la segunda restauración ve la
   * propiedad viva y responde 409 `PROPERTY_NOT_DELETED`.
   *
   * - La propiedad vuelve con sus fotos, titularidades y servicios tal como estaban (la baja no los toca).
   * - Sus operaciones vuelven en el estado que tenían: la baja tampoco los cambia, y un estado no ocupa nada por
   *   sí solo (los contratos y las ventas abiertas ya impedían la baja).
   * - No se republica sola: los avisos que estaban Publicados (en el micrositio o en un portal) quedan Pausados.
   *   Volver a publicarlos es una decisión de quien la restaura.
   * - Si su edificio sigue eliminado, se restaura igual y la ficha lo muestra marcado.
   *
   * La referencia externa es única también entre lo eliminado, así que otra propiedad viva no puede tenerla; si
   * igual pasara, 409 `PROPERTY_RESTORE_CONFLICT` sin cambiar nada. Otra inmobiliaria: 404.
   */
  async restore(id: string) {
    const tenantId = this.tenantContext.getTenantId()!;
    const userId = this.tenantContext.getUserId();
    const outcome = await this.prisma.client.$transaction(async (tx: any) => {
      await lockForRemoval(tx, 'properties', tenantId, id);
      const property = await tx.property.findFirst({
        where: { id, ...includeDeleted() },
        include: { listings: true, operations: true, parent: { select: { id: true, deletedAt: true } } },
      });
      if (!property) throw new NotFoundException({ error: 'PROPERTY_NOT_FOUND', message: 'Property not found' });
      if (!property.deletedAt) {
        throw new ConflictException({
          error: 'PROPERTY_NOT_DELETED',
          message: 'La propiedad no está eliminada: no hay nada que restaurar.',
          propertyId: id,
        });
      }
      if (property.externalRef) {
        const twin = await tx.property.findFirst({
          where: { externalRef: property.externalRef, id: { not: id } },
          select: { id: true, title: true },
        });
        if (twin) {
          throw new ConflictException({
            error: 'PROPERTY_RESTORE_CONFLICT',
            message: 'Otra propiedad activa ya usa esa referencia externa: resolvelo antes de restaurar.',
            field: 'externalRef',
            conflictingProperty: twin,
          });
        }
      }

      await tx.property.update({ where: { id, ...includeDeleted() }, data: { ...restoreData(), isActive: true } });
      const published = property.listings.filter((l: { status: string }) => l.status === ListingStatus.Publicado);
      if (published.length > 0) {
        await tx.propertyListing.updateMany({
          where: { id: { in: published.map((l: { id: string }) => l.id) } },
          data: { status: ListingStatus.Pausado, updatedByUserId: userId ?? null },
        });
        // Cada aviso deja su registro, como la baja deja el de cada parte que cae.
        for (const l of published as Array<{ id: string; portal: string; operationType: string }>) {
          await this.audit.record(tx, {
            action: 'UPDATE',
            entity: 'PropertyListing',
            entityId: l.id,
            before: { id: l.id, portal: l.portal, operationType: l.operationType, status: ListingStatus.Publicado },
            after: { id: l.id, portal: l.portal, operationType: l.operationType, status: ListingStatus.Pausado },
            metadata: { operation: 'properties.restore-cascade', propertyId: id },
          });
        }
      }
      const listingsPaused = published.map((l: { id: string; portal: string; operationType: string }) => ({
        id: l.id,
        portal: l.portal,
        operationType: l.operationType,
      }));
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Property',
        entityId: id,
        before: { id, deletedAt: property.deletedAt, deletedById: property.deletedById, isActive: property.isActive },
        after: { id, deletedAt: null, deletedById: null, isActive: true },
        metadata: { operation: 'properties.restore', listingsPaused },
      });
      return {
        propertyId: id,
        listingsPaused,
        operations: property.operations.map((o: { operationType: string; state: string }) => ({
          operationType: o.operationType,
          state: o.state,
        })),
        parentDeleted: !!property.parent?.deletedAt,
      };
    });
    // Los avisos vuelven pausados, así que no hay copias públicas; la pasada deja el estado coherente igual.
    await this.publicMedia.syncPropertyQuietly(id);
    this.logger.log(`Property restored: propertyId=${id} listingsPaused=${outcome.listingsPaused.length}`);
    return { ...outcome, property: await this.findOne(id) };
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
        error: 'OPERATION_ALREADY_EXISTS', params: { operationType: validated.operationType },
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

    const toState = validated.toState as PropertyState;

    // La lectura, las reglas, el cambio y la auditoría van en la misma transacción.
    const { updated, fromState } = await this.prisma.client.$transaction(async (tx: any) => {
      await this.lockProperty(tx, propertyId);
      const operation = await tx.propertyOperation.findFirst({
        where: { id: operationId, propertyId },
      });

      if (!operation) {
        throw new NotFoundException({
          error: 'OPERATION_NOT_FOUND',
          message: 'Property operation not found',
        });
      }

      // La máquina de estados primero (400 INVALID_TRANSITION) y después lo que dicen los contratos y las ventas (409).
      const result = await applyOperationTransition(tx, operation, toState, () =>
        assertManualTransition(tx, operation, toState),
      );
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'PropertyOperation',
        entityId: operationId,
        before: auditJson(operation),
        after: auditJson(result),
        metadata: { operation: 'property-operation-transition', propertyId },
      });
      return { updated: result, fromState: operation.state as PropertyState };
    });

    this.logger.log(
      `State transition: operationId=${operationId} ${fromState} → ${toState}`,
    );
    // Una operación que deja de estar disponible retira las fotos públicas; una que vuelve a estarlo las publica.
    await this.publicMedia.syncPropertyQuietly(propertyId);

    return updated;
  }

  // ─── Media ──────────────────────────────────────────

  /** Bloquea la propiedad hasta el commit: las altas, bajas y reordenamientos de fotos y los cambios de estado de una misma propiedad se turnan. */
  private async lockProperty(tx: any, propertyId: string) {
    const tenantId = this.tenantContext.getTenantId()!;
    if (!(await lockPropertyRow(tx, propertyId, tenantId))) {
      // No está viva: si existe eliminada es el 409 de las demás escrituras; si no existe, 404.
      const row = await tx.property.findFirst({ where: { id: propertyId, ...includeDeleted() } });
      if (!row) throw new NotFoundException({ error: 'PROPERTY_NOT_FOUND', message: 'Property not found' });
      assertNotDeleted(row, 'property');
    }
  }

  /** Deja la galería con posiciones 0..n-1 en su orden actual y con una sola portada: la primera. */
  private async normalizeGallery(tx: any, propertyId: string) {
    const items = await tx.propertyMedia.findMany({
      where: { propertyId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    for (const [index, item] of items.entries()) {
      if (item.sortOrder !== index || item.isPrimary !== (index === 0)) {
        await tx.propertyMedia.updateMany({
          where: { id: item.id, propertyId },
          data: { sortOrder: index, isPrimary: index === 0 },
        });
      }
    }
  }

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

    // El archivo se guarda cifrado en el almacén ANTES de crear la fila: así una imagen ilegible no deja registros a medias.
    const stored = await this.files.store({
      purpose: 'PropertyPhoto',
      ownerId: propertyId,
      content: file.buffer,
      originalName: file.originalname,
    });

    try {
      const created = await this.prisma.client.$transaction(async (tx: any) => {
        await this.lockProperty(tx, propertyId);
        const original = await tx.storedFile.findFirstOrThrow({
          where: { id: stored.id },
          select: { sizeBytes: true, width: true, height: true, mimeType: true },
        });
        // Siguiente posición: el máximo + 1 (no la cantidad, que se repite después de un borrado).
        const last = await tx.propertyMedia.aggregate({ where: { propertyId }, _max: { sortOrder: true } });
        const row = await tx.propertyMedia.create({
          data: {
            propertyId,
            fileId: stored.id,
            thumbFileId: stored.thumbnailId,
            mimeType: original.mimeType,
            sizeBytes: original.sizeBytes,
            width: original.width,
            height: original.height,
            sortOrder: (last._max.sortOrder ?? -1) + 1,
            isPrimary: false,
            tenantId,
          },
        });
        // La portada es siempre la primera y es única: si la galería estaba vacía (o sin portada), la fija acá.
        await this.normalizeGallery(tx, propertyId);
        return tx.propertyMedia.findFirstOrThrow({ where: { id: row.id } });
      });
      // Si la propiedad está publicada, la foto nueva también tiene su copia pública.
      await this.publicMedia.syncPropertyQuietly(propertyId);
      return created;
    } catch (err) {
      // Sin fila en la base el archivo queda sin dueño: se da de baja (no se puede abrir sin su fila de negocio).
      await this.files.remove(stored.id).catch((cleanupErr: unknown) => {
        this.logger.error(`Archivo de foto sin fila (la base falló y no se pudo dar de baja): archivo=${stored.id}`, String(cleanupErr));
      });
      throw err;
    }
  }

  async deleteMedia(propertyId: string, mediaId: string) {
    // Primero la base (con la portada ya reasignada y la auditoría) y recién después el almacén.
    const removed = await this.prisma.client.$transaction(async (tx: any) => {
      await this.lockProperty(tx, propertyId);
      const mediaRecord = await tx.propertyMedia.findFirst({ where: { id: mediaId, propertyId } });
      if (!mediaRecord) {
        throw new NotFoundException({ error: 'MEDIA_NOT_FOUND', message: 'Media not found' });
      }
      await tx.propertyMedia.delete({ where: { id: mediaId } });
      await this.normalizeGallery(tx, propertyId);
      await this.audit.record(tx, {
        action: 'DELETE',
        entity: 'PropertyMedia',
        entityId: mediaId,
        before: auditJson(mediaRecord),
        metadata: { operation: 'property-media-delete', propertyId },
      });
      // La fila y su archivo (con la miniatura) caen en la misma transacción; un archivo que ya no existe no frena la baja.
      if (mediaRecord.fileId) {
        await this.files.remove(mediaRecord.fileId, tx).catch((err: unknown) => {
          if (!(err instanceof NotFoundException)) throw err;
        });
      }
      return mediaRecord;
    });

    // La foto ya no existe para el producto y su archivo ya está dado de baja; su copia pública se retira abajo.
    // Una foto anterior al almacén (sin `fileId`) conserva su objeto: lo migra o purga S8/S9.
    if (!removed.fileId) {
      // Foto anterior al almacén: su objeto en claro se quita como hasta ahora hasta que S8 migre las existentes.
      const keyPrefix = `${this.tenantContext.getTenantId()!}/properties/${propertyId}/${mediaId}`;
      await this.media.deleteMedia(keyPrefix).catch((err: unknown) => {
        this.logger.error(`Archivo huérfano de foto (borrada en la base, el almacenamiento falló): ${keyPrefix}`, String(err));
      });
    }
    await this.publicMedia.syncPropertyQuietly(propertyId);

    return { deleted: true };
  }

  async reorderMedia(propertyId: string, mediaIds: string[]) {
    if (!Array.isArray(mediaIds) || mediaIds.length === 0) {
      throw new BadRequestException({
        error: 'VALIDATION_ERROR',
        message: 'mediaIds must be a non-empty array of media IDs',
      });
    }

    return this.prisma.client.$transaction(async (tx: any) => {
      await this.lockProperty(tx, propertyId);

      // El orden pedido manda y la primera imagen es la portada; las que el pedido no nombra
      // (o que no son de esta propiedad, o se borraron mientras tanto) quedan al final en su orden actual.
      const current = await tx.propertyMedia.findMany({
        where: { propertyId },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      });
      const known = new Set(current.map((m: any) => m.id));
      const requested = [...new Set(mediaIds)].filter((id) => known.has(id));
      const ordered = [
        ...requested,
        ...current.map((m: any) => m.id).filter((id: string) => !requested.includes(id)),
      ];

      for (const [index, id] of ordered.entries()) {
        await tx.propertyMedia.updateMany({
          where: { id, propertyId },
          data: { sortOrder: index, isPrimary: index === 0 },
        });
      }

      return tx.propertyMedia.findMany({
        where: { propertyId },
        orderBy: { sortOrder: 'asc' },
      });
    });
  }
}
