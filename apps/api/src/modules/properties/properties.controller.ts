import { withDeletedParam } from '@realfy/shared';
import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
  HttpCode,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { PropertiesService } from './properties.service';
import { PropertyOwnershipsService } from './property-ownerships.service';
import { Roles } from '../../common/auth/roles.decorator';
import { MANAGEMENT_ROLES, SALES_ROLES } from '../../common/auth/role-groups';
import { AuditOperation } from '../../common/audit/audit-operation.decorator';
import { MaskReads } from '../../common/read-policy/read-resource.decorator';

@Controller('properties')
export class PropertiesController {
  constructor(
    private readonly propertiesService: PropertiesService,
    private readonly ownerships: PropertyOwnershipsService,
  ) {}

  /**
   * GET /properties — List with filters + pagination.
   * Any authenticated user can read.
   */
  @Get()
  async findAll(@Query() query: Record<string, any>) {
    // Coerce numeric query params from strings
    const coerced = { ...query };
    const numericFields = [
      'minPrice', 'maxPrice', 'minArea', 'maxArea',
      'minRooms', 'bedrooms', 'page', 'limit',
    ];
    for (const field of numericFields) {
      if (coerced[field] !== undefined) {
        coerced[field] = Number(coerced[field]);
      }
    }
    // `isActive` es el parámetro anterior: equivale a `deleted` durante una versión (docs/api.md).
    return this.propertiesService.findAll(withDeletedParam(coerced));
  }

  /**
   * GET /properties/:id — Full detail.
   * Any authenticated user can read.
   */
  @Get(':id')
  async findOne(@Param('id') id: string) {
    return this.propertiesService.findOne(id);
  }

  /**
   * POST /properties — Create a property.
   * Ventas+ roles.
   */
  @Roles(...SALES_ROLES)
  @Post()
  async create(@Body() body: Record<string, any>) {
    return this.propertiesService.create(body);
  }

  /**
   * PATCH /properties/:id — Update a property.
   * Ventas+ roles.
   */
  @Roles(...SALES_ROLES)
  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
  ) {
    return this.propertiesService.update(id, body);
  }

  /**
   * DELETE /properties/:id — Soft delete.
   * Admin and Gerente only.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Delete(':id')
  async remove(@Param('id') id: string) {
    return this.propertiesService.softDelete(id);
  }

  /**
   * POST /properties/:id/restore — Restaura una propiedad eliminada. Sus operaciones vuelven en el estado que
   * tenían y sus avisos publicados quedan pausados: no se republica sola.
   * Admin and Gerente only (los mismos que eliminan).
   */
  @MaskReads('persons.document', 'persons.bankAccounts')
  @Roles(...MANAGEMENT_ROLES)
  @AuditOperation('properties.restore', 'UPDATE')
  @Post(':id/restore')
  @HttpCode(200)
  async restore(@Param('id') id: string) {
    return this.propertiesService.restore(id);
  }

  // ─── Operations ─────────────────────────────────────

  /**
   * POST /properties/:id/operations — Add a new operation.
   * Ventas+ roles.
   */
  @Roles(...SALES_ROLES)
  @Post(':id/operations')
  async addOperation(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
  ) {
    return this.propertiesService.addOperation(id, body);
  }

  /**
   * PATCH /properties/:id/operations/:opId/state — Transition state.
   * Ventas+ roles.
   */
  @Roles(...SALES_ROLES)
  @Patch(':id/operations/:opId/state')
  async transitionState(
    @Param('id') id: string,
    @Param('opId') opId: string,
    @Body() body: Record<string, any>,
  ) {
    return this.propertiesService.transitionState(id, opId, body);
  }

  // ─── Media ──────────────────────────────────────────

  /**
   * POST /properties/:id/media — Upload an image.
   * Multer memory storage, 10MB limit, image/* filter.
   * Ventas+ roles.
   */
  @Roles(...SALES_ROLES)
  @Post(':id/media')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
      fileFilter: (_req: any, file: any, cb: any) => {
        if (!file.mimetype.startsWith('image/')) {
          cb(new BadRequestException({ error: 'FILE_TYPE_NOT_ALLOWED', message: 'Only image files are allowed' }), false);
        } else {
          cb(null, true);
        }
      },
    }),
  )
  async uploadMedia(
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) {
      throw new BadRequestException({
        error: 'FILE_REQUIRED',
        message: 'An image file is required',
      });
    }
    return this.propertiesService.uploadMedia(id, file);
  }

  /**
   * DELETE /properties/:id/media/:mediaId — Remove an image.
   * Ventas+ roles.
   */
  @Roles(...SALES_ROLES)
  @Delete(':id/media/:mediaId')
  async deleteMedia(
    @Param('id') id: string,
    @Param('mediaId') mediaId: string,
  ) {
    return this.propertiesService.deleteMedia(id, mediaId);
  }

  /**
   * PATCH /properties/:id/media/reorder — Reorder media.
   * Ventas+ roles.
   */
  @Roles(...SALES_ROLES)
  @Patch(':id/media/reorder')
  async reorderMedia(
    @Param('id') id: string,
    @Body('mediaIds') mediaIds: string[],
  ) {
    return this.propertiesService.reorderMedia(id, mediaIds);
  }

  // ─── Titularidad ───────────────────────────────────

  /**
   * GET /properties/:id/ownerships — Titulares de la propiedad.
   * Any authenticated user can read.
   */
  @Get(':id/ownerships')
  async listOwnerships(@Param('id') id: string) {
    return this.ownerships.list(id);
  }

  /**
   * POST /properties/:id/ownerships — Registra un titular.
   * Ventas+ roles.
   */
  @Roles(...SALES_ROLES)
  @Post(':id/ownerships')
  async addOwnership(@Param('id') id: string, @Body() body: Record<string, any>) {
    return this.ownerships.create(id, body);
  }

  /**
   * DELETE /properties/:id/ownerships/:ownershipId — Quita un titular.
   * Ventas+ roles.
   */
  @Roles(...SALES_ROLES)
  @Delete(':id/ownerships/:ownershipId')
  async removeOwnership(
    @Param('id') id: string,
    @Param('ownershipId') ownershipId: string,
  ) {
    return this.ownerships.remove(id, ownershipId);
  }
}
