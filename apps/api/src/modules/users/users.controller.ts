import {
  Controller,
  Post,
  Get,
  Patch,
  Param,
  Body,
  HttpCode,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { assertSameSiteJson } from '../../common/auth/same-site-json';
import { Throttle } from '@nestjs/throttler';
import { UsersService } from './users.service';
import { PasswordResetService } from '../auth/password-reset.service';
import { Public } from '../../common/auth/public.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { CREDENTIALS_THROTTLE, INVITE_THROTTLE } from '../../common/auth/credentials-throttle';
import { AuditOperation } from '../../common/audit/audit-operation.decorator';
import { ADMIN_ONLY, MANAGEMENT_ROLES } from '../../common/auth/role-groups';

@Controller('users')
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly passwordReset: PasswordResetService,
  ) {}

  /**
   * GET /users — equipo de la inmobiliaria con su estado
   * (invited / active / inactive). Admin y Gerente (solo lectura).
   */
  @Roles(...MANAGEMENT_ROLES)
  @Get()
  async findAll() {
    return this.usersService.findAll();
  }

  /**
   * POST /users/invite — invita a alguien con un rol. Admin only; la respuesta
   * trae el enlace de aceptación para compartirlo a mano.
   */
  @Roles(...ADMIN_ONLY)
  @Throttle(INVITE_THROTTLE)
  @Post('invite')
  async invite(@Body() body: Record<string, unknown>) {
    return this.usersService.invite(body);
  }

  /**
   * POST /users/accept-invitation — Accept an invitation.
   * @Public — no JWT required.
   */
  @Public()
  @Throttle(CREDENTIALS_THROTTLE)
  @Post('accept-invitation')
  async acceptInvitation(@Body() body: Record<string, unknown>) {
    return this.usersService.acceptInvitation(body);
  }

  /**
   * PATCH /users/me — Update the current user's own profile.
   * Any authenticated user may edit their name.
   */
  @Patch('me')
  async updateMe(
    @Body() body: { firstName?: string; lastName?: string },
  ) {
    return this.usersService.updateMe(body);
  }

  /**
   * POST /users/me/email-change — pide cambiar el propio correo (`{newEmail, currentPassword}`). El correo nuevo se
   * confirma desde un enlace que va a esa dirección; hasta entonces se sigue entrando con el viejo.
   */
  @Throttle(CREDENTIALS_THROTTLE)
  @Post('me/email-change')
  @HttpCode(202)
  async startOwnEmailChange(@Body() body: Record<string, unknown>, @Req() req: Request) {
    assertSameSiteJson(req);
    return this.usersService.startOwnEmailChange(body);
  }

  /** POST /users/me/email-change/revoke — quien lo pidió cancela su cambio de correo pendiente, sin contraseña. */
  @Post('me/email-change/revoke')
  @HttpCode(200)
  async cancelOwnEmailChange(@Req() req: Request) {
    assertSameSiteJson(req);
    return this.usersService.cancelOwnEmailChange();
  }

  /** PATCH /users/:id/profile — el Admin corrige el nombre de otro usuario. La fila de auditoría la escribe el servicio. */
  @Roles(...ADMIN_ONLY)
  @Patch(':id/profile')
  async updateProfile(@Param('id') id: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    assertSameSiteJson(req);
    return this.usersService.updateProfile(id, body);
  }

  /** POST /users/:id/email-change — el Admin pide el cambio de correo de otro usuario (`{newEmail}`). */
  @Roles(...ADMIN_ONLY)
  @Throttle(INVITE_THROTTLE)
  @Post(':id/email-change')
  @HttpCode(202)
  async startEmailChange(@Param('id') id: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    assertSameSiteJson(req);
    return this.usersService.startEmailChange(id, body);
  }

  /** POST /users/:id/email-change/revoke — cancela el cambio de correo pendiente. Admin only. */
  @Roles(...ADMIN_ONLY)
  @Post(':id/email-change/revoke')
  @HttpCode(200)
  async cancelEmailChange(@Param('id') id: string, @Req() req: Request) {
    assertSameSiteJson(req);
    return this.usersService.cancelEmailChange(id);
  }

  /** POST /users/:id/verification/resend — «Reenviar verificación»: manda de nuevo al correo de una cuenta sin verificar el enlace de confirmación. Admin only. */
  @Roles(...ADMIN_ONLY)
  @Throttle(INVITE_THROTTLE)
  @Post(':id/verification/resend')
  @HttpCode(200)
  async resendEmailVerification(@Param('id') id: string, @Req() req: Request) {
    assertSameSiteJson(req);
    return this.usersService.resendEmailVerification(id);
  }

  /** POST /users/:id/sessions/revoke — cierra todas las sesiones de un usuario. Admin only. */
  @Roles(...ADMIN_ONLY)
  @Post(':id/sessions/revoke')
  @HttpCode(200)
  async revokeSessions(@Param('id') id: string, @Req() req: Request) {
    assertSameSiteJson(req);
    return this.usersService.revokeSessions(id);
  }

  /** PATCH /users/:id — cambia el rol. Admin only. */
  @Roles(...ADMIN_ONLY)
  @AuditOperation('role-change')
  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.usersService.updateRole(id, body);
  }

  /**
   * PATCH /users/:id/roles — reemplaza los roles del usuario (`{ roles }`, uno a siete, sin repetidos). Admin only.
   * La fila de auditoría la escribe el servicio, con los roles antes y después.
   */
  @Roles(...ADMIN_ONLY)
  @Patch(':id/roles')
  async updateRoles(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.usersService.updateRoles(id, body);
  }

  /** POST /users/:id/deactivate — baja del usuario y cierre de sesiones. Admin only. */
  @Roles(...ADMIN_ONLY)
  @AuditOperation('deactivate')
  @Post(':id/deactivate')
  async deactivate(@Param('id') id: string) {
    return this.usersService.deactivate(id);
  }

  /** POST /users/:id/reactivate — vuelve a habilitar al usuario. Admin only. */
  @Roles(...ADMIN_ONLY)
  @AuditOperation('reactivate')
  @Post(':id/reactivate')
  async reactivate(@Param('id') id: string) {
    return this.usersService.reactivate(id);
  }

  /** POST /users/invitations/:id/revoke — revoca una invitación pendiente (el enlace deja de servir). Admin only. */
  @Roles(...ADMIN_ONLY)
  @AuditOperation('invitation-revoke')
  @Post('invitations/:id/revoke')
  @HttpCode(200)
  async revokeInvitation(@Param('id') id: string) {
    return this.usersService.revokeInvitation(id);
  }

  /** POST /users/invitations/:id/resend — rota el token y manda el correo de nuevo. Admin only. */
  @Roles(...ADMIN_ONLY)
  @AuditOperation('invitation-resend')
  @Throttle(INVITE_THROTTLE)
  @Post('invitations/:id/resend')
  @HttpCode(200)
  async resendInvitationById(@Param('id') id: string) {
    return this.usersService.resendInvitation(id);
  }

  /** POST /users/invitations/:id/link — «Copiar enlace»: rota sin mandar y devuelve el enlace una vez. Admin only. */
  @Roles(...ADMIN_ONLY)
  @AuditOperation('invitation-link')
  @Throttle(INVITE_THROTTLE)
  @Post('invitations/:id/link')
  @HttpCode(200)
  async invitationLink(@Param('id') id: string) {
    return this.usersService.copyInvitationLink(id);
  }

  /** POST /users/:id/invitation/resend (alias de `invitations/:id/resend`) — `:id` es el de la invitación pendiente. Admin only. */
  @Roles(...ADMIN_ONLY)
  @AuditOperation('invitation-resend')
  @Throttle(INVITE_THROTTLE)
  @Post(':id/invitation/resend')
  async resendInvitation(@Param('id') id: string) {
    return this.usersService.resendInvitation(id);
  }

  /** POST /users/:id/password-reset-link — enlace de un solo uso para compartir. Admin only. */
  @Roles(...ADMIN_ONLY)
  @AuditOperation('password-reset-link')
  @Post(':id/password-reset-link')
  async passwordResetLink(@Param('id') id: string) {
    return this.passwordReset.createLinkForUser(id);
  }
}
