import {
  Controller,
  Get,
  Post,
  Param,
  Query,
  Body,
  Res,
  Headers,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Public } from '../../common/auth/public.decorator';
import { PortalAuthGuard } from '../../common/auth/portal-auth.guard';
import { PortalAccess } from '../../common/auth/portal-access.guard';
import { FileService } from '../../common/files/file.service';
import type { OpenedFile } from '../../common/files/file-access.service';
import { FilesBusyError } from '../../common/files/semaphore';
import { sendOpenedFile } from '../files/send-opened-file';
import { PortalService } from './portal.service';
import { PortalFilesService } from './portal-files.service';
import { PortalDocumentsService } from './portal-documents.service';
import { PortalTicketsService } from './portal-tickets.service';

@Public()
@Controller('portal')
export class PortalController {
  constructor(
    private readonly portalService: PortalService,
    private readonly portalTicketsService: PortalTicketsService,
    private readonly portalFiles: PortalFilesService,
    private readonly portalDocuments: PortalDocumentsService,
    private readonly files: FileService,
  ) {}

  /**
   * GET /portal/me — Quién es la persona del portal y a qué secciones accede (`access`). Solo exige una sesión vigente:
   * la web arma el menú con esto. Nada más: sin correo ni datos de contacto.
   */
  @UseGuards(PortalAuthGuard)
  @Get('me')
  async me() {
    return this.portalService.me();
  }

  /**
   * GET /portal/contract — Active contracts for the authenticated inquilino.
   */
  @PortalAccess('inquilino')
  @Get('contract')
  async getContracts() {
    return this.portalService.getContracts();
  }

  /**
   * GET /portal/liquidaciones — Paginated liquidaciones for inquilino's contracts.
   */
  @PortalAccess('inquilino')
  @Get('liquidaciones')
  async getLiquidaciones(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.portalService.getLiquidaciones({
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  /**
   * GET /portal/liquidaciones/:id/pdf — Download PDF receipt for a liquidacion.
   * Ownership check ensures inquilino can only access their own.
   */
  @PortalAccess('inquilino')
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  @Get('liquidaciones/:id/pdf')
  async getLiquidacionPdf(@Param('id') id: string, @Res() res: Response) {
    const pdfBuffer = await this.portalService.getLiquidacionPdf(id);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="liquidacion-${id}.pdf"`,
      'Cache-Control': 'no-store',
      'Content-Length': pdfBuffer.length,
    });
    res.end(pdfBuffer);
  }

  // ─── Portal Tickets ───────────────────────────────────

  /**
   * GET /portal/categories — Active ticket categories for the tenant.
   */
  @PortalAccess('inquilino')
  @Get('categories')
  async getCategories() {
    return this.portalTicketsService.getCategories();
  }

  /**
   * GET /portal/tickets — List tickets for inquilino's properties.
   */
  @PortalAccess('inquilino')
  @Get('tickets')
  async getTickets(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.portalTicketsService.getTickets(
      page ? Number(page) : 1,
      limit ? Math.min(Number(limit), 100) : 10,
    );
  }

  /**
   * POST /portal/tickets — Create ticket from portal.
   */
  @PortalAccess('inquilino')
  @Post('tickets')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
      fileFilter: (_req: any, file: any, cb: any) => {
        if (!file.mimetype.startsWith('image/')) {
          cb(new BadRequestException('Only image files are allowed'), false);
        } else {
          cb(null, true);
        }
      },
    }),
  )
  async createTicket(
    @Body() body: Record<string, any>,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    // El tipo y el tamaño por contenido, antes de buscar nada: un archivo que no sirve se rechaza sin tocar la base.
    if (file) this.files.validate('TicketPhoto', file.buffer);
    return this.portalTicketsService.createTicket(body, file);
  }

  /**
   * GET /portal/tickets/:id — Ticket detail with timeline.
   */
  @PortalAccess('inquilino')
  @Get('tickets/:id')
  async getTicketDetail(@Param('id') id: string) {
    return this.portalTicketsService.getTicketDetail(id);
  }

  /**
   * POST /portal/tickets/:id/comments — Add comment from portal.
   */
  @PortalAccess('inquilino')
  @Post('tickets/:id/comments')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
      fileFilter: (_req: any, file: any, cb: any) => {
        if (!file.mimetype.startsWith('image/')) {
          cb(new BadRequestException('Only image files are allowed'), false);
        } else {
          cb(null, true);
        }
      },
    }),
  )
  async addComment(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    // Sin validar acá: primero va la pertenencia del reclamo (404 para uno ajeno), después el contenido.
    return this.portalTicketsService.addComment(id, body, file);
  }

  /**
   * GET /portal/documents — Los documentos de la propia persona que el personal compartió con su portal (inquilino o
   * titular). Solo metadatos: el contenido se baja por `GET /portal/files/:id`.
   */
  @UseGuards(PortalAuthGuard)
  @Get('documents')
  async getDocuments() {
    return this.portalDocuments.list();
  }

  /**
   * GET /portal/files/:id — Un archivo privado de la persona (los adjuntos de sus reclamos o un documento de su ficha compartido con su portal), descifrado. Solo
   * si `FileAccessPolicy` lo permite; todo rechazo es el mismo 404 de un archivo que no existe.
   */
  @UseGuards(PortalAuthGuard)
  @Throttle({ default: { ttl: 60000, limit: 120 } })
  @Get('files/:id')
  async getFile(
    @Param('id') id: string,
    @Query('variant') variant: string | undefined,
    @Query('disposition') disposition: string | undefined,
    @Headers('user-agent') userAgent: string | undefined,
    @Headers('sec-fetch-site') fetchSite: string | undefined,
    @Headers('referer') referer: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    let opened: OpenedFile;
    try {
      opened = await this.portalFiles.open({
        fileId: id,
        variant: variant === 'thumb' ? 'thumb' : 'original',
        disposition: disposition === 'inline' ? 'inline' : 'attachment',
        userAgent: userAgent ?? null,
        fetchSite: fetchSite ?? null,
        referer: referer ?? null,
      });
    } catch (err) {
      if (err instanceof FilesBusyError) res.set('Retry-After', String(err.retryAfterSeconds));
      throw err;
    }
    return sendOpenedFile(res, opened);
  }
}
