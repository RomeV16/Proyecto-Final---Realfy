import {
  Injectable,
  Logger,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { MediaService } from '../../common/media/media.service';
import { TicketNotificationService } from '../tickets/ticket-notification.service';
import { TicketsService } from '../tickets/tickets.service';
import {
  CreatePortalTicketSchema,
  CreatePortalTicketCommentSchema,
  TicketPriority,
} from '@realfy/shared';
import { parseOrThrow } from '../../common/validation/zod';

@Injectable()
export class PortalTicketsService {
  private readonly logger = new Logger(PortalTicketsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly media: MediaService,
    private readonly ticketNotifications: TicketNotificationService,
    private readonly tickets: TicketsService,
  ) {}

  /**
   * Contratos de los que el inquilino es parte (Person → ContractPerson(role=Inquilino) → Contract).
   * Es lo que decide qué reclamos ve: los que creó él o los de sus contratos, nunca los de la propiedad.
   */
  private async getAccess() {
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
      },
      include: {
        contract: {
          select: { id: true, propertyId: true, isActive: true, startDate: true },
        },
      },
    });

    const contracts = contractPersons
      .map((cp: any) => cp.contract as { id: string; propertyId: string; isActive: boolean; startDate: Date } | null)
      .filter((c): c is NonNullable<typeof c> => !!c);

    return { personId, contracts };
  }

  /** Reclamos que el inquilino puede ver: los que creó o los vinculados a un contrato suyo. */
  private visibleTo(personId: string, contractIds: string[]) {
    return {
      OR: [
        { createdByPersonId: personId },
        ...(contractIds.length > 0 ? [{ contractId: { in: contractIds } }] : []),
      ],
    };
  }

  private ticketNotFound(id: string): never {
    throw new NotFoundException({
      error: 'TICKET_NOT_FOUND',
      message: `Ticket ${id} not found`,
    });
  }

  /**
   * GET /portal/tickets — Reclamos del inquilino (los que creó y los de sus contratos).
   */
  async getTickets(page = 1, limit = 10) {
    const { personId, contracts } = await this.getAccess();

    const where = this.visibleTo(
      personId,
      contracts.map((c) => c.id),
    );

    const [data, total] = await Promise.all([
      this.prisma.client.ticket.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          property: { select: { id: true, title: true, street: true, number: true, city: true } },
          category: { select: { id: true, name: true, color: true, icon: true } },
          createdByPerson: { select: { id: true, firstName: true, lastName: true } },
          createdBy: { select: { id: true, firstName: true, lastName: true } },
        },
      }),
      this.prisma.client.ticket.count({ where }),
    ]);

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * POST /portal/tickets — Create ticket from portal.
   */
  async createTicket(body: unknown, file?: Express.Multer.File) {
    const validated: any = parseOrThrow(CreatePortalTicketSchema, body, 'Invalid ticket data');

    const { personId, contracts } = await this.getAccess();

    // Verify the property belongs to inquilino's active contracts
    const activeContract = contracts
      .filter((c) => c.isActive && c.propertyId === validated.propertyId)
      .sort((a, b) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime())[0];
    if (!activeContract) {
      throw new ForbiddenException({
        error: 'PORTAL_ACCESS_DENIED',
        message: 'You do not have access to this property',
      });
    }

    const tenantId = this.tenantContext.getTenantId()!;

    // Verify category belongs to tenant if provided
    if (validated.categoryId) {
      const category = await this.prisma.client.ticketCategory.findUnique({
        where: { id: validated.categoryId },
        select: { id: true, tenantId: true, isActive: true },
      });
      if (!category || !category.isActive) {
        throw new NotFoundException({
          error: 'CATEGORY_NOT_FOUND',
          message: `Category ${validated.categoryId} not found`,
        });
      }
    }

    const slaDeadline = await this.tickets.computeSlaDeadline(TicketPriority.Media, tenantId);

    const ticket = await this.prisma.client.ticket.create({
      data: {
        tenantId,
        propertyId: validated.propertyId,
        contractId: activeContract.id,
        categoryId: validated.categoryId ?? null,
        createdByPersonId: personId,
        title: validated.title,
        description: validated.description ?? null,
        status: 'Abierto',
        priority: TicketPriority.Media,
        slaDeadline,
      },
      include: {
        property: { select: { id: true, title: true, street: true, number: true, city: true } },
        category: true,
        createdByPerson: { select: { id: true, firstName: true, lastName: true } },
      },
    });

    // If a photo was uploaded, create a comment with the attachment
    if (file) {
      const comment = await this.prisma.client.ticketComment.create({
        data: {
          tenantId,
          ticketId: ticket.id,
          personId,
          content: 'Foto adjunta al crear el reclamo',
          internalNote: false,
        },
      });

      const keyPrefix = `tenants/${tenantId}/tickets/${ticket.id}/comments/${comment.id}`;
      const processed = await this.media.processAndUpload(file, keyPrefix);

      await this.prisma.client.ticketAttachment.create({
        data: {
          tenantId,
          commentId: comment.id,
          url: processed.url,
          thumbnailUrl: processed.thumbnailUrl,
          mimeType: 'image/jpeg',
          sizeBytes: processed.sizeBytes,
          width: processed.width,
          height: processed.height,
        },
      });
    }

    this.logger.log(
      `Portal ticket created: id=${ticket.id}, personId=${personId}, propertyId=${validated.propertyId}`,
    );

    // Notify staff (non-blocking)
    this.ticketNotifications
      .notifyStaffOnNewTicket({
        id: ticket.id,
        tenantId,
        title: ticket.title,
        property: ticket.property,
      })
      .catch((err) =>
        this.logger.error('Staff notification failed', { ticketId: ticket.id, error: (err as Error).message }),
      );

    return ticket;
  }

  /**
   * GET /portal/tickets/:id — Ticket detail with timeline (ownership-checked).
   */
  async getTicketDetail(id: string) {
    const { personId, contracts } = await this.getAccess();

    const ticket = await this.prisma.client.ticket.findFirst({
      where: { id, ...this.visibleTo(personId, contracts.map((c) => c.id)) },
      include: {
        property: { select: { id: true, title: true, street: true, number: true, city: true } },
        category: true,
        createdByPerson: { select: { id: true, firstName: true, lastName: true } },
        createdBy: { select: { id: true, firstName: true, lastName: true } },
        assignedTo: { select: { id: true, firstName: true, lastName: true } },
        comments: {
          where: { internalNote: false },
          orderBy: { createdAt: 'asc' },
          include: {
            user: { select: { id: true, firstName: true, lastName: true } },
            person: { select: { id: true, firstName: true, lastName: true } },
            attachments: true,
          },
        },
      },
    });

    // Un reclamo ajeno responde igual que uno inexistente.
    if (!ticket) this.ticketNotFound(id);

    return ticket;
  }

  /**
   * POST /portal/tickets/:id/comments — Add comment from portal.
   */
  async addComment(ticketId: string, body: unknown, file?: Express.Multer.File) {
    const validated: any = parseOrThrow(CreatePortalTicketCommentSchema, body, 'Invalid comment data');

    const { personId, contracts } = await this.getAccess();

    const ticket = await this.prisma.client.ticket.findFirst({
      where: { id: ticketId, ...this.visibleTo(personId, contracts.map((c) => c.id)) },
      select: { id: true, tenantId: true, title: true, propertyId: true, assignedToUserId: true, createdByPersonId: true },
    });

    if (!ticket) this.ticketNotFound(ticketId);

    const tenantId = this.tenantContext.getTenantId()!;

    const comment = await this.prisma.client.ticketComment.create({
      data: {
        tenantId,
        ticketId,
        personId,
        content: validated.content,
        internalNote: false,
      },
      include: {
        person: {
          select: { id: true, firstName: true, lastName: true },
        },
      },
    });

    // Process photo attachment if provided
    let attachment: any = null;
    if (file) {
      const keyPrefix = `tenants/${tenantId}/tickets/${ticketId}/comments/${comment.id}`;
      const processed = await this.media.processAndUpload(file, keyPrefix);

      attachment = await this.prisma.client.ticketAttachment.create({
        data: {
          tenantId,
          commentId: comment.id,
          url: processed.url,
          thumbnailUrl: processed.thumbnailUrl,
          mimeType: 'image/jpeg',
          sizeBytes: processed.sizeBytes,
          width: processed.width,
          height: processed.height,
        },
      });
    }

    this.logger.log(
      `Portal comment added to ticket ${ticketId}: commentId=${comment.id}, personId=${personId}`,
    );

    // Notify staff on portal comment (non-blocking)
    this.ticketNotifications
      .notifyOnComment(
        { id: ticket.id, tenantId: ticket.tenantId, title: ticket.title, assignedToUserId: ticket.assignedToUserId, createdByPersonId: ticket.createdByPersonId },
        { id: comment.id, content: validated.content },
        true, // portal comment
      )
      .catch((err) =>
        this.logger.error('Comment notification failed', { ticketId, error: (err as Error).message }),
      );

    return {
      ...comment,
      attachments: attachment ? [attachment] : [],
    };
  }

  /**
   * GET /portal/categories — List active ticket categories for tenant.
   */
  async getCategories() {
    return this.prisma.client.ticketCategory.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
      select: {
        id: true,
        name: true,
        icon: true,
        color: true,
      },
    });
  }
}
