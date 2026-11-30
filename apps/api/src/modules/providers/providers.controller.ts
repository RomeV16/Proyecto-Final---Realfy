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
import { AuditOperation } from '../../common/audit/audit-operation.decorator';
import { MaskReads } from '../../common/read-policy/read-resource.decorator';
import { ProvidersService } from './providers.service';
import { Roles } from '../../common/auth/roles.decorator';
import { MANAGEMENT_ROLES, SALES_ROLES, SUPPORT_ROLES } from '../../common/auth/role-groups';

@Controller('providers')
export class ProvidersController {
  constructor(private readonly providersService: ProvidersService) {}

  /**
   * POST /providers — Create a provider (person + profile in transaction).
   * Admin, Gerente, Ventas roles.
   */
  @Roles(...SALES_ROLES)
  @Post()
  async create(@Body() body: unknown) {
    return this.providersService.create(body);
  }

  /**
   * GET /providers — List providers with rubro/zone/search/isActive filters + pagination.
   * Any authenticated user can read.
   */
  @MaskReads('persons.document', 'persons.bankAccounts')
  @Get()
  async findAll(@Query() query: Record<string, any>) {
    const coerced = { ...query };
    if (coerced.page !== undefined) coerced.page = Number(coerced.page);
    if (coerced.limit !== undefined) coerced.limit = Number(coerced.limit);
    if (coerced.isActive !== undefined) coerced.isActive = coerced.isActive === 'true';
    return this.providersService.findAll(coerced);
  }

  /**
   * GET /providers/for-ticket/:ticketId — Providers filtered by ticket's category rubro and property city.
   * Admin, Gerente, Soporte roles.
   */
  @Roles(...SUPPORT_ROLES)
  @Get('for-ticket/:ticketId')
  async findForTicket(@Param('ticketId') ticketId: string) {
    return this.providersService.findForTicket(ticketId);
  }

  /**
   * GET /providers/:id — Provider detail with profile and roles.
   * Any authenticated user can read.
   */
  @MaskReads('persons.document', 'persons.bankAccounts')
  @Get(':id')
  async findOne(@Param('id') id: string) {
    return this.providersService.findOne(id);
  }

  /**
   * PATCH /providers/:id — Update provider (person fields + profile fields).
   * Admin, Gerente, Ventas roles.
   */
  @Roles(...SALES_ROLES)
  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.providersService.update(id, body);
  }

  /**
   * DELETE /providers/:id — Soft delete provider (deactivates person + profile).
   * Admin and Gerente only.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Delete(':id')
  async remove(@Param('id') id: string) {
    return this.providersService.softDelete(id);
  }

  /**
   * POST /providers/:id/restore — Restaura el perfil de proveedor y, si la persona está eliminada, a la persona con
   * él (con sus interesados arrastrados). Informa si el perfil quedó pausado.
   * Admin and Gerente only (los mismos que eliminan).
   */
  @MaskReads('persons.document', 'persons.bankAccounts')
  @Roles(...MANAGEMENT_ROLES)
  @AuditOperation('providers.restore', 'UPDATE')
  @Post(':id/restore')
  @HttpCode(200)
  async restore(@Param('id') id: string) {
    return this.providersService.restore(id);
  }
}
