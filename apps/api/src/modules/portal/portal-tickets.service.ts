import {
  Injectable,
  Logger,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { randomUUID } from 'node:crypto';
import { FileService, type PreparedUpload } from '../../common/files/file.service';
import { TicketNotificationService } from '../tickets/ticket-notification.service';
import { attachmentData } from '../tickets/ticket-attachment';
import { TicketsService } from '../tickets/tickets.service';
import {
  CreatePortalTicketSchema,
  CreatePortalTicketCommentSchema,
  TicketPriority,
} from '@realfy/shared';
import { parseOrThrow } from '../../common/validation/zod';
import { assertPropertyActive } from '../../common/errors/assert-active';

/** Nombre de quien escribió o atiende: nada más (sin mail ni teléfono). */
const NAME_ONLY = { select: { id: true, firstName: true, lastName: true } } as const;

/**
 * Lo que el portal muestra de un reclamo. Lista blanca: el ticket tiene notas del proveedor, montos,
 * preautorizaciones y costos que son del personal y no salen por el portal.
 */
const PORTAL_TICKET_SELECT = {
  id: true,
  title: true,
  description: true,
  status: true,
  priority: true,
  slaDeadline: true,
  createdAt: true,
  updatedAt: true,
  resolvedAt: true,
  closedAt: true,
  propertyId: true,
  categoryId: true,
  createdByPersonId: true,
  property: { select: { id: true, title: true, street: true, number: true, city: true } },
  category: { select: { id: true, name: true, color: true, icon: true } },
  createdByPerson: NAME_ONLY,
  createdBy: NAME_ONLY,
} as const;

/** Comentarios visibles para el inquilino, con el autor y los adjuntos que el portal muestra. */
const PORTAL_COMMENT_SELECT = {
  id: true,
  ticketId: true,
  personId: true,
  content: true,
  internalNote: true,
  createdAt: true,
  user: NAME_ONLY,
  person: NAME_ONLY,
  attachments: {
    select: { id: true, url: true, thumbnailUrl: true, fileId: true, thumbFileId: true, mimeType: true, width: true, height: true },
  },
} as const;

interface PortalContract {
  id: string;
  propertyId: string;
  isActive: boolean;
  status: string;
  startDate: Date;
  endDate: Date | null;
}

/**
 * El contrato vigente de la propiedad: activo y no rescindido ni borrador. Si hay más de uno, el que
 * cubre la fecha de hoy y, si ninguno la cubre, el de inicio más reciente.
 */
export function pickCurrentContract(
  contracts: PortalContract[],
  propertyId: string,
  now = new Date(),
): PortalContract | undefined {
  const candidates = contracts.filter((c) => c.isActive && c.status === 'Activo' && c.propertyId === propertyId);
  const byStartDesc = (a: PortalContract, b: PortalContract) =>
    new Date(b.startDate).getTime() - new Date(a.startDate).getTime();
  const covering = candidates.filter(
    (c) => new Date(c.startDate) <= now && (!c.endDate || new Date(c.endDate) >= now),
  );
  return [...(covering.length > 0 ? covering : candidates)].sort(byStartDesc)[0];
}

@Injectable()
export class PortalTicketsService {
  private readonly logger = new Logger(PortalTicketsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly files: FileService,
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
          select: { id: true, propertyId: true, isActive: true, status: true, startDate: true, endDate: true },
        },
      },
    });

    const contracts = contractPersons
      .map((cp: any) => cp.contract as PortalContract | null)
      .filter((c): c is NonNullable<typeof c> => !!c);

    return { personId, contracts };
  }

  /**
   * Reclamos que el inquilino puede ver: los que creó él, o los vinculados a un contrato suyo que el
   * personal marcó como visibles (los del personal son internos por defecto). Un contrato ya finalizado
   * o rescindido sigue contando (sigue siendo parte); uno en borrador todavía no.
   */
  private visibleTo(personId: string, contracts: PortalContract[]) {
    const contractIds = contracts.filter((c) => c.status !== 'Borrador').map((c) => c.id);
    return {
      OR: [
        { createdByPersonId: personId },
        ...(contractIds.length > 0 ? [{ contractId: { in: contractIds }, visibleToTenant: true }] : []),
      ],
    };
  }

  /** Si el reclamo le es visible a la persona del pedido (la misma regla que el listado y el detalle). */
  async isVisibleToCurrentPerson(ticketId: string): Promise<boolean> {
    const { personId, contracts } = await this.getAccess();
    const found = await this.prisma.client.ticket.findFirst({
      where: { id: ticketId, ...this.visibleTo(personId, contracts) },
      select: { id: true },
    });
    return found !== null;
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

    const where = this.visibleTo(personId, contracts);

    const [data, total] = await Promise.all([
      this.prisma.client.ticket.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: PORTAL_TICKET_SELECT,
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

    // Verify the property belongs to inquilino's current contract
    const activeContract = pickCurrentContract(contracts, validated.propertyId);
    if (!activeContract) {
      throw new ForbiddenException({
        error: 'PORTAL_ACCESS_DENIED',
        message: 'You do not have access to this property',
      });
    }
    // Un reclamo nuevo sobre una propiedad eliminada es un vínculo nuevo: 409 (ADR-0020).
    await assertPropertyActive(this.prisma.client, validated.propertyId);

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

    // La imagen se valida y se recodifica antes de escribir en la base: si no se puede leer,
    // no queda un reclamo o un comentario a medias que el reintento duplicaría
    const slaDeadline = await this.tickets.computeSlaDeadline(TicketPriority.Media, tenantId);
    const ticketId = randomUUID();
    const photo = file ? await this.prepareUpload(ticketId, file, personId) : null;

    const ticketData = {
      id: ticketId,
      tenantId,
      propertyId: validated.propertyId,
      contractId: activeContract.id,
      categoryId: validated.categoryId ?? null,
      createdByPersonId: personId,
      title: validated.title,
      description: validated.description ?? null,
      status: 'Abierto' as const,
      priority: TicketPriority.Media,
      slaDeadline,
      visibleToTenant: true,
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let ticket: any;
    if (photo) {
      // El reclamo, su comentario y la foto entran en la misma transacción del archivo: si falla cualquiera, no queda
      // un reclamo sin su foto que el reintento duplicaría.
      await this.files.commit(
        photo,
        async (tx, ids) => {
          ticket = await tx.ticket.create({ data: ticketData, select: PORTAL_TICKET_SELECT });
          const comment = await tx.ticketComment.create({
            data: {
              tenantId,
              ticketId,
              personId,
              content: 'Foto adjunta al crear el reclamo',
              internalNote: false,
            },
          });
          await tx.ticketAttachment.create({ data: attachmentData(tenantId, comment.id, ids, photo) });
        },
        { ownerCreatedInTransaction: true },
      );
    } else {
      ticket = await this.prisma.client.ticket.create({ data: ticketData, select: PORTAL_TICKET_SELECT });
    }

    this.logger.log(
      `Portal ticket created: id=${ticket.id}, personId=${personId}, propertyId=${validated.propertyId}`,
    );

    // Notify staff (non-blocking)
    void this.ticketNotifications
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
      where: { id, ...this.visibleTo(personId, contracts) },
      select: {
        ...PORTAL_TICKET_SELECT,
        assignedTo: NAME_ONLY,
        comments: {
          where: { internalNote: false },
          orderBy: { createdAt: 'asc' },
          select: PORTAL_COMMENT_SELECT,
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
      where: { id: ticketId, ...this.visibleTo(personId, contracts) },
      select: { id: true, tenantId: true, title: true, propertyId: true, assignedToUserId: true, createdByPersonId: true, contractId: true },
    });

    if (!ticket) this.ticketNotFound(ticketId);

    const tenantId = this.tenantContext.getTenantId()!;

    // La imagen se valida y se recodifica antes de escribir en la base: si no se puede leer,
    // no queda un reclamo o un comentario a medias que el reintento duplicaría
    const photo = file ? await this.prepareUpload(ticketId, file, personId) : null;

    // El comentario y su adjunto se crean juntos: con foto, en la misma transacción que el archivo cifrado.
    let comment: any;
    let attachment: any = null;
    const create = async (tx: any, ids?: { id: string; thumbnailId: string | null }) => {
      comment = await tx.ticketComment.create({
        data: { tenantId, ticketId, personId, content: validated.content, internalNote: false },
        select: PORTAL_COMMENT_SELECT,
      });
      if (photo && ids) {
        attachment = await tx.ticketAttachment.create({ data: attachmentData(tenantId, comment.id, ids, photo) });
      }
    };
    try {
      if (photo) await this.files.commit(photo, create);
      else await create(this.prisma.client);
    } catch (err) {
      photo?.discard();
      throw err;
    }

    this.logger.log(
      `Portal comment added to ticket ${ticketId}: commentId=${comment.id}, personId=${personId}`,
    );

    // Notify staff on portal comment (non-blocking)
    void this.ticketNotifications
      .notifyOnComment(
        { id: ticket.id, tenantId: ticket.tenantId, title: ticket.title, assignedToUserId: ticket.assignedToUserId, createdByPersonId: ticket.createdByPersonId, contractId: ticket.contractId },
        { id: comment.id, content: validated.content },
        true, // portal comment
      )
      .catch((err) =>
        this.logger.error('Comment notification failed', { ticketId, error: (err as Error).message }),
      );

    return {
      ...comment,
      attachments: attachment
        ? [
            {
              id: attachment.id,
              url: attachment.url,
              thumbnailUrl: attachment.thumbnailUrl,
              fileId: attachment.fileId,
              thumbFileId: attachment.thumbFileId,
              mimeType: attachment.mimeType,
              width: attachment.width,
              height: attachment.height,
            },
          ]
        : [],
    };
  }

  /** Valida, recodifica y cifra la foto antes de crear nada: una imagen ilegible no deja un reclamo a medias. */
  private prepareUpload(ticketId: string, file: Express.Multer.File, personId: string): Promise<PreparedUpload> {
    return this.files.prepare({
      purpose: 'TicketPhoto',
      ownerId: ticketId,
      content: file.buffer,
      originalName: file.originalname,
      uploadedByPersonId: personId,
    });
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
