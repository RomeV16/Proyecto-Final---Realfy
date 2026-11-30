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
  HttpCode,
} from '@nestjs/common';
import { LeadsService } from './leads.service';
import { Roles } from '../../common/auth/roles.decorator';
import { SALES_ROLES } from '../../common/auth/role-groups';
import { AuditOperation } from '../../common/audit/audit-operation.decorator';
import { MaskReads } from '../../common/read-policy/read-resource.decorator';

@Controller('leads')
export class LeadsController {
  constructor(private readonly leadsService: LeadsService) {}

  /**
   * GET /leads — List leads with filters + pagination.
   * Any authenticated user can read.
   */
  @MaskReads('persons.document', 'persons.bankAccounts')
  @Get()
  async findAll(@Query() query: Record<string, any>) {
    const coerced = { ...query };
    // `isActive` es el parámetro anterior: equivale a `deleted` durante una versión (docs/api.md).
    return this.leadsService.findAll(withDeletedParam(coerced));
  }

  /**
   * GET /leads/assignable-users — Activos a quienes se puede asignar un interesado
   * (id, nombre y rol). Los roles que gestionan interesados.
   */
  @Roles(...SALES_ROLES)
  @Get('assignable-users')
  async assignableUsers() {
    return this.leadsService.listAssignableUsers();
  }

  /**
   * GET /leads/:id — Single lead detail with person/pipeline/stage.
   * Any authenticated user can read.
   */
  @MaskReads('persons.document', 'persons.bankAccounts')
  @Get(':id')
  async findOne(@Param('id') id: string) {
    return this.leadsService.findOne(id);
  }

  /**
   * POST /leads — Create a new lead.
   * Admin/Gerente/Ventas can create.
   */
  @Roles(...SALES_ROLES)
  @Post()
  async create(@Body() body: Record<string, any>) {
    return this.leadsService.create(body);
  }

  /**
   * PATCH /leads/:id — Update lead fields (notes, budget, propertyId, source).
   * Admin/Gerente/Ventas can update.
   */
  @Roles(...SALES_ROLES)
  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, any>) {
    return this.leadsService.update(id, body);
  }

  /**
   * PATCH /leads/:id/stage — Move lead to a new stage (same pipeline).
   * Admin/Gerente/Ventas can move.
   */
  @Roles(...SALES_ROLES)
  @Patch(':id/stage')
  async moveStage(@Param('id') id: string, @Body() body: Record<string, any>) {
    return this.leadsService.moveStage(id, body);
  }

  /**
   * PATCH /leads/:id/assign — Reassign lead to a specific user.
   * Admin/Gerente/Ventas can reassign.
   */
  @Roles(...SALES_ROLES)
  @Patch(':id/assign')
  async assign(@Param('id') id: string, @Body() body: Record<string, any>) {
    return this.leadsService.assign(id, body);
  }

  /**
   * POST /leads/:id/convert — Convert lead to Inquilino or Comprador.
   * Admin/Gerente/Ventas can convert.
   */
  @Roles(...SALES_ROLES)
  @Post(':id/convert')
  @HttpCode(200)
  async convert(@Param('id') id: string, @Body() body: Record<string, any>) {
    return this.leadsService.convert(id, body);
  }

  /**
   * POST /leads/:id/lose — Mark lead as lost with mandatory reason.
   * Admin/Gerente/Ventas can mark as lost.
   */
  @Roles(...SALES_ROLES)
  @Post(':id/lose')
  @HttpCode(200)
  async lose(@Param('id') id: string, @Body() body: Record<string, any>) {
    return this.leadsService.lose(id, body);
  }

  /**
   * DELETE /leads/:id — Soft-delete a lead.
   * Admin/Gerente/Ventas can delete.
   */
  @Roles(...SALES_ROLES)
  @Delete(':id')
  async remove(@Param('id') id: string) {
    return this.leadsService.remove(id);
  }

  /**
   * POST /leads/:id/restore — Restaura un interesado eliminado. Con la persona eliminada, 409: primero se
   * restaura a la persona. Admin/Gerente/Ventas (los mismos que eliminan).
   */
  @MaskReads('persons.document', 'persons.bankAccounts')
  @Roles(...SALES_ROLES)
  @AuditOperation('leads.restore', 'UPDATE')
  @Post(':id/restore')
  @HttpCode(200)
  async restore(@Param('id') id: string) {
    return this.leadsService.restore(id);
  }
}
