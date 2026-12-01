import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
  HttpCode,
  Delete,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { TICKET_IMAGE_MAX_BYTES, TICKET_IMAGE_TYPES } from '@realfy/shared';
import { FileService } from '../../common/files/file.service';
import { TicketsService } from './tickets.service';
import { Roles } from '../../common/auth/roles.decorator';
import { BILLING_ROLES, SUPPORT_ROLES } from '../../common/auth/role-groups';
import { AuditOperation } from '../../common/audit/audit-operation.decorator';
import { TicketQuotesService } from './ticket-quotes.service';
import { TicketRepairsService } from './ticket-repairs.service';

/** Solo las imágenes que el servidor procesa. */
function imageFileFilter(_req: unknown, file: { mimetype: string }, cb: (err: Error | null, ok: boolean) => void) {
  if (!TICKET_IMAGE_TYPES.includes(file.mimetype)) {
    cb(
      new BadRequestException({
        error: 'UNSUPPORTED_IMAGE_TYPE',
        message: 'Only JPEG, PNG or WebP images are accepted',
      }),
      false,
    );
  } else {
    cb(null, true);
  }
}

@Controller('tickets')
export class TicketsController {
  constructor(
    private readonly ticketsService: TicketsService,
    private readonly quotes: TicketQuotesService,
    private readonly repairs: TicketRepairsService,
    private readonly files: FileService,
  ) {}

  /**
   * POST /tickets — Create a ticket.
   * Admin, Gerente, Soporte can create.
   */
  @Roles(...SUPPORT_ROLES)
  @Post()
  async create(@Body() body: Record<string, any>) {
    return this.ticketsService.create(body);
  }

  /**
   * GET /tickets — List with filters + pagination.
   * Any authenticated user can read (Lectura included via ticket:read).
   */
  @Get()
  async findAll(@Query() query: Record<string, any>) {
    // Coerce numeric query params from strings
    const coerced = { ...query };
    if (coerced.page !== undefined) coerced.page = Number(coerced.page);
    if (coerced.limit !== undefined) coerced.limit = Number(coerced.limit);
    return this.ticketsService.findAll(coerced);
  }

  /**
   * GET /tickets/assignable-users — Activos a quienes se puede asignar un ticket
   * (id, nombre y rol). Los roles que gestionan tickets.
   */
  @Roles(...SUPPORT_ROLES)
  @Get('assignable-users')
  async assignableUsers() {
    return this.ticketsService.listAssignableUsers();
  }

  /**
   * GET /tickets/:id — Full detail with comments, attachments, valid transitions.
   */
  @Get(':id')
  async findOne(@Param('id') id: string) {
    return this.ticketsService.findOne(id);
  }

  /**
   * PATCH /tickets/:id — Update ticket fields.
   * Admin, Gerente, Soporte.
   */
  @Roles(...SUPPORT_ROLES)
  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
  ) {
    return this.ticketsService.update(id, body);
  }

  /**
   * POST /tickets/:id/transition — Validate and apply state transition.
   * Admin, Gerente, Soporte.
   */
  @Roles(...SUPPORT_ROLES)
  @Post(':id/transition')
  @HttpCode(200)
  async transition(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
  ) {
    return this.ticketsService.transition(id, body);
  }

  /**
   * POST /tickets/:id/assign-provider — Assign a provider to a ticket.
   * Admin, Gerente, Soporte.
   */
  @Roles(...SUPPORT_ROLES)
  @Post(':id/assign-provider')
  @HttpCode(200)
  async assignProvider(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
  ) {
    return this.ticketsService.assignProvider(id, body);
  }

  /**
   * PATCH /tickets/:id/cost — Update cost tracking fields.
   * Admin, Gerente, Soporte.
   */
  @Roles(...SUPPORT_ROLES)
  @Patch(':id/cost')
  async updateCost(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
  ) {
    return this.ticketsService.updateCost(id, body);
  }

  /**
   * POST /tickets/:id/comments — Add comment with optional photo.
   * Admin, Gerente, Soporte.
   */
  @Roles(...SUPPORT_ROLES)
  @Post(':id/comments')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: TICKET_IMAGE_MAX_BYTES },
      fileFilter: imageFileFilter,
    }),
  )
  async addComment(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    // El tipo y el tamaño por contenido, antes de buscar nada: un archivo que no sirve se rechaza sin tocar la base.
    if (file) this.files.validate('TicketPhoto', file.buffer);
    return this.ticketsService.addComment(id, body, file);
  }

  /**
   * POST /tickets/:id/photos — Foto del alta: queda como comentario con la visibilidad del
   * ticket y no avisa al inquilino. Admin, Gerente, Soporte.
   */
  @Roles(...SUPPORT_ROLES)
  @Post(':id/photos')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: TICKET_IMAGE_MAX_BYTES },
      fileFilter: imageFileFilter,
    }),
  )
  async addPhoto(@Param('id') id: string, @UploadedFile() file?: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException({ error: 'FILE_REQUIRED', message: 'An image is required' });
    }
    this.files.validate('TicketPhoto', file.buffer);
    return this.ticketsService.addCreationPhoto(id, file);
  }

  /**
   * GET /tickets/:id/comments — List comments with attachments.
   */
  @Get(':id/comments')
  async listComments(@Param('id') id: string) {
    return this.ticketsService.listComments(id);
  }

  // ─── Incidencias y reparaciones ─────────────────────

  /**
   * POST /tickets/:id/estimate — Anota el costo estimado; si supera el límite sin
   * preautorización pasa a PendienteAutorizacion. Admin, Gerente, Soporte.
   */
  @Roles(...SUPPORT_ROLES)
  @AuditOperation('ticket-estimate')
  @Post(':id/estimate')
  @HttpCode(200)
  async estimate(@Param('id') id: string, @Body() body: unknown) {
    return this.quotes.estimate(id, body);
  }

  /**
   * POST /tickets/:id/preauthorize — Registra la preautorización del locador (tope,
   * quién, canal) y pasa a Presupuestado. Admin, Gerente, Soporte.
   */
  @Roles(...SUPPORT_ROLES)
  @AuditOperation('ticket-preauthorize')
  @Post(':id/preauthorize')
  @HttpCode(200)
  async preauthorize(@Param('id') id: string, @Body() body: unknown) {
    return this.quotes.preauthorize(id, body);
  }

  /** GET /tickets/:id/quotes — Presupuestos del ticket. */
  @Get(':id/quotes')
  async listQuotes(@Param('id') id: string) {
    return this.quotes.listQuotes(id);
  }

  /** POST /tickets/:id/quotes — Carga un presupuesto de un proveedor. Admin, Gerente, Soporte. */
  @Roles(...SUPPORT_ROLES)
  @Post(':id/quotes')
  async createQuote(@Param('id') id: string, @Body() body: unknown) {
    return this.quotes.createQuote(id, body);
  }

  /** PATCH /tickets/:id/quotes/:quoteId — Corrige un presupuesto pendiente. Admin, Gerente, Soporte. */
  @Roles(...SUPPORT_ROLES)
  @Patch(':id/quotes/:quoteId')
  async updateQuote(@Param('id') id: string, @Param('quoteId') quoteId: string, @Body() body: unknown) {
    return this.quotes.updateQuote(id, quoteId, body);
  }

  /** DELETE /tickets/:id/quotes/:quoteId — Quita un presupuesto pendiente. Admin, Gerente, Soporte. */
  @Roles(...SUPPORT_ROLES)
  @Delete(':id/quotes/:quoteId')
  async removeQuote(@Param('id') id: string, @Param('quoteId') quoteId: string) {
    return this.quotes.removeQuote(id, quoteId);
  }

  /** POST /tickets/:id/quotes/:quoteId/reject — Descarta un presupuesto pendiente. Admin, Gerente, Soporte. */
  @Roles(...SUPPORT_ROLES)
  @Post(':id/quotes/:quoteId/reject')
  @HttpCode(200)
  async rejectQuote(@Param('id') id: string, @Param('quoteId') quoteId: string) {
    return this.quotes.rejectQuote(id, quoteId);
  }

  /**
   * POST /tickets/:id/quotes/:quoteId/approve — Aprueba un presupuesto: quién lo
   * aprobó y por qué canal. Admin, Gerente, Soporte.
   */
  @Roles(...SUPPORT_ROLES)
  @Post(':id/quotes/:quoteId/approve')
  @HttpCode(200)
  async approveQuote(@Param('id') id: string, @Param('quoteId') quoteId: string, @Body() body: unknown) {
    return this.quotes.approveQuote(id, quoteId, body);
  }

  /** GET /tickets/:id/provider-payments — Pagos al proveedor del ticket (movimientos del libro). */
  @Get(':id/provider-payments')
  async listPayments(@Param('id') id: string) {
    return this.repairs.listPayments(id);
  }

  /**
   * POST /tickets/:id/provider-payments — Paga al proveedor desde una cuenta de la
   * inmobiliaria (movimiento PagoProveedor). Admin, Gerente, Liquidaciones.
   */
  @Roles(...BILLING_ROLES)
  @Post(':id/provider-payments')
  async registerPayment(@Param('id') id: string, @Body() body: unknown) {
    return this.repairs.registerPayment(id, body);
  }

  /**
   * POST /tickets/:id/impute — Imputa lo pagado a quien lo soporta (una sola vez) y,
   * si se pide, el honorario por gestión. Admin, Gerente, Liquidaciones.
   */
  @Roles(...BILLING_ROLES)
  @AuditOperation('ticket-impute')
  @Post(':id/impute')
  @HttpCode(200)
  async impute(@Param('id') id: string, @Body() body: unknown) {
    return this.repairs.impute(id, body);
  }
}
