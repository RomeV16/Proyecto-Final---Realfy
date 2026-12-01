import {
  Injectable,
  Logger,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  InviteUserSchema,
  UpdateUserRolesSchema,
  UpdateUserSchema,
  UserRole,
  primaryUserRole,
  sortUserRoles,
  type InvitationLink,
  type TeamMember,
} from '@realfy/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { AccessLinksService, type IssuedAccessLink } from '../../common/access/access-links.service';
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
      this.access.listOpenStaff(),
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
