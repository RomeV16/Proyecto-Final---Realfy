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
import { PersonsService } from './persons.service';
import { PersonBankAccountsService } from './person-bank-accounts.service';
import { PersonPowersService } from './person-powers.service';
import { Roles } from '../../common/auth/roles.decorator';
import { MANAGEMENT_ROLES, SALES_ROLES } from '../../common/auth/role-groups';
import { MaskReads, ReadResource } from '../../common/read-policy/read-resource.decorator';
import { AuditOperation, NotAudited } from '../../common/audit/audit-operation.decorator';

@Controller('persons')
export class PersonsController {
  constructor(
    private readonly personsService: PersonsService,
    private readonly bankAccounts: PersonBankAccountsService,
    private readonly powers: PersonPowersService,
  ) {}

  /**
   * GET /persons — List with filters + pagination.
   * Any authenticated user can read.
   */
  @MaskReads('persons.document', 'persons.bankAccounts')
  @Get()
  async findAll(@Query() query: Record<string, any>) {
    const coerced = { ...query };
    const numericFields = ['page', 'limit'];
    for (const field of numericFields) {
      if (coerced[field] !== undefined) {
        coerced[field] = Number(coerced[field]);
      }
    }
    // `isActive` es el parámetro anterior: equivale a `deleted` durante una versión (docs/api.md).
    return this.personsService.findAll(withDeletedParam(coerced));
  }

  /**
   * GET /persons/:id — Full detail with roles + documents.
   * Any authenticated user can read.
   */
  @MaskReads('persons.document', 'persons.bankAccounts')
  @Get(':id')
  async findOne(@Param('id') id: string) {
    return this.personsService.findOne(id);
  }

  /**
   * POST /persons — Create a person.
   * Admin, Gerente, Ventas roles.
   */
  @Roles(...SALES_ROLES)
  @Post()
  async create(@Body() body: Record<string, any>) {
    return this.personsService.create(body);
  }

  /**
   * POST /persons/match — Las personas que bloquearían (CUIT o DNI) o harían advertir (correo o teléfono) un alta o un
   * cambio, sin escribir nada. Los mismos roles que dan de alta. Lo usa el aviso en línea del formulario.
   */
  @Roles(...SALES_ROLES)
  @NotAudited('consulta de coincidencias: no escribe nada')
  @Post('match')
  @HttpCode(200)
  async match(@Body() body: Record<string, any>) {
    return this.personsService.match(body);
  }

  /**
   * PATCH /persons/:id — Update a person.
   * Admin, Gerente, Ventas roles.
   */
  @Roles(...SALES_ROLES)
  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
  ) {
    return this.personsService.update(id, body);
  }

  /**
   * DELETE /persons/:id — Soft delete.
   * Admin and Gerente only.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Delete(':id')
  async remove(@Param('id') id: string) {
    return this.personsService.softDelete(id);
  }

  /**
   * POST /persons/:id/restore — Restaura una persona eliminada con lo que cayó con ella (perfil de proveedor e
   * interesados arrastrados). El acceso al portal no vuelve: hay que volver a invitarla.
   * Admin and Gerente only (los mismos que eliminan).
   */
  @MaskReads('persons.document', 'persons.bankAccounts')
  @Roles(...MANAGEMENT_ROLES)
  @AuditOperation('persons.restore', 'UPDATE')
  @Post(':id/restore')
  @HttpCode(200)
  async restore(@Param('id') id: string) {
    return this.personsService.restore(id);
  }

  // ─── Roles ──────────────────────────────────────────

  /**
   * POST /persons/:id/roles — Assign a role.
   * Admin, Gerente, Ventas roles.
   */
  @Roles(...SALES_ROLES)
  @Post(':id/roles')
  async assignRole(
    @Param('id') id: string,
    @Body() body: Record<string, any>,
  ) {
    return this.personsService.assignRole(id, body);
  }

  /**
   * DELETE /persons/:id/roles/:roleId — Remove a role.
   * Admin, Gerente, Ventas roles.
   */
  @Roles(...SALES_ROLES)
  @Delete(':id/roles/:roleId')
  async removeRole(
    @Param('id') id: string,
    @Param('roleId') roleId: string,
  ) {
    return this.personsService.removeRole(id, roleId);
  }

  // ─── Bank accounts ─────────────────────────────────

  /** GET /persons/:id/bank-accounts — Any authenticated user can read. */
  @ReadResource('persons.bankAccounts')
  @Get(':id/bank-accounts')
  async listBankAccounts(@Param('id') id: string) {
    return this.bankAccounts.list(id);
  }

  /** POST /persons/:id/bank-accounts — Admin, Gerente, Ventas roles. */
  @Roles(...SALES_ROLES)
  @Post(':id/bank-accounts')
  async createBankAccount(@Param('id') id: string, @Body() body: Record<string, any>) {
    return this.bankAccounts.create(id, body);
  }

  /** PATCH /persons/:id/bank-accounts/:accountId — Admin, Gerente, Ventas roles. */
  @Roles(...SALES_ROLES)
  @Patch(':id/bank-accounts/:accountId')
  async updateBankAccount(
    @Param('id') id: string,
    @Param('accountId') accountId: string,
    @Body() body: Record<string, any>,
  ) {
    return this.bankAccounts.update(id, accountId, body);
  }

  /** DELETE /persons/:id/bank-accounts/:accountId — Admin, Gerente, Ventas roles. */
  @Roles(...SALES_ROLES)
  @Delete(':id/bank-accounts/:accountId')
  async removeBankAccount(@Param('id') id: string, @Param('accountId') accountId: string) {
    return this.bankAccounts.remove(id, accountId);
  }

  // ─── Documents ──────────────────────────────────────

  /**
   * POST /persons/:id/documents — Upload a document (image or PDF). Multipart: `file` y `kind` (obligatorio),
   * `sharedWith` (opcional). Se guarda cifrado en el almacén de archivos.
   * Multer memory storage, 10MB limit, image/* and application/pdf filter.
   * Admin, Gerente, Ventas roles.
   */
  @Roles(...SALES_ROLES)
  @Post(':id/documents')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
      fileFilter: (_req: any, file: any, cb: any) => {
        if (
          !file.mimetype.startsWith('image/') &&
          file.mimetype !== 'application/pdf'
        ) {
          cb(
            new BadRequestException(
              'Only image and PDF files are allowed',
            ),
            false,
          );
        } else {
          cb(null, true);
        }
      },
    }),
  )
  async uploadDocument(
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
    @Body() fields: Record<string, unknown>,
  ) {
    if (!file) {
      throw new BadRequestException({
        error: 'FILE_REQUIRED',
        message: 'A file is required',
      });
    }
    return this.personsService.uploadDocument(id, file, fields);
  }

  /**
   * PATCH /persons/:id/documents/:docId — Cambia el tipo o con quién del portal se comparte un documento.
   * Admin, Gerente, Ventas roles; compartir exige además poder abrir los archivos (`persons.files`).
   */
  @Roles(...SALES_ROLES)
  @Patch(':id/documents/:docId')
  async updateDocument(
    @Param('id') id: string,
    @Param('docId') docId: string,
    @Body() body: unknown,
  ) {
    return this.personsService.updateDocument(id, docId, body);
  }

  /**
   * DELETE /persons/:id/documents/:docId — Remove a document.
   * Admin, Gerente, Ventas roles.
   */
  @Roles(...SALES_ROLES)
  @Delete(':id/documents/:docId')
  async deleteDocument(
    @Param('id') id: string,
    @Param('docId') docId: string,
  ) {
    return this.personsService.deleteDocument(id, docId);
  }

  // ─── Invitaciones al portal ─────────────────────────

  /**
   * POST /persons/:id/portal-invite — Genera el token con el que el inquilino
   * crea su contraseña y activa el acceso al portal. Admin y Gerente.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Post(':id/portal-invite')
  async createPortalInvitation(@Param('id') id: string) {
    return this.personsService.createPortalInvitation(id);
  }

  /** GET /persons/:id/portal-access — Si la persona tiene acceso al portal de inquilinos y si está activo. Admin y Gerente. */
  @Roles(...MANAGEMENT_ROLES)
  @Get(':id/portal-access')
  async getPortalAccess(@Param('id') id: string) {
    return this.personsService.getPortalAccess(id);
  }

  /**
   * POST /persons/:id/portal-access/deactivate — Desactiva el acceso de la persona al portal de inquilinos y revoca sus sesiones
   * (nada se borra). Admin y Gerente.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Post(':id/portal-access/deactivate')
  async deactivatePortalAccess(@Param('id') id: string) {
    return this.personsService.deactivatePortalAccess(id);
  }

  // ─── Poderes ────────────────────────────────────────

  /**
   * GET /persons/:id/powers — Poderes que otorgó la persona; con `?as=agent`,
   * los que tiene como apoderada. `?activeOn=` limita a los vigentes ese día.
   * Any authenticated user can read.
   */
  @Get(':id/powers')
  async listPowers(@Param('id') id: string, @Query() query: Record<string, any>) {
    return this.powers.list(id, query);
  }

  /**
   * POST /persons/:id/powers — La persona otorga un poder a otra.
   * Admin, Gerente, Ventas.
   */
  @Roles(...SALES_ROLES)
  @Post(':id/powers')
  async createPower(@Param('id') id: string, @Body() body: Record<string, any>) {
    return this.powers.create(id, body);
  }

  /**
   * PATCH /persons/:id/powers/:powerId — Cambia alcances, firma o vigencia.
   * Admin, Gerente, Ventas.
   */
  @Roles(...SALES_ROLES)
  @Patch(':id/powers/:powerId')
  async updatePower(
    @Param('id') id: string,
    @Param('powerId') powerId: string,
    @Body() body: Record<string, any>,
  ) {
    return this.powers.update(id, powerId, body);
  }

  /**
   * DELETE /persons/:id/powers/:powerId — Revoca el poder.
   * Admin, Gerente, Ventas.
   */
  @Roles(...SALES_ROLES)
  @Delete(':id/powers/:powerId')
  async removePower(@Param('id') id: string, @Param('powerId') powerId: string) {
    return this.powers.remove(id, powerId);
  }
}
