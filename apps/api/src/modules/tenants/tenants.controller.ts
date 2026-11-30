import {
  Controller,
  Patch,
  Put,
  Get,
  Param,
  Body,
} from '@nestjs/common';
import { NotPersonData } from '../../common/read-policy/read-resource.decorator';
import { TenantsService } from './tenants.service';
import { Roles } from '../../common/auth/roles.decorator';
import { ADMIN_ONLY, MANAGEMENT_ROLES } from '../../common/auth/role-groups';

/** Datos de la propia inmobiliaria (su CUIT, su configuración): no llevan documentos ni cuentas de personas. */
@NotPersonData('El CUIT de estas respuestas es el de la inmobiliaria, no el de una persona')
@Controller('tenants')
export class TenantsController {
  constructor(private readonly tenantsService: TenantsService) {}

  /**
   * PATCH /tenants/:id — Update tenant (branding, settings).
   * Restricted to Admin and Gerente roles.
   * Only own tenant — enforced both by guard and Prisma Extension.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
  ) {
    return this.tenantsService.update(id, body);
  }

  /**
   * GET /tenants/me — Return current user's tenant details.
   * Used by frontend for branding, config, tenant name display.
   */
  @Get('me')
  async findMine() {
    return this.tenantsService.findMine();
  }

  /**
   * GET /tenants/me/read-policy — Política de lectura por rol (Admin).
   * Sin configurar devuelve la política por defecto: todos leen todo.
   */
  @Roles(...ADMIN_ONLY)
  @Get('me/read-policy')
  async getReadPolicy() {
    return this.tenantsService.getReadPolicy();
  }

  /**
   * PUT /tenants/me/read-policy — Reemplaza la política de lectura (Admin).
   */
  @Roles(...ADMIN_ONLY)
  @Put('me/read-policy')
  async updateReadPolicy(@Body() body: unknown) {
    return this.tenantsService.updateReadPolicy(body);
  }

  /**
   * GET /tenants/me/operational-defaults — Valores por defecto de la operación
   * (vencimiento, rezago del IPC, comisión, honorarios...). Cualquier usuario
   * de la inmobiliaria puede leerlos; sin configurar rigen los del código.
   */
  @Get('me/operational-defaults')
  async getOperationalDefaults() {
    return this.tenantsService.getOperationalDefaults();
  }

  /**
   * PUT /tenants/me/operational-defaults — Reemplaza los valores por defecto
   * (Admin y Gerente). Lo que falte en el cuerpo toma el valor del código.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Put('me/operational-defaults')
  async updateOperationalDefaults(@Body() body: unknown) {
    return this.tenantsService.updateOperationalDefaults(body);
  }

  /**
   * GET /tenants/me/read-access — Qué recursos sensibles puede leer el rol del
   * usuario actual. Lo usa la web para ocultar secciones.
   */
  @Get('me/read-access')
  async getReadAccess() {
    return this.tenantsService.getReadAccess();
  }
}
