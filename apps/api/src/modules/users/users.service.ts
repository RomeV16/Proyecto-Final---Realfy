import {
  Injectable,
  Logger,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import {
  AcceptInvitationSchema,
  InviteUserSchema,
  MessageChannel,
  MessageStatus,
  UpdateUserRolesSchema,
  UpdateUserSchema,
  UserRole,
  primaryUserRole,
  sortUserRoles,
  type ShareableLink,
  type TeamMember,
} from '@realfy/shared';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { CommonEmailService } from '../../common/email/common-email.service';
import { OutboxService } from '../../common/messaging/outbox.service';
import { AuditService } from '../../common/audit/audit.service';
import { parseOrThrow } from '../../common/validation/zod';
import { normalizeLoginEmail, sameEmail } from '../../common/auth/login-email';
import {
  buildWebLink,
  expiryFromNow,
  generateOneTimeToken,
  hashToken,
  INVITATION_TTL_MS,
  isExpired,
  resolveWebBaseUrl,
} from '../../common/auth/one-time-token';

const ACCEPT_PATH = '/auth/accept-invitation';

/** Plazos de la transacción del cerrojo de los Admin: esperar para abrirla y para terminarla (la espera del cerrojo es de 5 s). */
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
  private readonly bcryptRounds = 12;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly config: ConfigService,
    private readonly email: CommonEmailService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Equipo de la inmobiliaria: usuarios (activos o desactivados) más las
   * invitaciones que todavía no se aceptaron. Auto-filtrado por tenant.
   */
  async findAll(): Promise<TeamMember[]> {
    const [users, invitations] = await Promise.all([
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
        },
      }),
      this.prisma.client.userInvitation.findMany({
        where: { acceptedAt: null, revokedAt: null },
        select: {
          id: true,
          email: true,
          roles: true,
          expiresAt: true,
          createdAt: true,
        },
      }),
    ]);

    // Una invitación vencida porque su correo ya tiene cuenta (se aceptó otra, acá o en otra inmobiliaria) lo dice.
    const expiredEmails = invitations.filter((i: any) => isExpired(i.expiresAt)).map((i: any) => i.email);
    const registered = new Set<string>(
      expiredEmails.length
        ? (await this.prisma.baseClient.user.findMany({ where: { email: { in: expiredEmails } }, select: { email: true } })).map(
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

  private acceptLink(token: string): string {
    return buildWebLink(
      resolveWebBaseUrl({
        WEB_BASE_URL: this.config.get<string>('WEB_BASE_URL'),
        CORS_ORIGINS: this.config.get<string>('CORS_ORIGINS'),
      }),
      ACCEPT_PATH,
      token,
      { fragment: true },
    );
  }

  /**
   * Encola el enlace por correo en la bandeja de salida si hay servicio de
   * correo (ADR-0013); sin servicio, el Admin lo comparte a mano como antes.
   * Un reenvío cancela el mensaje anterior, que lleva un enlace que ya no
   * sirve. Nunca hace fallar la operación.
   */
  private async mailInvitation(invitation: { id: string; email: string }, link: string, tokenHash: string): Promise<boolean> {
    if (!this.email.isConfigured()) return false;
    try {
      await this.prisma.client.messageOutbox.updateMany({
        where: {
          relatedType: 'UserInvitation',
          relatedId: invitation.id,
          status: { in: [MessageStatus.Pending, MessageStatus.Blocked] },
        },
        data: { status: MessageStatus.Cancelled, vars: {} },
      });
      // Transaccional: sale aunque el envío del ambiente esté apagado (decisión del responsable de producto).
      await this.outbox.enqueueTransactional(this.prisma.client, {
        channel: MessageChannel.Email,
        templateKey: 'user_invitation',
        vars: { link },
        to: invitation.email,
        relatedType: 'UserInvitation',
        relatedId: invitation.id,
        // Una clave por enlace: el reenvío rota el token y encola un mensaje nuevo.
        idempotencyKey: `UserInvitation:${invitation.id}:${tokenHash.slice(0, 16)}`,
        createdByUserId: this.tenantContext.getUserId() ?? null,
      });
      return true;
    } catch (err) {
      this.logger.error(`Invitation email not queued: invitationId=${invitation.id} error=${(err as Error).message}`);
      return false;
    }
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

  /**
   * Un correo, una cuenta en todo el sistema. Se mira con el cliente base (todas las inmobiliarias) y el
   * rechazo es el mismo exista el correo en la propia inmobiliaria o en otra: no revela dónde está.
   */
  private async assertEmailFree(email: string): Promise<void> {
    const existing = await this.prisma.baseClient.user.findFirst({
      where: { email: sameEmail(email) },
      select: { id: true },
    });
    if (existing) {
      throw new BadRequestException({
        error: 'USER_ALREADY_EXISTS',
        message: 'A user with this email already exists',
      });
    }
  }

  /**
   * Invite a user to the current tenant. The token is random (256 bits), only
   * its SHA-256 is stored, and it is returned once, to the Admin, as a link.
   */
  async invite(data: unknown): Promise<ShareableLink> {
    const validated = parseOrThrow(InviteUserSchema, data, 'Invalid invitation data');
    const { tenantId, userId } = this.requireAdminContext();
    const email = normalizeLoginEmail(validated.email);

    await this.assertEmailFree(email);

    const pending = await this.prisma.client.userInvitation.findFirst({
      where: { email: sameEmail(email), acceptedAt: null, revokedAt: null },
    });
    if (pending && !isExpired(pending.expiresAt)) {
      throw new ConflictException({
        error: 'INVITATION_ALREADY_PENDING',
        message: 'There is already a pending invitation for this email',
      });
    }

    const { token, tokenHash } = generateOneTimeToken();
    const expiresAt = expiryFromNow(INVITATION_TTL_MS);

    // Una invitación vencida del mismo correo se reutiliza en vez de duplicarla.
    const invitation = pending
      ? await this.prisma.client.userInvitation.update({
          where: { id: pending.id },
          data: {
            roles: validated.roles,
            token: tokenHash,
            expiresAt,
            invitedByUserId: userId,
          },
        })
      : await this.prisma.client.userInvitation.create({
          data: {
            email,
            tenantId,
            // `role` lo exige el modelo mientras exista la columna; el disparador lo deja en el principal de `roles`.
            role: primaryUserRole(validated.roles) ?? UserRole.Lectura,
            roles: validated.roles,
            invitedByUserId: userId,
            token: tokenHash,
            expiresAt,
          },
        });

    const link = this.acceptLink(token);
    const emailQueued = await this.mailInvitation(invitation, link, tokenHash);
    this.logger.log(`User invited: invitationId=${invitation.id} roles=${validated.roles.join(',')}`);

    return {
      id: invitation.id,
      email: invitation.email,
      ...rolesView(invitation.roles),
      expiresAt: invitation.expiresAt.toISOString(),
      token,
      link,
      emailQueued,
    };
  }

  /**
   * Revoca una invitación pendiente: el enlace deja de servir, deja de listarse y el correo que todavía no salió se
   * cancela. El mismo correo se puede volver a invitar. Admin only, own tenant.
   */
  async revokeInvitation(invitationId: string): Promise<{ id: string; revoked: true }> {
    this.requireAdminContext();
    const open = { id: invitationId, acceptedAt: null, revokedAt: null };
    const invitation = await this.prisma.client.userInvitation.findFirst({ where: open });
    if (!invitation) {
      throw new NotFoundException({
        error: 'INVITATION_NOT_FOUND',
        message: 'Pending invitation not found in your organization',
      });
    }
    // Condicionada: si se aceptó entre la lectura y la escritura, no se revoca.
    const { count } = await this.prisma.client.userInvitation.updateMany({ where: open, data: { revokedAt: new Date() } });
    if (count !== 1) {
      throw new NotFoundException({
        error: 'INVITATION_NOT_FOUND',
        message: 'Pending invitation not found in your organization',
      });
    }
    await this.prisma.client.messageOutbox.updateMany({
      where: { relatedType: 'UserInvitation', relatedId: invitationId, status: { in: [MessageStatus.Pending, MessageStatus.Blocked] } },
      data: { status: MessageStatus.Cancelled, statusReason: 'INVITATION_REVOKED', vars: {} },
    });
    this.logger.log(`Invitation revoked: invitationId=${invitationId}`);
    return { id: invitationId, revoked: true };
  }

  /** Reenvío: rota el token (el anterior deja de servir) y renueva el plazo. */
  async resendInvitation(invitationId: string): Promise<ShareableLink> {
    this.requireAdminContext();

    const invitation = await this.prisma.client.userInvitation.findFirst({
      where: { id: invitationId, acceptedAt: null, revokedAt: null },
    });
    if (!invitation) {
      throw new NotFoundException({
        error: 'INVITATION_NOT_FOUND',
        message: 'Pending invitation not found in your organization',
      });
    }

    const { token, tokenHash } = generateOneTimeToken();
    const expiresAt = expiryFromNow(INVITATION_TTL_MS);
    await this.prisma.client.userInvitation.update({
      where: { id: invitation.id },
      data: { token: tokenHash, expiresAt },
    });

    const link = this.acceptLink(token);
    const emailQueued = await this.mailInvitation(invitation, link, tokenHash);
    this.logger.log(`Invitation resent: invitationId=${invitation.id}`);

    return {
      id: invitation.id,
      email: invitation.email,
      ...rolesView(invitation.roles),
      expiresAt: expiresAt.toISOString(),
      token,
      link,
      emailQueued,
    };
  }

  /**
   * Accept an invitation — creates a user in the inviter's tenant.
   * @Public endpoint — no JWT required.
   */
  async acceptInvitation(data: unknown) {
    const validated = parseOrThrow(
      AcceptInvitationSchema,
      data,
      'token, password, firstName and lastName are required',
    );

    const invitation = await this.prisma.baseClient.userInvitation.findUnique({
      where: { token: hashToken(validated.token) },
    });

    if (!invitation) {
      throw new BadRequestException({
        error: 'INVITATION_NOT_FOUND',
        message: 'Invitation not found',
      });
    }
    if (invitation.acceptedAt) {
      throw new BadRequestException({
        error: 'INVITATION_ALREADY_ACCEPTED',
        message: 'This invitation has already been accepted',
      });
    }
    if (invitation.revokedAt) {
      throw new BadRequestException({
        error: 'INVITATION_REVOKED',
        message: 'This invitation was revoked: ask the agency for a new one',
      });
    }
    if (isExpired(invitation.expiresAt)) {
      throw new BadRequestException({
        error: 'INVITATION_EXPIRED',
        message: 'This invitation has expired',
      });
    }

    // Un correo, una cuenta en todo el sistema: la invitación pudo emitirse antes de que otra inmobiliaria lo usara.
    await this.assertEmailFree(invitation.email);

    const passwordHash = await bcrypt.hash(validated.password, this.bcryptRounds);

    const result = await this.prisma.baseClient.$transaction(async (tx: any) => {
      // Primero se bloquean, ordenadas por id, todas las invitaciones pendientes de ese correo: dos aceptaciones a la
      // vez de invitaciones distintas al mismo correo se turnan en vez de interbloquearse.
      await tx.$queryRaw(Prisma.sql`
        SELECT id FROM user_invitations
        WHERE lower(email) = lower(${invitation.email}) AND "acceptedAt" IS NULL
        ORDER BY id
        FOR UPDATE`);
      // Reclama la invitación primero: si dos pedidos llegan juntos, solo uno
      // pasa de acceptedAt = null.
      const now = new Date();
      const claimed = await tx.userInvitation.updateMany({
        where: { id: invitation.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
        data: { acceptedAt: now },
      });
      if (claimed.count !== 1) {
        // Ya aceptada, o vencida mientras tanto (otra invitación del mismo correo se aceptó primero).
        const current = await tx.userInvitation.findUnique({ where: { id: invitation.id }, select: { acceptedAt: true } });
        throw new BadRequestException(
          current?.acceptedAt
            ? { error: 'INVITATION_ALREADY_ACCEPTED', message: 'This invitation has already been accepted' }
            : { error: 'INVITATION_EXPIRED', message: 'This invitation has expired' },
        );
      }
      // Un correo, una cuenta: las demás invitaciones pendientes de ese correo (de esta o de otra inmobiliaria) vencen
      // en la misma transacción y ya no se pueden usar.
      await tx.userInvitation.updateMany({
        where: { email: { equals: invitation.email, mode: 'insensitive' }, acceptedAt: null, expiresAt: { gt: now }, id: { not: invitation.id } },
        data: { expiresAt: now },
      });
      return tx.user.create({
        data: {
          email: normalizeLoginEmail(invitation.email),
          passwordHash,
          firstName: validated.firstName,
          lastName: validated.lastName,
          roles: invitation.roles,
          tenantId: invitation.tenantId,
        },
      });
    });

    this.logger.log(
      `Invitation accepted: userId=${result.id} tenantId=${invitation.tenantId} roles=${invitation.roles.join(',')}`,
    );

    return {
      id: result.id,
      email: result.email,
      firstName: result.firstName,
      lastName: result.lastName,
      ...rolesView(result.roles),
      tenantId: result.tenantId,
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

    this.logger.log(`User deactivated: userId=${userId}`);
    return { id: updated.id, email: updated.email, isActive: updated.isActive };
  }

  async reactivate(userId: string) {
    const user = await this.findUserOrThrow(userId);
    const updated = await this.prisma.client.user.update({
      where: { id: user.id },
      data: { isActive: true },
    });

    this.logger.log(`User reactivated: userId=${userId}`);
    return { id: updated.id, email: updated.email, isActive: updated.isActive };
  }
}
