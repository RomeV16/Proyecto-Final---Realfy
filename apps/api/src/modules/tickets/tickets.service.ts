import { PROVIDER_ROLE_AND_PROFILE } from '../providers/provider-removal';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { assertNotDeleted, assertPersonsActive, assertPropertyActive } from '../../common/errors/assert-active';
import { includeDeleted } from '../../common/prisma/soft-delete';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { MediaService } from '../../common/media/media.service';
import { TicketNotificationService } from './ticket-notification.service';
import {
  CreateTicketSchema,
  UpdateTicketSchema,
  TicketFilterSchema,
  TransitionTicketStatusSchema,
  CreateTicketCommentSchema,
  AssignProviderSchema,
  UpdateTicketCostSchema,
  TICKET_IMAGE_TYPES,
  ticketMachine,
  ticketTransitionBlock,
  getValidTicketTransitions,
  TICKET_SLA_HOURS,
  TicketStatus,
  TicketPriority,
  normalizeTimeZone,
  UserRole,
  hasAnyUserRole,
  sortUserRoles,
} from '@realfy/shared';
import { SUPPORT_ROLES } from '../../common/auth/role-groups';
import { assertTransition } from '../../common/errors/assert-transition';
import { parseOrThrow } from '../../common/validation/zod';

/** Estados en los que el plazo de respuesta ya no corre. */
const CLOSED_STATUSES: TicketStatus[] = [
  TicketStatus.Resuelto,
  TicketStatus.Cerrado,
  TicketStatus.Cancelado,
];

type TicketGroup = 'overdue' | 'open' | 'closed';
const GROUP_ORDER: TicketGroup[] = ['overdue', 'open', 'closed'];

/** Texto de los comentarios que llevan las fotos del alta. */
const CREATION_PHOTO_TEXT = 'Foto adjunta';

const conflict = (error: string, message: string) => new ConflictException({ error, message });

@Injectable()
export class TicketsService {
  private readonly logger = new Logger(TicketsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly media: MediaService,
    private readonly ticketNotifications: TicketNotificationService,
  ) {}

  // ─── SLA Computation ──────────────────────────────────

  /**
   * Compute the SLA deadline for a ticket based on priority and tenant timezone.
   * Returns null for Baja priority (no SLA).
   */
  async computeSlaDeadline(
    priority: TicketPriority,
    tenantId: string,
  ): Promise<Date | null> {
    const hours = TICKET_SLA_HOURS[priority];
    if (hours === null) return null;

    // Look up tenant timezone
    const tenant = await this.prisma.baseClient.tenant.findUnique({
      where: { id: tenantId },
      select: { timezone: true },
    });
    const timezone = normalizeTimeZone(tenant?.timezone);

    // Get current time in tenant's timezone, add SLA hours, convert back to UTC
    const now = new Date();
    // Create a date formatter for the tenant timezone to get the offset
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    // We compute SLA as: now + hours (simple UTC addition for business hour counting)
    // The timezone is stored for display purposes — SLA deadline stored in UTC
    const deadline = new Date(now.getTime() + hours * 60 * 60 * 1000);
    this.logger.debug(
      `SLA computed: priority=${priority}, hours=${hours}, timezone=${timezone}, deadline=${deadline.toISOString()}`,
    );
    return deadline;
  }

  // ─── Create ───────────────────────────────────────────

  async create(body: unknown) {
    const validated: any = parseOrThrow(CreateTicketSchema, body, 'Invalid ticket data');

    const tenantId = this.tenantContext.getTenantId()!;
    const userId = this.tenantContext.getUserId()!;

    // Verify property exists and belongs to tenant (también entre lo eliminado: así el error
    // es PROPERTY_INACTIVE y no un 404)
    const property = await this.prisma.client.property.findUnique({
      where: { id: validated.propertyId, ...includeDeleted() },
      select: { id: true },
    });
    if (!property) {
      throw new NotFoundException({
        error: 'PROPERTY_NOT_FOUND',
        message: `Property ${validated.propertyId} not found`,
      });
    }

    await assertPropertyActive(this.prisma.client, validated.propertyId);

    // Verify category belongs to tenant if provided
    if (validated.categoryId) {
      const category = await this.prisma.client.ticketCategory.findUnique({
        where: { id: validated.categoryId },
        select: { id: true, tenantId: true },
      });
      if (!category) {
        throw new NotFoundException({
          error: 'CATEGORY_NOT_FOUND',
          message: `Category ${validated.categoryId} not found`,
        });
      }
    }

    if (validated.assignedToUserId) {
      await this.assertAssignable(validated.assignedToUserId, tenantId);
    }

    const contractId = await this.resolveContract(validated.propertyId, validated.contractId);

    const slaDeadline = await this.computeSlaDeadline(
      validated.priority,
      tenantId,
    );

    // If assignee provided, start in Asignado state
    const status = validated.assignedToUserId
      ? TicketStatus.Asignado
      : TicketStatus.Abierto;

    const ticket = await this.prisma.client.ticket.create({
      data: {
        tenantId,
        propertyId: validated.propertyId,
        contractId,
        categoryId: validated.categoryId ?? null,
        createdByUserId: userId,
        assignedToUserId: validated.assignedToUserId ?? null,
        title: validated.title,
        description: validated.description ?? null,
        status,
        priority: validated.priority,
        slaDeadline,
        visibleToTenant: validated.visibleToTenant,
      },
      include: {
        property: { select: { id: true, title: true, street: true, number: true, city: true, deletedAt: true } },
        category: true,
        createdBy: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        assignedTo: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });

    this.logger.log(
      `Ticket created: id=${ticket.id}, status=${ticket.status}, priority=${ticket.priority}`,
    );
    if (ticket.assignedToUserId) {
      this.notifyAssignee({ id: ticket.id, tenantId, title: ticket.title }, ticket.assignedToUserId, userId);
    }
    return ticket;
  }

  /**
   * Contrato al que se imputa el gasto del ticket: el indicado (de esa propiedad) o,
   * sin él, el único vigente de la propiedad; null si hay varios o ninguno.
   */
  private async resolveContract(propertyId: string, contractId?: string | null): Promise<string | null> {
    if (contractId) {
      const contract = await this.prisma.client.contract.findFirst({
        where: { id: contractId },
        select: { id: true, propertyId: true },
      });
      if (!contract) {
        throw new NotFoundException({ error: 'CONTRACT_NOT_FOUND', message: `Contract ${contractId} not found` });
      }
      if (contract.propertyId !== propertyId) {
        throw new BadRequestException({ error: 'PROPERTY_MISMATCH', message: 'The contract belongs to another property' });
      }
      return contract.id;
    }
    const active = await this.prisma.client.contract.findMany({
      where: { propertyId, status: 'Activo' },
      select: { id: true },
      orderBy: [{ startDate: 'desc' }, { id: 'asc' }],
      take: 2,
    });
    return active.length === 1 ? active[0].id : null;
  }

  /** Usuarios a los que se puede asignar un ticket: personal activo con algún rol que gestiona tickets entre los suyos. */
  async listAssignableUsers() {
    const tenantId = this.tenantContext.getTenantId()!;
    const users = await this.prisma.client.user.findMany({
      where: { tenantId, isActive: true, roles: { hasSome: [...SUPPORT_ROLES] } },
      select: { id: true, firstName: true, lastName: true, role: true, roles: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }],
    });
    return users.map((u) => ({ ...u, roles: sortUserRoles(u.roles) }));
  }

  /** El responsable existe, está activo, es de la misma inmobiliaria y gestiona tickets. */
  private async assertAssignable(userId: string, tenantId: string) {
    const assignee = await this.prisma.client.user.findFirst({
      where: { id: userId, tenantId },
      select: { id: true, isActive: true, roles: true },
    });
    if (!assignee) {
      throw new NotFoundException({
        error: 'USER_NOT_FOUND',
        message: `User ${userId} not found`,
      });
    }
    if (!assignee.isActive) {
      throw new BadRequestException({
        error: 'USER_INACTIVE',
        message: 'The user is not active and can not be assigned',
      });
    }
    if (!hasAnyUserRole(assignee.roles, SUPPORT_ROLES)) {
      throw new BadRequestException({
        error: 'USER_CANNOT_MANAGE_TICKETS',
        message: 'The user can not manage tickets',
      });
    }
  }

  /** Aviso al inquilino que abrió el ticket cuando cambia de estado por fuera de `transition`. */
  private notifyTenantOfStatus(
    before: { id: string; tenantId: string; propertyId: string; createdByPersonId: string | null; visibleToTenant: boolean; status: string },
    title: string,
    to: string,
  ) {
    const ref = { id: before.id, tenantId: before.tenantId, title, propertyId: before.propertyId, createdByPersonId: before.createdByPersonId, visibleToTenant: before.visibleToTenant };
    this.ticketNotifications
      .notifyInquilinoOnStatusChange(ref, before.status, to)
      .catch((err) => this.logger.error('Status notification failed', { ticketId: before.id, error: (err as Error).message }));
  }

  /** Aviso interno al responsable; no hace fallar la operación. */
  private notifyAssignee(
    ticket: { id: string; tenantId: string; title: string },
    assigneeId: string,
    actorId: string | null,
  ) {
    if (assigneeId === actorId) return;
    this.ticketNotifications
      .notifyAssignee(ticket, assigneeId)
      .catch((err) =>
        this.logger.error('Assignment notification failed', { ticketId: ticket.id, error: (err as Error).message }),
      );
  }

  // ─── List ─────────────────────────────────────────────

  async findAll(query: unknown) {
    const filters: any = parseOrThrow(TicketFilterSchema, query, 'Invalid filter parameters');

    const { page, limit, q, open, ...where } = filters;

    // Build Prisma where clause
    const prismaWhere: any = {};
    if (where.status) prismaWhere.status = where.status;
    // Abiertos: lo que no terminó. Con un estado además pedido, valen los dos filtros.
    if (open) {
      prismaWhere.status = where.status
        ? { in: [where.status].filter((status) => !CLOSED_STATUSES.includes(status)) }
        : { notIn: CLOSED_STATUSES };
      // Lo mismo que cuenta el panel de inicio: los tickets de propiedades eliminadas no están entre los abiertos.
      prismaWhere.property = { deletedAt: null };
    }
    if (where.priority) prismaWhere.priority = where.priority;
    if (where.assignedToUserId)
      prismaWhere.assignedToUserId = where.assignedToUserId;
    if (where.propertyId) prismaWhere.propertyId = where.propertyId;
    if (where.categoryId) prismaWhere.categoryId = where.categoryId;
    if (q) {
      prismaWhere.OR = [
        { title: { contains: q, mode: 'insensitive' } },
        { description: { contains: q, mode: 'insensitive' } },
      ];
    }

    // El orden es global: vencidos, abiertos y cerrados, y dentro de cada grupo lo más
    // urgente primero. Se pagina sobre ese orden, no dentro de cada página.
    const now = new Date();
    const groupWhere: Record<TicketGroup, any> = {
      overdue: { AND: [prismaWhere, { status: { notIn: CLOSED_STATUSES }, slaDeadline: { lt: now } }] },
      open: {
        AND: [
          prismaWhere,
          { status: { notIn: CLOSED_STATUSES }, OR: [{ slaDeadline: null }, { slaDeadline: { gte: now } }] },
        ],
      },
      closed: { AND: [prismaWhere, { status: { in: CLOSED_STATUSES } }] },
    };
    const groupOrder: Record<TicketGroup, any[]> = {
      overdue: [{ priority: 'asc' }, { slaDeadline: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
      open: [{ priority: 'asc' }, { slaDeadline: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
      closed: [{ updatedAt: 'desc' }, { id: 'asc' }],
    };
    const include = {
      property: { select: { id: true, title: true, street: true, number: true, city: true, deletedAt: true } },
      category: { select: { id: true, name: true, color: true, icon: true } },
      createdBy: { select: { id: true, firstName: true, lastName: true } },
      assignedTo: { select: { id: true, firstName: true, lastName: true } },
    };

    const counts = await Promise.all(
      GROUP_ORDER.map((g) => this.prisma.client.ticket.count({ where: groupWhere[g] })),
    );
    const total = counts.reduce((sum, n) => sum + n, 0);

    const start = (page - 1) * limit;
    const end = start + limit;
    const data: any[] = [];
    let offset = 0;
    for (let i = 0; i < GROUP_ORDER.length; i++) {
      const group = GROUP_ORDER[i];
      const groupStart = offset;
      const groupEnd = offset + counts[i];
      offset = groupEnd;
      const from = Math.max(start, groupStart);
      const to = Math.min(end, groupEnd);
      if (from >= to) continue;
      const rows = await this.prisma.client.ticket.findMany({
        where: groupWhere[group],
        orderBy: groupOrder[group],
        skip: from - groupStart,
        take: to - from,
        include,
      });
      for (const row of rows) data.push({ ...row, group });
    }

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        groupTotals: { overdue: counts[0], open: counts[1], closed: counts[2] },
      },
    };
  }

  // ─── Detail ───────────────────────────────────────────

  async findOne(id: string) {
    const ticket = await this.prisma.client.ticket.findUnique({
      where: { id },
      include: {
        property: { select: { id: true, title: true, street: true, number: true, city: true, deletedAt: true } },
        category: true,
        createdBy: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        createdByPerson: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        assignedTo: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        comments: {
          orderBy: { createdAt: 'asc' },
          include: {
            user: {
              select: { id: true, firstName: true, lastName: true },
            },
            person: {
              select: { id: true, firstName: true, lastName: true },
            },
            attachments: true,
          },
        },
        provider: {
          select: { id: true, firstName: true, lastName: true, deletedAt: true },
        },
        preauthorizedBy: {
          select: { id: true, firstName: true, lastName: true, deletedAt: true },
        },
        contract: { select: { id: true, status: true } },
        quotes: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          include: {
            provider: { select: { id: true, firstName: true, lastName: true, deletedAt: true } },
            approvedBy: { select: { id: true, firstName: true, lastName: true, deletedAt: true } },
          },
        },
      },
    });

    if (!ticket) {
      throw new NotFoundException({
        error: 'TICKET_NOT_FOUND',
        message: `Ticket ${id} not found`,
      });
    }

    // Append valid transitions for the current state
    const validTransitions = getValidTicketTransitions(
      ticket.status as TicketStatus,
    );

    return { ...ticket, validTransitions };
  }

  // ─── Update ───────────────────────────────────────────

  async update(id: string, body: unknown) {
    const validated: any = parseOrThrow(UpdateTicketSchema, body, 'Invalid ticket data');

    // Check ticket exists
    const existing = await this.prisma.client.ticket.findUnique({
      where: { id },
      select: { id: true, tenantId: true, priority: true, status: true, assignedToUserId: true, propertyId: true, createdByPersonId: true, visibleToTenant: true },
    });
    if (!existing) {
      throw new NotFoundException({
        error: 'TICKET_NOT_FOUND',
        message: `Ticket ${id} not found`,
      });
    }

    const newAssigneeId: string | null = validated.assignedToUserId ?? null;
    if (newAssigneeId) {
      await this.assertAssignable(newAssigneeId, existing.tenantId);
    }

    // If priority changed, recalculate SLA deadline
    let slaDeadline: Date | null | undefined;
    if (
      validated.priority !== undefined &&
      validated.priority !== existing.priority
    ) {
      slaDeadline = await this.computeSlaDeadline(
        validated.priority,
        existing.tenantId,
      );
    }

    const updateData: any = { ...validated };
    if (slaDeadline !== undefined) {
      updateData.slaDeadline = slaDeadline;
    }
    // Como en el alta: un ticket abierto al que se le da responsable pasa a Asignado.
    if (newAssigneeId && existing.status === TicketStatus.Abierto) {
      updateData.status = TicketStatus.Asignado;
    }

    const ticket = await this.prisma.client.ticket.update({
      where: { id },
      data: updateData,
      include: {
        property: { select: { id: true, title: true, street: true, number: true, city: true, deletedAt: true } },
        category: true,
        createdBy: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        assignedTo: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });

    this.logger.log(`Ticket updated: id=${ticket.id}`);
    if (updateData.status === TicketStatus.Asignado) {
      this.notifyTenantOfStatus(existing, ticket.title, TicketStatus.Asignado);
    }
    if (newAssigneeId && newAssigneeId !== existing.assignedToUserId) {
      this.notifyAssignee(
        { id: ticket.id, tenantId: existing.tenantId, title: ticket.title },
        newAssigneeId,
        this.tenantContext.getUserId() ?? null,
      );
    }
    return ticket;
  }

  // ─── State Transition ─────────────────────────────────

  async transition(id: string, body: unknown) {
    const validated: any = parseOrThrow(TransitionTicketStatusSchema, body, 'Invalid transition data');

    const ticket = await this.prisma.client.ticket.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        tenantId: true,
        title: true,
        propertyId: true,
        createdByPersonId: true,
        providerId: true,
        estimatedAmount: true,
        visibleToTenant: true,
      },
    });
    if (!ticket) {
      throw new NotFoundException({
        error: 'TICKET_NOT_FOUND',
        message: `Ticket ${id} not found`,
      });
    }

    const currentStatus = ticket.status as TicketStatus;
    const targetStatus = validated.status as TicketStatus;

    assertTransition(ticketMachine, currentStatus, targetStatus);
    this.assertTransitionPreconditions(ticket, targetStatus);

    // Un caso con pagos al proveedor no se cancela: el dinero ya salió de la caja.
    if (targetStatus === TicketStatus.Cancelado) {
      const payments = await this.prisma.client.cashMovement.count({
        where: { sourceType: 'Ticket', sourceId: id },
      });
      if (payments > 0) {
        throw new ConflictException({
          error: 'TICKET_HAS_PAYMENTS',
          message: 'A ticket with provider payments can not be cancelled',
        });
      }
    }

    // Record timestamps for specific states
    const updateData: any = { status: targetStatus };
    if (targetStatus === TicketStatus.Resuelto) {
      updateData.resolvedAt = new Date();
    }
    if (targetStatus === TicketStatus.Cerrado) {
      updateData.closedAt = new Date();
    }
    // On reopen, clear resolved/closed timestamps
    if (targetStatus === TicketStatus.Reabierto) {
      updateData.resolvedAt = null;
      updateData.closedAt = null;
    }

    const updated = await this.prisma.client.ticket.update({
      where: { id },
      data: updateData,
      include: {
        property: { select: { id: true, title: true, street: true, number: true, city: true, deletedAt: true } },
        category: true,
        createdBy: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        assignedTo: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });

    this.logger.log(
      `Ticket transitioned: id=${id}, ${currentStatus} → ${targetStatus}`,
    );

    // Notify inquilino on status change (non-blocking)
    this.ticketNotifications
      .notifyInquilinoOnStatusChange(
        { id, tenantId: ticket.tenantId, title: ticket.title, propertyId: ticket.propertyId, createdByPersonId: ticket.createdByPersonId, visibleToTenant: ticket.visibleToTenant },
        currentStatus,
        targetStatus,
      )
      .catch((err) =>
        this.logger.error('Status notification failed', { ticketId: id, error: (err as Error).message }),
      );

    const validTransitions = getValidTicketTransitions(targetStatus);
    return { ...updated, validTransitions };
  }

  /**
   * El cambio de estado genérico no lleva a los estados de presupuesto (se llega cargando
   * y aprobando el presupuesto) y exige proveedor o estimado donde corresponde.
   */
  private assertTransitionPreconditions(
    ticket: { providerId?: string | null; estimatedAmount?: unknown },
    target: TicketStatus,
  ) {
    const block = ticketTransitionBlock(target, ticket);
    if (!block) return;
    const messages = {
      TICKET_USE_OWN_FLOW: 'This status is reached by loading and approving a quote, not by a generic status change',
      TICKET_NEEDS_PROVIDER: 'Assign a provider before moving the ticket to this status',
      TICKET_NEEDS_ESTIMATE: 'Record the estimated cost before asking for the authorization',
    };
    throw conflict(block, messages[block]);
  }

  // ─── Comments ─────────────────────────────────────────

  async addComment(ticketId: string, body: unknown, file?: Express.Multer.File) {
    return this.saveComment(ticketId, body, file, { notify: true, inheritVisibility: false });
  }

  /**
   * Foto adjunta al abrir el ticket: queda como comentario con la visibilidad del ticket
   * (interno → nota interna; visible → visible) y no avisa al inquilino, para que abrir un
   * ticket con varias fotos no le mande un mensaje por cada una.
   */
  async addCreationPhoto(ticketId: string, file: Express.Multer.File) {
    return this.saveComment(ticketId, { content: CREATION_PHOTO_TEXT }, file, {
      notify: false,
      inheritVisibility: true,
    });
  }

  private async saveComment(
    ticketId: string,
    body: unknown,
    file: Express.Multer.File | undefined,
    opts: { notify: boolean; inheritVisibility: boolean },
  ) {
    const validated: any = parseOrThrow(CreateTicketCommentSchema, body, 'Invalid comment data');

    const tenantId = this.tenantContext.getTenantId()!;
    const userId = this.tenantContext.getUserId()!;

    // Verify ticket exists and fetch notification-relevant fields
    const ticket = await this.prisma.client.ticket.findUnique({
      where: { id: ticketId },
      select: { id: true, tenantId: true, title: true, assignedToUserId: true, createdByPersonId: true, contractId: true, visibleToTenant: true },
    });
    if (!ticket) {
      throw new NotFoundException({
        error: 'TICKET_NOT_FOUND',
        message: `Ticket ${ticketId} not found`,
      });
    }

    // En un ticket interno todo comentario es una nota interna: no hay a quién mostrárselo.
    const internalNote = opts.inheritVisibility ? !ticket.visibleToTenant : validated.internalNote || !ticket.visibleToTenant;

    // La imagen se procesa y se sube antes de crear nada: si falla no queda un comentario
    // vacío, y el reintento del cliente no duplica el texto.
    const commentId = randomUUID();
    let processed: Awaited<ReturnType<MediaService['processAndUpload']>> | null = null;
    if (file) {
      if (!TICKET_IMAGE_TYPES.includes(file.mimetype)) {
        throw new BadRequestException({
          error: 'UNSUPPORTED_IMAGE_TYPE',
          message: 'Only JPEG, PNG, WebP, GIF, AVIF or TIFF images are accepted',
        });
      }
      const keyPrefix = `tenants/${tenantId}/tickets/${ticketId}/comments/${commentId}`;
      processed = await this.media.processAndUpload(file, keyPrefix);
    }

    let comment: any;
    let attachment: any = null;
    try {
      ({ comment, attachment } = await this.prisma.client.$transaction(async (tx: any) => {
        const created = await tx.ticketComment.create({
          data: { id: commentId, tenantId, ticketId, userId, content: validated.content, internalNote },
          include: { user: { select: { id: true, firstName: true, lastName: true } } },
        });
        const att = processed
          ? await tx.ticketAttachment.create({
              data: {
                tenantId,
                commentId: created.id,
                url: processed.url,
                thumbnailUrl: processed.thumbnailUrl,
                mimeType: 'image/jpeg',
                sizeBytes: processed.sizeBytes,
                width: processed.width,
                height: processed.height,
              },
            })
          : null;
        return { comment: created, attachment: att };
      }));
    } catch (err) {
      if (processed) {
        await this.media
          .deleteMedia(`tenants/${tenantId}/tickets/${ticketId}/comments/${commentId}`)
          .catch((e) => this.logger.warn(`Orphan image not removed: ${(e as Error).message}`));
      }
      throw err;
    }

    this.logger.log(
      `Comment added to ticket ${ticketId}: commentId=${comment.id}, hasAttachment=${!!attachment}`,
    );

    // Solo se avisa al inquilino de lo que el personal le abrió; una nota interna no sale (non-blocking)
    if (opts.notify && (ticket.createdByPersonId || ticket.contractId) && !comment.internalNote) {
      void this.ticketNotifications
        .notifyOnComment(
          { id: ticket.id, tenantId: ticket.tenantId, title: ticket.title, assignedToUserId: ticket.assignedToUserId, createdByPersonId: ticket.createdByPersonId, contractId: ticket.contractId, visibleToTenant: ticket.visibleToTenant },
          { id: comment.id, content: validated.content },
          false, // staff comment, not portal
        )
        .catch((err) =>
          this.logger.error('Comment notification failed', { ticketId, error: (err as Error).message }),
        );
    }

    return {
      ...comment,
      attachments: attachment ? [attachment] : [],
    };
  }

  async listComments(ticketId: string) {
    // Verify ticket exists
    const ticket = await this.prisma.client.ticket.findUnique({
      where: { id: ticketId },
      select: { id: true },
    });
    if (!ticket) {
      throw new NotFoundException({
        error: 'TICKET_NOT_FOUND',
        message: `Ticket ${ticketId} not found`,
      });
    }

    return this.prisma.client.ticketComment.findMany({
      where: { ticketId },
      orderBy: { createdAt: 'asc' },
      include: {
        user: {
          select: { id: true, firstName: true, lastName: true },
        },
        person: {
          select: { id: true, firstName: true, lastName: true },
        },
        attachments: true,
      },
    });
  }

  // ─── Assign Provider ─────────────────────────────────

  /**
   * Assign a provider to a ticket.
   * Validates provider exists and belongs to tenant, sets providerId,
   * transitions status to ProveedorAsignado.
   */
  async assignProvider(ticketId: string, body: unknown) {
    const validated: any = parseOrThrow(AssignProviderSchema, body, 'Invalid assign provider data');

    // Verify ticket exists
    const ticket = await this.prisma.client.ticket.findUnique({
      where: { id: ticketId },
      select: { id: true, status: true, tenantId: true },
    });
    if (!ticket) {
      throw new NotFoundException({
        error: 'TICKET_NOT_FOUND',
        message: `Ticket ${ticketId} not found`,
      });
    }

    const currentStatus = ticket.status as TicketStatus;
    const targetStatus = TicketStatus.ProveedorAsignado;

    // Todo en una transacción y con la persona bloqueada (`FOR SHARE`): una baja de proveedor simultánea espera o se ve.
    const updated = await this.prisma.client.$transaction(async (tx: any) => {
      await assertPersonsActive(tx, [validated.providerId]);

      // Verify provider person exists and has a provider profile
      const provider = await tx.person.findFirst({
        where: {
          id: validated.providerId,
          tenantId: ticket.tenantId,
          ...PROVIDER_ROLE_AND_PROFILE,
          ...includeDeleted(),
        },
        include: { providerProfile: true },
      });
      if (!provider) {
        throw new NotFoundException({
          error: 'PROVIDER_NOT_FOUND',
          message: `Provider ${validated.providerId} not found`,
        });
      }
      // Asignar un proveedor es un vínculo nuevo: uno eliminado da 409 claro.
      assertNotDeleted(provider, 'person');

      // Validate state transition to ProveedorAsignado
      assertTransition(ticketMachine, currentStatus, targetStatus);

      // Update ticket: set provider, transition status, optionally set notes
      return tx.ticket.update({
        where: { id: ticketId },
        data: {
          providerId: validated.providerId,
          status: targetStatus,
          providerNotes: validated.providerNotes ?? null,
        },
        include: {
          property: { select: { id: true, title: true, street: true, number: true, city: true, deletedAt: true } },
          category: true,
          createdBy: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
          assignedTo: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
          provider: {
            select: { id: true, firstName: true, lastName: true },
          },
        },
      });
    });

    this.logger.log(
      `Provider assigned to ticket: ticketId=${ticketId}, providerId=${validated.providerId}, ${currentStatus} → ${targetStatus}`,
    );

    const validTransitions = getValidTicketTransitions(targetStatus);
    return { ...updated, validTransitions };
  }

  // ─── Update Cost ──────────────────────────────────────

  /**
   * Update cost tracking fields on a ticket (amount, currency, payer).
   */
  async updateCost(ticketId: string, body: unknown) {
    const validated: any = parseOrThrow(UpdateTicketCostSchema, body, 'Invalid cost data');

    // Verify ticket exists
    const ticket = await this.prisma.client.ticket.findUnique({
      where: { id: ticketId },
      select: { id: true },
    });
    if (!ticket) {
      throw new NotFoundException({
        error: 'TICKET_NOT_FOUND',
        message: `Ticket ${ticketId} not found`,
      });
    }

    const updated = await this.prisma.client.ticket.update({
      where: { id: ticketId },
      data: validated,
      include: {
        property: { select: { id: true, title: true, street: true, number: true, city: true, deletedAt: true } },
        category: true,
        createdBy: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        assignedTo: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        provider: {
          select: { id: true, firstName: true, lastName: true },
        },
      },
    });

    this.logger.log(`Ticket cost updated: ticketId=${ticketId}`);

    return updated;
  }
}
