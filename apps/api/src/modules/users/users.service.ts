import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import {
  InviteUserSchema,
  StartEmailChangeSchema,
  StartOwnEmailChangeSchema,
  UpdateUserProfileSchema,
  UpdateUserRolesSchema,
  UpdateUserSchema,
  UserRole,
  primaryUserRole,
  sortUserRoles,
  type EmailChangeRequest,
  type EmailVerificationResend,
  type InvitationLink,
  type TeamMember,
} from '@realfy/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { AccessLinksService, type IssuedAccessLink } from '../../common/access/access-links.service';
import { cancelEmailChangeMessages, revokeOpenEmailChangesTx } from '../../common/access/email-change-revocation';
import { AuditService } from '../../common/audit/audit.service';
import { parseOrThrow } from '../../common/validation/zod';
import { normalizeLoginEmail, sameEmail } from '../../common/auth/login-email';
import { isExpired } from '../../common/auth/one-time-token';

const ADMINS_LOCK_TX_OPTIONS = { maxWait: 5_000, timeout: 15_000 } as const;

/** La espera del cerrojo se agotó (`lock_timeout`, 55P03) o la transacción venció (P2028). */
function isLockWaitExhausted(err: unknown): boolean {
  const e = err as { code?: string; meta?: { code?: string } } | null;
  return e?.code === 'P2028' || e?.meta?.code === '55P03';
}

/**
 * Los roles de un usuario o una invitación como los devuelve la API: todos, en orden de prioridad, y el principal
 * en `role` para la web que todavía lee uno solo.
 */
function rolesView(roles: readonly string[]): { role: UserRole; roles: UserRole[] } {
  const sorted = sortUserRoles(roles);
  return { role: primaryUserRole(sorted) ?? UserRole.Lectura, roles: sorted };
}

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly access: AccessLinksService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Equipo de la inmobiliaria: usuarios (activos o desactivados) más las
   * invitaciones que todavía no se aceptaron. Auto-filtrado por tenant.
   */
  async findAll(): Promise<TeamMember[]> {
    const [users, invitations, pendingEmails] = await Promise.all([
      this.prisma.client.user.findMany({
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          roles: true,
          isActive: true,
          lastLoginAt: true,
          createdAt: true,
          emailVerificationPending: true,
        },
      }),
      this.access.listOpenStaff(),
      this.access.listPendingEmailChanges(),
    ]);

    // Una invitación vencida porque su correo ya tiene cuenta lo dice. Solo se mira la propia inmobiliaria: quien invita
    // no puede averiguar qué correos tienen cuenta en otra.
    const expiredEmails = invitations.filter((i: any) => isExpired(i.expiresAt)).map((i: any) => i.email);
    const registered = new Set<string>(
      expiredEmails.length
        ? (await this.prisma.client.user.findMany({ where: { email: { in: expiredEmails } }, select: { email: true } })).map(
            (u: { email: string }) => u.email,
          )
        : [],
    );

    const members: TeamMember[] = [
      ...users.map((u: any) => ({
        id: u.id,
        email: u.email,
        firstName: u.firstName,
        lastName: u.lastName,
        ...rolesView(u.roles),
        status: u.isActive ? ('active' as const) : ('inactive' as const),
        isActive: u.isActive,
        lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
        createdAt: u.createdAt.toISOString(),
        invitationExpiresAt: null,
        invitationExpired: false,
        pendingEmail: pendingEmails.get(u.id) ?? null,
        emailVerificationPending: u.emailVerificationPending,
      })),
      ...invitations.map((i: any) => ({
        id: i.id,
        email: i.email,
        firstName: null,
        lastName: null,
        ...rolesView(i.roles),
        status: 'invited' as const,
        isActive: false,
        lastLoginAt: null,
        createdAt: i.createdAt.toISOString(),
        invitationExpiresAt: i.expiresAt.toISOString(),
        invitationExpired: isExpired(i.expiresAt),
        invitationExpiredReason: isExpired(i.expiresAt) && registered.has(i.email) ? ('EMAIL_REGISTERED' as const) : null,
      })),
    ];
    return members.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /**
   * Update the current user's own profile (name only).
   */
  async updateMe(data: { firstName?: string; lastName?: string }) {
    const userId = this.tenantContext.getUserId();
    if (!userId) {
      throw new ForbiddenException({
        error: 'USER_CONTEXT_REQUIRED',
        message: 'No authenticated user in context',
      });
    }

    const clean: { firstName?: string; lastName?: string } = {};
    if (typeof data.firstName === 'string' && data.firstName.trim()) {
      clean.firstName = data.firstName.trim();
    }
    if (typeof data.lastName === 'string' && data.lastName.trim()) {
      clean.lastName = data.lastName.trim();
    }
    if (Object.keys(clean).length === 0) {
      throw new BadRequestException({
        error: 'VALIDATION_ERROR',
        message: 'Nothing to update',
      });
    }

    const user = await this.prisma.client.user.update({
      where: { id: userId },
      data: clean,
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        roles: true,
        tenantId: true,
      },
    });

    this.logger.log(`User profile updated: id=${user.id}`);
    return { ...user, ...rolesView(user.roles) };
  }

  /**
   * `PATCH /users/:id/profile {firstName, lastName}`: el Admin corrige el nombre de otro usuario de su inmobiliaria. No
   * hace falta verificación: el nombre no es una credencial. Con el nombre ya igual no escribe ni audita; un cambio deja
   * en la misma transacción una fila de auditoría con el nombre antes y después.
   */
  async updateProfile(userId: string, data: unknown) {
    const { tenantId, userId: actorId } = this.requireAdminContext();
    const clean = parseOrThrow(UpdateUserProfileSchema, data, 'Invalid profile data');
    const result = await this.prisma.client.$transaction(async (tx: any) => {
      const user = await this.findUserOrThrow(userId, tx);
      if (user.firstName === clean.firstName && user.lastName === clean.lastName) {
        this.tenantContext.noteServiceAudit();
        return { user, changed: false };
      }
      const saved = await tx.user.update({ where: { id: userId }, data: clean });
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'User',
        entityId: userId,
        before: { firstName: user.firstName, lastName: user.lastName },
        after: { firstName: saved.firstName, lastName: saved.lastName },
        metadata: { operation: 'profile-update' },
        ipAddress: this.tenantContext.getIpAddress(),
        tenantId,
        userId: actorId,
      });
      return { user: saved, changed: true };
    });
    if (result.changed) this.logger.log(`User profile updated by an Admin: userId=${userId}`);
    return {
      id: result.user.id,
      email: result.user.email,
      firstName: result.user.firstName,
      lastName: result.user.lastName,
      ...rolesView(result.user.roles),
    };
  }

  /**
   * `POST /users/:id/email-change {newEmail}` (Admin, para otro usuario). El correo nuevo se confirma desde un enlace de
   * 24 horas que va a esa dirección; la vieja recibe un aviso sin enlace. El login sigue con el correo viejo hasta que
   * se abra. Si el correo no puede salir, el enlace vuelve al Admin una sola vez.
   */
  async startEmailChange(userId: string, data: unknown): Promise<EmailChangeRequest> {
    const { tenantId, userId: actorId } = this.requireAdminContext();
    if (userId === actorId) {
      throw new BadRequestException({
        error: 'USE_OWN_EMAIL_CHANGE',
        message: 'To change your own email use POST /users/me/email-change, which asks for your password',
      });
    }
    const { newEmail, currentPassword } = parseOrThrow(StartEmailChangeSchema, data, 'Invalid email');
    // Cambiarle el correo a otro Admin lo deja sin recupero: se pide la contraseña de quien lo hace, como para el propio.
    const target = await this.findUserOrThrow(userId);
    if ((target.roles as UserRole[]).includes(UserRole.Admin)) {
      const me = await this.prisma.baseClient.user.findUnique({ where: { id: actorId }, select: { passwordHash: true } });
      const valid = me && currentPassword ? await bcrypt.compare(currentPassword, me.passwordHash) : false;
      if (!valid) {
        throw new ForbiddenException({
          error: 'ADMIN_PASSWORD_REQUIRED',
          message: 'Changing the email of an Admin requires your own current password',
        });
      }
    }
    return this.requestEmailChange({ tenantId, actorId, userId, newEmail, byAdmin: true });
  }

  /** `POST /users/me/email-change {newEmail, currentPassword}`: lo mismo para el propio correo, con la contraseña actual. */
  async startOwnEmailChange(data: unknown): Promise<EmailChangeRequest> {
    const tenantId = this.tenantContext.getTenantId();
    const userId = this.tenantContext.getUserId();
    if (!tenantId || !userId) {
      throw new ForbiddenException({ error: 'USER_CONTEXT_REQUIRED', message: 'No authenticated user in context' });
    }
    const { newEmail, currentPassword } = parseOrThrow(StartOwnEmailChangeSchema, data, 'Invalid email change data');
    const me = await this.prisma.baseClient.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
    const valid = me ? await bcrypt.compare(currentPassword, me.passwordHash) : false;
    if (!valid) {
      throw new BadRequestException({ error: 'INVALID_CURRENT_PASSWORD', message: 'The current password is not correct' });
    }
    return this.requestEmailChange({ tenantId, actorId: userId, userId, newEmail, byAdmin: false });
  }

  private async requestEmailChange(input: {
    tenantId: string;
    actorId: string;
    userId: string;
    newEmail: string;
    byAdmin: boolean;
  }): Promise<EmailChangeRequest> {
    const user = await this.findUserOrThrow(input.userId);
    if (!user.isActive) {
      throw new ConflictException({ error: 'USER_INACTIVE', message: 'The account is deactivated' });
    }
    const newEmail = normalizeLoginEmail(input.newEmail);
    if (normalizeLoginEmail(user.email) === newEmail) {
      throw new BadRequestException({ error: 'EMAIL_UNCHANGED', message: 'The new email is the same as the current one' });
    }
    // Dentro de la propia inmobiliaria sí se ve (el Admin ve su equipo); en otra, recién al confirmar.
    const own = await this.prisma.client.user.findFirst({ where: { email: sameEmail(newEmail) }, select: { id: true } });
    if (own) {
      throw new ConflictException({ error: 'USER_ALREADY_EXISTS', message: 'A user with this email already exists' });
    }
    // Quien cambia el propio correo prueba la dirección nueva abriendo el enlace desde ahí: sin correo no hay cambio.
    if (!input.byAdmin && !this.access.emailAvailable()) {
      throw new ServiceUnavailableException({
        error: 'EMAIL_CHANGE_UNAVAILABLE',
        message: 'Email delivery is not available: the new address cannot be confirmed',
      });
    }
    const issued = await this.access.issueEmailChange({
      tenantId: input.tenantId,
      actorId: input.actorId,
      userId: input.userId,
      newEmail,
      selfService: !input.byAdmin,
    });
    const emailQueued = await this.access.sendEmailChange(issued, input.actorId, user.email);
    if (!emailQueued && !input.byAdmin) {
      await this.access.revokeEmailChanges(input.userId, input.actorId);
      throw new ServiceUnavailableException({
        error: 'EMAIL_CHANGE_UNAVAILABLE',
        message: 'Email delivery is not available: the new address cannot be confirmed',
      });
    }
    await this.audit.record(this.prisma.client, {
      action: 'UPDATE',
      entity: 'User',
      entityId: input.userId,
      before: { email: user.email },
      after: { pendingEmail: newEmail },
      // `linkReturned`: el enlace se le entregó al Admin en la respuesta (el correo no pudo salir); el token no se guarda.
      metadata: { operation: 'email-change-request', byAdmin: input.byAdmin, emailQueued, linkReturned: input.byAdmin && !emailQueued },
      ipAddress: this.tenantContext.getIpAddress(),
      tenantId: input.tenantId,
      userId: input.actorId,
    });
    this.logger.log(`Email change requested: userId=${input.userId} byAdmin=${input.byAdmin}`);
    return {
      newEmail,
      expiresAt: issued.link.expiresAt.toISOString(),
      emailQueued,
      ...(emailQueued || !input.byAdmin ? {} : { link: issued.url }),
    };
  }

  /** `POST /users/:id/email-change/revoke`: el Admin cancela el cambio de correo pendiente de un usuario. */
  async cancelEmailChange(userId: string): Promise<{ id: string; revoked: number }> {
    const { userId: actorId, tenantId } = this.requireAdminContext();
    const user = await this.findUserOrThrow(userId);
    const revoked = await this.access.revokeEmailChanges(userId, actorId);
    if (revoked > 0) {
      await this.audit.record(this.prisma.client, {
        action: 'UPDATE',
        entity: 'User',
        entityId: userId,
        before: { email: user.email },
        metadata: { operation: 'email-change-cancel' },
        ipAddress: this.tenantContext.getIpAddress(),
        tenantId,
        userId: actorId,
      });
    }
    return { id: userId, revoked };
  }

  /** `POST /users/me/email-change/revoke`: quien lo pide cancela su propio cambio de correo pendiente (no pide contraseña: cancelar no es peligroso). */
  async cancelOwnEmailChange(): Promise<{ revoked: number }> {
    const tenantId = this.tenantContext.getTenantId();
    const userId = this.tenantContext.getUserId();
    if (!tenantId || !userId) {
      throw new ForbiddenException({ error: 'USER_CONTEXT_REQUIRED', message: 'No authenticated user in context' });
    }
    const revoked = await this.access.revokeEmailChanges(userId, userId);
    if (revoked > 0) {
      await this.audit.record(this.prisma.client, {
        action: 'UPDATE',
        entity: 'User',
        entityId: userId,
        metadata: { operation: 'email-change-cancel', bySelf: true },
        ipAddress: this.tenantContext.getIpAddress(),
        tenantId,
        userId,
      });
    }
    return { revoked };
  }

  /**
   * `POST /users/:id/sessions/revoke`: el Admin cierra todas las sesiones de un usuario de su inmobiliaria (los tokens de
   * renovación; el de acceso ya emitido vence solo, a los 15 minutos). Queda auditado.
   */
  async revokeSessions(userId: string): Promise<{ id: string; revoked: number }> {
    const { tenantId, userId: actorId } = this.requireAdminContext();
    await this.findUserOrThrow(userId);
    // Responder a un incidente también cancela el cambio de correo que alguien haya dejado abierto.
    const { count, links } = await this.prisma.baseClient.$transaction(async (tx: any) => {
      const updated = await tx.refreshToken.updateMany({ where: { userId, isRevoked: false }, data: { isRevoked: true } });
      return { count: updated.count as number, links: await revokeOpenEmailChangesTx(tx, userId, actorId) };
    });
    await cancelEmailChangeMessages(this.prisma.baseClient, links);
    await this.audit.record(this.prisma.client, {
      action: 'UPDATE',
      entity: 'User',
      entityId: userId,
      metadata: { operation: 'sessions-revoke', revoked: count, emailChangesRevoked: links.length },
      ipAddress: this.tenantContext.getIpAddress(),
      tenantId,
      userId: actorId,
    });
    this.logger.log(`User sessions closed by an Admin: userId=${userId} revoked=${count}`);
    return { id: userId, revoked: count };
  }

  private requireAdminContext(): { tenantId: string; userId: string } {
    const tenantId = this.tenantContext.getTenantId();
    const userId = this.tenantContext.getUserId();
    if (!tenantId || !userId) {
      throw new ForbiddenException({
        error: 'TENANT_CONTEXT_REQUIRED',
        message: 'Tenant context is required',
      });
    }
    // Defensa en profundidad: el enlace de acceso solo lo ve un Admin, aunque
    // el decorador del controlador cambie.
    if (!this.tenantContext.hasAnyRole([UserRole.Admin])) {
      throw new ForbiddenException({
        error: 'FORBIDDEN',
        message: 'Only an Admin can manage invitations',
      });
    }
    return { tenantId, userId };
  }

  /** La vista que devuelve la API de una invitación emitida. El enlace viaja solo si el correo no pudo salir. */
  private shareable(issued: IssuedAccessLink, emailQueued: boolean): InvitationLink {
    const { link, token, url } = issued;
    return {
      id: link.id,
      email: link.email,
      ...rolesView(link.roles),
      expiresAt: link.expiresAt.toISOString(),
      ...(emailQueued ? {} : { token, link: url }),
      emailQueued,
    };
  }

  /**
   * Invita a alguien al equipo de la inmobiliaria. El token es aleatorio (256 bits), solo se guarda su SHA-256 y sale
   * por correo transaccional; el enlace vuelve en la respuesta únicamente si el correo no puede salir. NO controla si
   * el correo tiene cuenta en otra inmobiliaria (eso lo ve el invitado al aceptar): así quien invita no averigua nada.
   */
  async invite(data: unknown): Promise<InvitationLink> {
    const validated = parseOrThrow(InviteUserSchema, data, 'Invalid invitation data');
    const { tenantId, userId } = this.requireAdminContext();
    const email = normalizeLoginEmail(validated.email);

    // Dentro de la propia inmobiliaria sí: el Admin ve su equipo.
    const own = await this.prisma.client.user.findFirst({ where: { email: sameEmail(email) }, select: { id: true } });
    if (own) {
      throw new BadRequestException({
        error: 'USER_ALREADY_EXISTS',
        message: 'A user with this email already exists',
      });
    }

    const issued = await this.access.issueStaff({ tenantId, actorId: userId, email, roles: validated.roles }, { forSend: true });
    const emailQueued = await this.access.send(issued, userId);
    this.logger.log(`User invited: invitationId=${issued.link.id} roles=${validated.roles.join(',')}`);
    return this.shareable(issued, emailQueued);
  }

  /**
   * Revoca una invitación pendiente: el enlace deja de servir, deja de listarse y el correo que todavía no salió se
   * cancela. El mismo correo se puede volver a invitar. Admin only, own tenant.
   */
  async revokeInvitation(invitationId: string): Promise<{ id: string; revoked: true }> {
    const { userId } = this.requireAdminContext();
    await this.access.revoke(invitationId, userId);
    return { id: invitationId, revoked: true };
  }

  /** Reenvío: rota el token (el anterior deja de servir) y renueva el plazo. */
  async resendInvitation(invitationId: string): Promise<InvitationLink> {
    const { userId } = this.requireAdminContext();
    const issued = await this.access.rotate(invitationId, { forSend: true });
    const emailQueued = await this.access.send(issued, userId);
    this.logger.log(`Invitation resent: invitationId=${invitationId}`);
    return this.shareable(issued, emailQueued);
  }

  /**
   * «Copiar enlace»: rota el token SIN mandar correo y devuelve el enlace una sola vez. El del correo que ya salió
   * deja de servir. Admin only; queda auditado (el enlace no: `link` se tapa en la bitácora).
   */
  async copyInvitationLink(invitationId: string): Promise<InvitationLink> {
    this.requireAdminContext();
    const issued = await this.access.rotate(invitationId);
    this.logger.log(`Invitation link copied: invitationId=${invitationId}`);
    return this.shareable(issued, false);
  }

  /**
   * «Reenviar verificación»: manda de nuevo al correo de una cuenta sin verificar el enlace con el que su dueño prueba que
   * lo controla. El enlace nunca vuelve en la respuesta. Admin only; con tope por cuenta y por día; queda auditado.
   */
  async resendEmailVerification(userId: string): Promise<EmailVerificationResend> {
    const { userId: actorId, tenantId } = this.requireAdminContext();
    const user = await this.findUserOrThrow(userId);
    if (!user.emailVerificationPending) {
      throw new ConflictException({ error: 'EMAIL_ALREADY_VERIFIED', message: 'This account already verified its email' });
    }
    const emailQueued = await this.access.startVerification({ tenantId, userId, email: user.email, actorId });
    await this.audit.record(this.prisma.client, {
      action: 'UPDATE',
      entity: 'User',
      entityId: userId,
      metadata: { operation: 'email-verification-resend', emailQueued },
    });
    this.logger.log(`Verification link resent: userId=${userId} queued=${emailQueued}`);
    return { emailQueued };
  }

  /**
   * `POST /users/accept-invitation` (alias de `POST /access/complete` por un ciclo): activa la invitación y devuelve el
   * usuario creado, sin abrir sesión. @Public — no JWT required.
   */
  async acceptInvitation(data: unknown) {
    const result = await this.access.completeStaff(data);
    return {
      id: result.id,
      email: result.email,
      firstName: result.firstName,
      lastName: result.lastName,
      ...rolesView(result.roles),
      tenantId: result.tenantId,
      emailVerificationPending: result.emailVerificationPending,
    };
  }

  private async findUserOrThrow(userId: string, db: any = this.prisma.client) {
    const user = await db.user.findFirst({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException({
        error: 'USER_NOT_FOUND',
        message: 'User not found in your organization',
      });
    }
    return user;
  }

  /**
   * Corre `fn` con el cerrojo de los Admin de la inmobiliaria tomado: quitar el rol o dar de baja a un Admin cuenta los
   * demás y escribe dentro de la misma transacción, así dos Admin que se quitan el rol uno al otro a la vez se turnan
   * y el segundo ve que ya no queda otro (en lugar de que los dos cuenten uno y la inmobiliaria quede sin ninguno).
   */
  private async withAdminsLock<T>(fn: (tx: any) => Promise<T>): Promise<T> {
    const tenantId = this.tenantContext.getTenantId()!;
    try {
      return await this.prisma.client.$transaction(
        async (tx: any) => {
          // La espera del cerrojo tiene tope (y queda dentro del plazo de la transacción): si otra operación del
          // equipo lo retiene más, se responde 409 en lugar de agotar la transacción con un 500.
          await tx.$executeRaw(Prisma.sql`SET LOCAL lock_timeout = '5s'`);
          await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`realfy:admins:${tenantId}`}))::text AS locked`);
          // Quien hace el cambio se relee con el cerrojo ya tomado: si mientras esperaba lo degradaron o lo dieron de
          // baja, el cambio ya no es suyo y se rechaza.
          const actor = await tx.user.findFirst({
            where: { id: this.tenantContext.getUserId(), isActive: true, roles: { has: UserRole.Admin } },
            select: { id: true },
          });
          if (!actor) {
            throw new ForbiddenException({ error: 'FORBIDDEN', message: 'Only an Admin can change the team' });
          }
          return fn(tx);
        },
        ADMINS_LOCK_TX_OPTIONS,
      );
    } catch (err) {
      if (isLockWaitExhausted(err)) {
        throw new ConflictException({
          error: 'TEAM_CHANGE_BUSY',
          message: 'Another change to the team is in progress; try again in a moment',
        });
      }
      throw err;
    }
  }

  /**
   * Nunca sin un Admin activo: si el usuario es Admin activo y deja de serlo (le quitan el rol o se da de baja), tiene
   * que quedar otro usuario activo con Admin entre sus roles. Se llama con el cerrojo de los Admin tomado.
   */
  private async assertNotLastAdmin(tx: any, user: { id: string; roles: readonly string[]; isActive: boolean }) {
    if (!user.roles.includes(UserRole.Admin) || !user.isActive) return;
    const others = await tx.user.count({
      where: { roles: { has: UserRole.Admin }, isActive: true, id: { not: user.id } },
    });
    if (others === 0) {
      throw new ConflictException({
        error: 'LAST_ADMIN',
        message: 'The organization must keep at least one active Admin',
      });
    }
  }

  /**
   * `PATCH /users/:id {role}`: deja al usuario con ese único rol. Es el mismo cambio que `updateRoles` con una lista de
   * uno, con su cerrojo y su auditoría.
   */
  async updateRole(userId: string, data: unknown) {
    if (data && typeof data === 'object' && 'roles' in data) {
      throw new BadRequestException({
        error: 'ROLES_NOT_ACCEPTED_HERE',
        message: 'This route takes a single `role`; use PATCH /users/:id/roles to assign several roles',
      });
    }
    const { role } = parseOrThrow(UpdateUserSchema, data, 'Invalid role');
    return this.applyRoles(userId, [role]);
  }

  /**
   * `PATCH /users/:id/roles {roles}`: reemplaza todos los roles del usuario (los permisos son la unión, ADR-0025).
   * Admin only, own tenant.
   */
  async updateRoles(userId: string, data: unknown) {
    const { roles } = parseOrThrow(UpdateUserRolesSchema, data, 'Invalid roles');
    return this.applyRoles(userId, roles);
  }

  /**
   * Escribe los roles con el cerrojo de los Admin tomado: quitar Admin a quien lo tenía exige que quede otro Admin
   * activo. El mismo conjunto (en cualquier orden) no es un cambio: no escribe ni audita. Un cambio deja en la misma
   * transacción una fila de auditoría con los roles antes y después.
   */
  private async applyRoles(userId: string, wanted: readonly UserRole[]) {
    const roles = sortUserRoles(wanted);
    const { before, updated, changed } = await this.withAdminsLock(async (tx) => {
      // Se relee dentro del cerrojo: otro pedido pudo cambiarlo mientras tanto.
      const user = await this.findUserOrThrow(userId, tx);
      const current = sortUserRoles(user.roles);
      if (current.length === roles.length && current.every((r, i) => r === roles[i])) {
        // Sin cambio no hay fila del servicio: se anota para que el interceptor tampoco escriba una genérica.
        this.tenantContext.noteServiceAudit();
        return { before: current, updated: user, changed: false };
      }
      if (!roles.includes(UserRole.Admin)) {
        await this.assertNotLastAdmin(tx, { ...user, roles: current });
      }
      const saved = await tx.user.update({ where: { id: userId }, data: { roles } });
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'User',
        entityId: userId,
        before: { roles: current },
        after: { roles },
        metadata: { operation: 'role-change' },
        ipAddress: this.tenantContext.getIpAddress(),
      });
      return { before: current, updated: saved, changed: true };
    });

    // Quien deja de ser Admin ya no puede invitar: lo que invitó deja de servir.
    if (changed && before.includes(UserRole.Admin) && !roles.includes(UserRole.Admin)) {
      await this.access.revokeOpenCreatedBy(userId, this.tenantContext.getUserId() ?? userId);
    }
    if (changed) this.logger.log(`User roles updated: userId=${userId} from=${before.join(',')} to=${roles.join(',')}`);
    return { id: updated.id, email: updated.email, ...rolesView(updated.roles) };
  }

  /** Da de baja a un usuario y cierra sus sesiones. */
  async deactivate(userId: string) {
    if (userId === this.tenantContext.getUserId()) {
      throw new BadRequestException({
        error: 'CANNOT_DEACTIVATE_SELF',
        message: 'You cannot deactivate your own account',
      });
    }

    const updated = await this.withAdminsLock(async (tx) => {
      const user = await this.findUserOrThrow(userId, tx);
      await this.assertNotLastAdmin(tx, { ...user, roles: sortUserRoles(user.roles) });
      return tx.user.update({ where: { id: userId }, data: { isActive: false } });
    });
    await this.prisma.baseClient.refreshToken.updateMany({
      where: { userId },
      data: { isRevoked: true },
    });
    // Lo que invitó sigue sin servir: las invitaciones abiertas que creó se revocan.
    await this.access.revokeOpenCreatedBy(userId, this.tenantContext.getUserId() ?? userId);
    // Una cuenta dada de baja no cambia de correo: el pedido pendiente deja de servir.
    await this.access.revokeEmailChanges(userId, this.tenantContext.getUserId() ?? userId);

    this.logger.log(`User deactivated: userId=${userId}`);
    return { id: updated.id, email: updated.email, isActive: updated.isActive };
  }

  async reactivate(userId: string) {
    const user = await this.findUserOrThrow(userId);
    // Una cuenta que nunca probó su correo (se dio de baja antes de la verificación) vuelve sin poder ingresar hasta que su dueño lo pruebe.
    const unproven = !user.emailVerifiedAt && !user.emailVerificationPending;
    const updated = await this.prisma.client.user.update({
      where: { id: user.id },
      data: { isActive: true, ...(unproven ? { emailVerificationPending: true } : {}) },
    });
    if (unproven) {
      await this.access.startVerificationQuietly({ tenantId: user.tenantId, userId: user.id, email: user.email, actorId: this.tenantContext.getUserId() ?? null });
    }

    this.logger.log(`User reactivated: userId=${userId}`);
    return { id: updated.id, email: updated.email, isActive: updated.isActive };
  }
}
