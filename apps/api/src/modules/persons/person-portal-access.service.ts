import { ConflictException, Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common';
import {
  ConsentStatus,
  MessageChannel,
  MessageStatus,
  type PersonPortalAccessView,
  type PortalInvitationLink,
  type PortalInvitationStatus,
  type PortalInviteBlocker,
  type PortalLinkDelivery,
} from '@realfy/shared';
import { AccessLinksService, type AccessLinkRow, type IssuedAccessLink } from '../../common/access/access-links.service';
import { PortalAccessService } from '../../common/access/portal-access.service';
import { AuditService } from '../../common/audit/audit.service';
import { normalizeLoginEmail } from '../../common/auth/login-email';
import { CommonEmailService } from '../../common/email/common-email.service';
import { latestConsent } from '../../common/messaging/consent-policy';
import { PrismaService } from '../../common/prisma/prisma.service';
import { includeDeleted } from '../../common/prisma/soft-delete';
import { assertNotDeleted } from '../../common/errors/assert-active';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { revokePortalSessions } from '../portal-auth/portal-sessions';
import { PortalAccessReviewService } from './portal-access-review.service';

const INVITATION = 'PortalInvitation' as const;
const RESET = 'PortalPasswordReset' as const;

const notFoundPerson = () => new NotFoundException({ error: 'PERSON_NOT_FOUND', message: 'Person not found' });

/**
 * El acceso de una persona al portal (inquilino y/o titular), visto y manejado por el personal (Admin y Gerente): la
 * invitación por correo, el reenvío, la revocación, «Copiar enlace» y activar o desactivar el acceso. Los enlaces son
 * los de `AccessLinksService` (un solo uso, correo transaccional, topes de envío).
 */
@Injectable()
export class PersonPortalAccessService {
  private readonly logger = new Logger(PersonPortalAccessService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
    private readonly access: AccessLinksService,
    private readonly portalAccess: PortalAccessService,
    private readonly email: CommonEmailService,
    private readonly reviews: PortalAccessReviewService,
  ) {}

  private async loadPerson(personId: string) {
    const person = await this.prisma.client.person.findFirst({
      where: { id: personId, ...includeDeleted() },
      select: { id: true, email: true, firstName: true, lastName: true, deletedAt: true },
    });
    if (!person) throw notFoundPerson();
    return person;
  }

  /** Cómo va el correo de un enlace: sale del enlace y del último mensaje de la bandeja de salida que le pertenece. */
  private async deliveryOf(link: AccessLinkRow & { personId: string | null }): Promise<PortalLinkDelivery> {
    if (link.expiresAt.getTime() <= Date.now()) return 'expired';
    const message = await this.prisma.client.messageOutbox.findFirst({
      where: { relatedType: 'AccessLink', relatedId: link.id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { status: true, statusReason: true, error: true },
    });
    if (!message) {
      if (!this.email.isConfigured()) return 'noMailService';
      const consent = await latestConsent(this.prisma.client, { channel: MessageChannel.Email, tenantId: (link as { tenantId?: string }).tenantId, personId: link.personId, address: link.email });
      return consent?.status === ConsentStatus.OptOut ? 'optedOut' : 'notSent';
    }
    switch (message.status) {
      case MessageStatus.Pending:
        return message.statusReason === 'PROVIDER_NOT_CONFIGURED' ? 'noMailService' : 'sending';
      case MessageStatus.Sending:
        return 'sending';
      case MessageStatus.Sent:
      case MessageStatus.Read:
        return 'sent';
      case MessageStatus.Delivered:
        return 'delivered';
      case MessageStatus.Failed:
        return message.error?.startsWith('BOUNCED') ? 'bounced' : 'failed';
      case MessageStatus.Blocked:
        return message.statusReason === 'OPTED_OUT' ? 'optedOut' : 'failed';
      default:
        return 'notSent';
    }
  }

  private async statusOf(link: AccessLinkRow & { personId: string | null }): Promise<PortalInvitationStatus> {
    const row = link as AccessLinkRow & { lastLoginAt?: never; lastSentAt?: Date | null };
    return {
      id: link.id,
      email: link.email,
      expiresAt: link.expiresAt.toISOString(),
      sendCount: link.sendCount,
      lastSentAt: row.lastSentAt ? row.lastSentAt.toISOString() : null,
      delivery: await this.deliveryOf(link),
    };
  }

  /** Estado del acceso de la persona: nada secreto. */
  async view(personId: string): Promise<PersonPortalAccessView> {
    const tenantId = this.tenantContext.getTenantId()!;
    const person = await this.loadPerson(personId);
    const [credential, portals, invitation, reset] = await Promise.all([
      this.prisma.client.portalCredential.findFirst({
        where: { personId },
        select: { isActive: true, lastLoginAt: true, loginEmail: true, emailVerificationPending: true },
      }),
      this.portalAccess.accessFor(personId, tenantId),
      this.access.findOpenForPerson(personId, INVITATION),
      this.access.findOpenForPerson(personId, RESET),
    ]);
    // Un acceso activo sin correo de ingreso (choque al migrar) no sirve para entrar: se puede invitar de nuevo.
    const working = credential?.isActive === true && !!credential.loginEmail;
    const blocker = this.blockerFor(person, working, portals);
    return {
      personId,
      hasAccess: Boolean(credential),
      isActive: credential?.isActive ?? false,
      lastLoginAt: credential?.lastLoginAt ? credential.lastLoginAt.toISOString() : null,
      loginEmail: credential?.loginEmail ?? null,
      email: person.email ?? null,
      portals,
      invitation: invitation ? await this.statusOf(invitation) : null,
      resetPending: !!reset && reset.expiresAt.getTime() > Date.now(),
      blocker,
      emailVerificationPending: credential?.emailVerificationPending === true,
      review: await this.reviews.openFor(personId),
    };
  }

  private blockerFor(
    person: { email: string | null; deletedAt: Date | null },
    active: boolean,
    portals: { inquilino: boolean; titular: boolean },
  ): PortalInviteBlocker | null {
    if (person.deletedAt) return 'DELETED';
    if (active) return 'ALREADY_ACTIVE';
    if (!person.email || person.email.trim() === '') return 'NO_EMAIL';
    if (!portals.inquilino && !portals.titular) return 'NO_PORTAL';
    return null;
  }

  /** Controla lo que hace falta para invitar y devuelve lo que se necesita de la persona. */
  private async assertInvitable(personId: string): Promise<{ email: string; tenantId: string }> {
    const tenantId = this.tenantContext.getTenantId()!;
    const person = await this.loadPerson(personId);
    // Una persona eliminada responde como en el resto de la API (409 `PERSON_INACTIVE`).
    assertNotDeleted(person, 'person');
    if (!person.email || person.email.trim() === '') {
      throw new BadRequestException({
        error: 'PERSON_NO_EMAIL',
        message: 'Person must have an email address to receive a portal invitation',
      });
    }
    const active = await this.prisma.client.portalCredential.findFirst({
      where: { personId, isActive: true, loginEmail: { not: null } },
      select: { id: true },
    });
    if (active) {
      throw new ConflictException({
        error: 'PORTAL_ALREADY_ACTIVE',
        message: 'The person already has active portal access: send a password reset instead',
      });
    }
    const portals = await this.portalAccess.accessFor(personId, tenantId);
    if (!portals.inquilino && !portals.titular) {
      throw new ConflictException({
        error: 'PORTAL_NOT_APPLICABLE',
        message: 'The person is neither a tenant nor an owner with something to see in a portal',
      });
    }
    const email = normalizeLoginEmail(person.email);
    // Dentro de la propia inmobiliaria el personal sí ve de quién es el correo. Si está en otra, no se le dice: lo ve solo
    // quien activa el enlace (`EMAIL_IN_USE`).
    const other = await this.prisma.client.portalCredential.findFirst({
      where: { loginEmail: email, personId: { not: personId } },
      select: { person: { select: { firstName: true, lastName: true } } },
    });
    if (other) {
      const name = `${other.person.firstName} ${other.person.lastName}`.trim();
      throw new ConflictException({
        error: 'PORTAL_EMAIL_IN_USE',
        params: { name },
        message: `This email already gives portal access to ${name}`,
        name,
      });
    }
    return { email, tenantId };
  }

  /** La vista que devuelve la API de un enlace emitido. El enlace viaja solo si el correo no pudo salir. */
  private shareable(personId: string, issued: IssuedAccessLink, emailQueued: boolean, forceLink = false): PortalInvitationLink {
    const { link, token, url } = issued;
    return {
      id: link.id,
      personId,
      email: link.email,
      expiresAt: link.expiresAt.toISOString(),
      emailQueued,
      ...(emailQueued && !forceLink ? {} : { token, link: url }),
    };
  }

  private async record(entityId: string, operation: string, personId: string, extra: Record<string, unknown> = {}) {
    await this.audit.record(this.prisma.client, {
      action: 'UPDATE',
      entity: 'AccessLink',
      entityId,
      metadata: { operation, personId, ...extra },
    });
  }

  /**
   * Invita a la persona al portal: emite el enlace de un solo uso y lo manda por correo al de su ficha. Si ya había una
   * invitación abierta se reutiliza rotando el token (la anterior deja de servir). El enlace vuelve en la respuesta
   * solo si el correo no puede salir.
   */
  async invite(personId: string): Promise<PortalInvitationLink> {
    const userId = this.tenantContext.getUserId()!;
    const { email, tenantId } = await this.assertInvitable(personId);
    const issued = await this.access.issuePortal(
      { tenantId, actorId: userId, personId, email, purpose: INVITATION },
      { forSend: true },
    );
    const emailQueued = await this.access.send(issued, userId);
    await this.record(issued.link.id, 'portal-access-invite', personId, { emailQueued });
    this.logger.log(`Portal invitation sent: personId=${personId} accessLinkId=${issued.link.id} queued=${emailQueued}`);
    return this.shareable(personId, issued, emailQueued);
  }

  /** Reenvío: igual que invitar, pero exige que haya una invitación abierta. Toma el correo actual de la ficha. */
  async resend(personId: string): Promise<PortalInvitationLink> {
    await this.loadPerson(personId);
    const open = await this.access.findOpenForPerson(personId, INVITATION);
    if (!open) throw this.noInvitation();
    return this.invite(personId);
  }

  private noInvitation() {
    return new NotFoundException({ error: 'PORTAL_INVITATION_NOT_FOUND', message: 'There is no pending portal invitation for this person' });
  }

  /** Revoca la invitación abierta: deja de servir y el correo que todavía no salió se cancela. */
  async revoke(personId: string): Promise<{ id: string; revoked: true }> {
    const userId = this.tenantContext.getUserId()!;
    await this.loadPerson(personId);
    const open = await this.access.findOpenForPerson(personId, INVITATION);
    if (!open) throw this.noInvitation();
    await this.access.revoke(open.id, userId, [INVITATION]);
    await this.record(open.id, 'portal-access-revoke', personId);
    return { id: open.id, revoked: true };
  }

  /**
   * «Copiar enlace»: rota el token SIN mandar correo y devuelve el enlace una sola vez (el que ya salió por correo
   * deja de servir). Queda auditado, sin el enlace.
   */
  async copyLink(personId: string): Promise<PortalInvitationLink> {
    const userId = this.tenantContext.getUserId()!;
    const { email, tenantId } = await this.assertInvitable(personId);
    const issued = await this.access.issuePortal({ tenantId, actorId: userId, personId, email, purpose: INVITATION });
    await this.record(issued.link.id, 'portal-access-link-copy', personId);
    return this.shareable(personId, issued, false, true);
  }

  /** La credencial activa con correo de ingreso de la persona: lo que hace falta para restablecer su contraseña. */
  private async assertResettable(personId: string): Promise<{ email: string; tenantId: string }> {
    const tenantId = this.tenantContext.getTenantId()!;
    const person = await this.loadPerson(personId);
    assertNotDeleted(person, 'person');
    const credential = await this.prisma.client.portalCredential.findFirst({
      where: { personId, isActive: true, loginEmail: { not: null } },
      select: { loginEmail: true },
    });
    if (!credential?.loginEmail) {
      throw new ConflictException({
        error: 'PORTAL_NOT_ACTIVE',
        message: 'The person has no active portal access: invite them instead',
      });
    }
    return { email: credential.loginEmail, tenantId };
  }

  /**
   * «Enviar enlace para cambiar la contraseña» de un acceso activo: emite un restablecimiento (1 hora, un solo uso) y lo
   * manda al correo de acceso. Cuenta contra el presupuesto de las invitaciones y queda auditado, sin el enlace. El enlace
   * vuelve en la respuesta solo si el correo no puede salir.
   */
  async sendPasswordReset(personId: string): Promise<PortalInvitationLink> {
    const userId = this.tenantContext.getUserId()!;
    const { email, tenantId } = await this.assertResettable(personId);
    const issued = await this.access.issuePortal({ tenantId, actorId: userId, personId, email, purpose: RESET }, { forSend: true });
    const emailQueued = await this.access.send(issued, userId);
    await this.record(issued.link.id, 'portal-access-password-reset-send', personId, { emailQueued });
    this.logger.log(`Portal password reset sent by staff: personId=${personId} accessLinkId=${issued.link.id} queued=${emailQueued}`);
    return this.shareable(personId, issued, emailQueued);
  }

  /** «Copiar enlace» de contraseña nueva: rota el restablecimiento sin mandar correo y devuelve el enlace una sola vez. Auditado. */
  async copyPasswordResetLink(personId: string): Promise<PortalInvitationLink> {
    const userId = this.tenantContext.getUserId()!;
    const { email, tenantId } = await this.assertResettable(personId);
    const issued = await this.access.issuePortal({ tenantId, actorId: userId, personId, email, purpose: RESET });
    await this.record(issued.link.id, 'portal-access-password-reset-link-copy', personId);
    return this.shareable(personId, issued, false, true);
  }

  /** «Mantener acceso»: la inmobiliaria decide dejar el acceso como está; la decisión se recuerda y no se vuelve a avisar. */
  async keepReviewedAccess(reviewId: string) {
    const userId = this.tenantContext.getUserId()!;
    const review = await this.reviews.getPending(reviewId);
    await this.reviews.decide(review.id, 'Kept', userId);
    return { id: review.id, personId: review.personId, status: 'Kept' as const };
  }

  /** «Quitar acceso»: desactiva el acceso al portal (con sus sesiones y enlaces, y con bitácora) y cierra la revisión. */
  async revokeReviewedAccess(reviewId: string) {
    const userId = this.tenantContext.getUserId()!;
    const review = await this.reviews.getPending(reviewId);
    // Se reclama la revisión y se desactiva el acceso en una sola transacción: un «Mantener» que corre a la vez gana o pierde
    // entero. Si pierde, no se quita nada; si la desactivación falla, la revisión sigue pendiente.
    const result = await this.prisma.client.$transaction(async (tx: any) => {
      await this.reviews.decide(review.id, 'Revoked', userId, tx);
      return this.disableIn(tx, review.personId);
    });
    return { id: review.id, personId: review.personId, status: 'Revoked' as const, revokedSessions: result.revokedSessions };
  }

  /**
   * «Reenviar verificación»: manda de nuevo al correo de acceso el enlace con el que su dueño prueba que lo controla (el
   * acceso se creó con un enlace copiado a mano). El enlace nunca vuelve en la respuesta. Con tope por acceso y por día.
   */
  async resendEmailVerification(personId: string): Promise<{ emailQueued: boolean }> {
    const userId = this.tenantContext.getUserId()!;
    const tenantId = this.tenantContext.getTenantId()!;
    const person = await this.loadPerson(personId);
    assertNotDeleted(person, 'person');
    const credential = await this.prisma.client.portalCredential.findFirst({
      where: { personId, isActive: true, loginEmail: { not: null } },
      select: { id: true, loginEmail: true, emailVerificationPending: true },
    });
    if (!credential?.loginEmail) {
      throw new ConflictException({ error: 'PORTAL_NOT_ACTIVE', message: 'The person has no active portal access: invite them instead' });
    }
    if (!credential.emailVerificationPending) {
      throw new ConflictException({ error: 'EMAIL_ALREADY_VERIFIED', message: 'This access already verified its email' });
    }
    const emailQueued = await this.access.startVerification({ tenantId, personId, email: credential.loginEmail, actorId: userId });
    await this.record(credential.id, 'portal-email-verification-resend', personId, { emailQueued });
    this.logger.log(`Portal verification link resent: personId=${personId} queued=${emailQueued}`);
    return { emailQueued };
  }

  /**
   * Desactiva el acceso (nada se borra): la persona no puede volver a ingresar, sus sesiones se cierran y los enlaces
   * abiertos dejan de servir. Es lo que pide la unión de dos personas que tienen las dos su acceso. Repetirlo no cambia nada.
   */
  async disable(personId: string) {
    return this.prisma.client.$transaction((tx: any) => this.disableIn(tx, personId));
  }

  /** `disable` dentro de una transacción ya abierta (para que otra escritura y la desactivación valgan juntas o ninguna). */
  private async disableIn(tx: any, personId: string) {
    const tenantId = this.tenantContext.getTenantId()!;
    const person = await tx.person.findFirst({ where: { id: personId }, select: { id: true } });
    if (!person) throw notFoundPerson();
    const credential = await tx.portalCredential.findFirst({ where: { personId, tenantId }, select: { id: true, isActive: true } });
    if (!credential) throw new NotFoundException({ error: 'PORTAL_ACCESS_NOT_FOUND', message: 'The person has no portal access' });
    if (!credential.isActive) return { personId, isActive: false, revokedSessions: 0 };
    await tx.portalCredential.update({ where: { id: credential.id }, data: { isActive: false } });
    // Revocar en bloque también vence: la gracia del refresco no devuelve una sesión a un token así.
    const revoked = { count: await revokePortalSessions(tx, { personId, tenantId }) };
    const links = await this.access.revokeOpenForPerson(personId, this.tenantContext.getUserId() ?? null, tx);
    await this.audit.record(tx, {
      action: 'UPDATE',
      entity: 'PortalCredential',
      entityId: credential.id,
      before: { isActive: true },
      after: { isActive: false },
      metadata: { operation: 'portal-access-deactivate', personId, revokedSessions: revoked.count, revokedLinks: links },
    });
    return { personId, isActive: false, revokedSessions: revoked.count };
  }

  /**
   * Vuelve a activar un acceso desactivado: la persona entra de nuevo con su contraseña y su correo de acceso. Si la
   * credencial perdió el correo (choque al migrar o baja de la persona), hay que invitarla de nuevo.
   */
  async enable(personId: string) {
    const tenantId = this.tenantContext.getTenantId()!;
    const person = await this.loadPerson(personId);
    assertNotDeleted(person, 'person');
    const result = await this.prisma.client.$transaction(async (tx: any) => {
      const credential = await tx.portalCredential.findFirst({
        where: { personId, tenantId },
        select: { id: true, isActive: true, loginEmail: true, emailVerifiedAt: true, emailVerificationPending: true },
      });
      if (!credential) throw new NotFoundException({ error: 'PORTAL_ACCESS_NOT_FOUND', message: 'The person has no portal access' });
      if (credential.isActive) return { personId, isActive: true, loginEmail: null };
      if (!credential.loginEmail) {
        throw new ConflictException({
          error: 'PORTAL_NEEDS_INVITATION',
          message: 'This access has no login email: invite the person again',
        });
      }
      // Un acceso que nunca probó su correo (se desactivó antes de la verificación) vuelve sin poder ingresar hasta que su dueño lo pruebe.
      const unproven = !credential.emailVerifiedAt && !credential.emailVerificationPending;
      await tx.portalCredential.update({
        where: { id: credential.id },
        data: { isActive: true, ...(unproven ? { emailVerificationPending: true } : {}) },
      });
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'PortalCredential',
        entityId: credential.id,
        before: { isActive: false },
        after: { isActive: true },
        metadata: { operation: 'portal-access-enable', personId, emailVerificationPending: unproven },
      });
      return { personId, isActive: true, loginEmail: unproven ? credential.loginEmail : null };
    });
    if (result.loginEmail) {
      await this.access.startVerificationQuietly({ tenantId, personId, email: result.loginEmail, actorId: this.tenantContext.getUserId() ?? null });
    }
    return { personId, isActive: true };
  }
}
