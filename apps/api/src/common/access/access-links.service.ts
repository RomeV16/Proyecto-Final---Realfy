import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CompleteAccessSchema,
  MessageChannel,
  MessageStatus,
  UserRole,
  type AccessInspection,
} from '@realfy/shared';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CommonEmailService } from '../email/common-email.service';
import { OutboxService, TRANSACTIONAL_RELATED_TYPE } from '../messaging/outbox.service';
import { parseOrThrow } from '../validation/zod';
import { normalizeLoginEmail, sameEmail } from '../auth/login-email';
import { lockEmail } from '../auth/email-lock';
import {
  buildWebLink,
  expiryFromNow,
  generateOneTimeToken,
  hashToken,
  INVITATION_TTL_MS,
  EMAIL_CHANGE_TTL_MS,
  resolveWebBaseUrl,
} from '../auth/one-time-token';

/** Ruta de la página común de activación; el token va en el fragmento (`#t=`). */
const ACTIVATE_PATH = '/activar';

const BCRYPT_ROUNDS = 12;

/** Envíos por correo que admite un mismo enlace (el primero y los reenvíos). Pasado el tope hay que revocarlo y emitir otro. */
export const MAX_SENDS_PER_LINK = 5;

/** Invitaciones por correo que una inmobiliaria puede mandar en 24 horas, salvo que `ACCESS_LINK_DAILY_SEND_LIMIT` diga otra cosa. */
export const DEFAULT_DAILY_SENDS_PER_TENANT = 50;

/** Invitaciones por correo de todas las inmobiliarias juntas en 24 horas (`ACCESS_LINK_GLOBAL_DAILY_CAP`): el registro es público. */
export const DEFAULT_GLOBAL_DAILY_CAP = 300;

/** Tope diario de una inmobiliaria creada hace menos de `NEW_AGENCY_DAYS` días (`ACCESS_LINK_NEW_AGENCY_DAILY_CAP`). */
export const DEFAULT_NEW_AGENCY_DAILY_CAP = 10;
const NEW_AGENCY_DAYS = 7;

const GLOBAL_SEND_LOCK = 'realfy:access-link-send:global';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Pedidos de cambio del propio correo por usuario y por día. */
const MAX_OWN_EMAIL_CHANGES_PER_DAY = 3;

const tooMany = (error: string, message: string) =>
  new HttpException({ error, message }, HttpStatus.TOO_MANY_REQUESTS);

export interface AccessLinkRow {
  id: string;
  tenantId: string;
  purpose: string;
  email: string;
  roles: UserRole[];
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  revokedAt: Date | null;
  sendCount: number;
}

/** Un enlace de acceso recién emitido o rotado: la fila y el token en claro (que no se guarda). */
export interface IssuedAccessLink {
  link: AccessLinkRow;
  token: string;
  url: string;
}

/** `a***@dominio.com`: lo bastante para que la persona reconozca su correo y nada más. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return '***';
  return `${email.slice(0, 1)}***${email.slice(at)}`;
}

const invalid = () =>
  new BadRequestException({ error: 'ACCESS_LINK_INVALID', message: 'This link is not valid: ask the agency for a new one' });

const notFound = () =>
  new NotFoundException({
    error: 'INVITATION_NOT_FOUND',
    message: 'Pending invitation not found in your organization',
  });

const alreadyPending = () =>
  new ConflictException({
    error: 'INVITATION_ALREADY_PENDING',
    message: 'There is already a pending invitation for this email',
  });

/**
 * Enlaces de acceso de un solo uso. Solo se guarda el SHA-256 del token, que vive en claro una vez (el correo o la
 * respuesta de «Copiar enlace»). Un token se rota al reenviar, se revoca, vence y se reclama una sola vez con una
 * escritura condicionada. Hoy emite el del personal; el tipo (`AccessLinkPurpose`) ya prevé al inquilino y al titular.
 *
 * Los registros de esta clase nunca imprimen el token ni el enlace (lo fija una prueba).
 */
@Injectable()
export class AccessLinksService {
  private readonly logger = new Logger(AccessLinksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly email: CommonEmailService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
  ) {}

  /** El enlace público que se comparte: el token va después de `#t=`, que no llega a ningún servidor ni al `Referer`. */
  buildUrl(token: string): string {
    return buildWebLink(
      resolveWebBaseUrl({
        WEB_BASE_URL: this.config.get<string>('WEB_BASE_URL'),
        CORS_ORIGINS: this.config.get<string>('CORS_ORIGINS'),
      }),
      ACTIVATE_PATH,
      token,
      { fragment: true },
    );
  }

  private intEnv(name: string, fallback: number): number {
    const raw = Number(this.config.get<string>(name));
    return Number.isInteger(raw) && raw > 0 ? raw : fallback;
  }

  /** Tope diario de envíos por inmobiliaria: `ACCESS_LINK_DAILY_SEND_LIMIT` (por defecto 50). */
  private dailyLimit(): number {
    return this.intEnv('ACCESS_LINK_DAILY_SEND_LIMIT', DEFAULT_DAILY_SENDS_PER_TENANT);
  }

  /**
   * Reserva un envío por correo: dentro de una transacción con cerrojos (primero el global, después el de la
   * inmobiliaria, siempre en ese orden) comprueba los topes y anota el envío. El registro propio (`access_link_sends`)
   * es lo que se cuenta, no la bandeja de mensajes: el conteo es el mismo sin servicio de correo. Topes: los envíos de
   * un mismo enlace, los de la inmobiliaria en 24 horas (menos para una creada hace poco: el registro es público) y
   * los de todas las inmobiliarias juntas. El correo de este canal sale aunque el modo de mensajes esté apagado, así
   * que esto es lo que impide usarlo para mandar correo a cualquiera. Con `link`, también suma su `sendCount`.
   */
  async assertCanSend(tenantId: string, link?: { id: string; sendCount: number } | null): Promise<void> {
    await this.prisma.baseClient.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${GLOBAL_SEND_LOCK}))::text AS locked`);
      await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`realfy:access-link-send:${tenantId}`}))::text AS locked`);
      if (link) {
        const fresh = await tx.accessLink.findUnique({ where: { id: link.id }, select: { sendCount: true } });
        if ((fresh?.sendCount ?? link.sendCount) >= MAX_SENDS_PER_LINK) {
          throw tooMany('ACCESS_LINK_SEND_LIMIT', 'This invitation was already sent too many times: revoke it and invite again');
        }
      }
      const since = new Date(Date.now() - DAY_MS);
      const tenant = await tx.tenant.findUnique({ where: { id: tenantId }, select: { createdAt: true } });
      const isNew = !!tenant && Date.now() - tenant.createdAt.getTime() < NEW_AGENCY_DAYS * DAY_MS;
      const tenantLimit = isNew
        ? Math.min(this.dailyLimit(), this.intEnv('ACCESS_LINK_NEW_AGENCY_DAILY_CAP', DEFAULT_NEW_AGENCY_DAILY_CAP))
        : this.dailyLimit();
      const ofTenant = await tx.accessLinkSend.count({ where: { tenantId, createdAt: { gte: since } } });
      if (ofTenant >= tenantLimit) {
        throw tooMany('ACCESS_DAILY_SEND_LIMIT', 'Your organization reached the daily limit of invitation emails: try again tomorrow');
      }
      const overall = await tx.accessLinkSend.count({ where: { createdAt: { gte: since } } });
      if (overall >= this.intEnv('ACCESS_LINK_GLOBAL_DAILY_CAP', DEFAULT_GLOBAL_DAILY_CAP)) {
        throw tooMany('ACCESS_GLOBAL_SEND_LIMIT', 'The service reached its daily limit of invitation emails: try again tomorrow or copy the link');
      }
      await tx.accessLinkSend.create({ data: { tenantId, accessLinkId: link?.id ?? null } });
      if (link) {
        await tx.accessLink.update({ where: { id: link.id }, data: { sendCount: { increment: 1 }, lastSentAt: new Date() } });
      }
    });
  }

  /** Las invitaciones del equipo abiertas (sin usar ni revocar) de la inmobiliaria del pedido. */
  listOpenStaff() {
    return this.prisma.client.accessLink.findMany({
      where: { purpose: 'StaffInvitation', usedAt: null, revokedAt: null },
      select: { id: true, email: true, roles: true, expiresAt: true, createdAt: true },
    });
  }

  /**
   * Emite la invitación del equipo. Una sola abierta por correo: si hay una vigente es un conflicto; si venció se
   * reutiliza rotando el token (y con los roles nuevos), en vez de duplicarla.
   */
  async issueStaff(
    input: { tenantId: string; actorId: string; email: string; roles: UserRole[] },
    options: { forSend?: boolean } = {},
  ): Promise<IssuedAccessLink> {
    const email = normalizeLoginEmail(input.email);
    const open = await this.prisma.client.accessLink.findFirst({
      where: { purpose: 'StaffInvitation', email, usedAt: null, revokedAt: null },
    });
    if (open && open.expiresAt.getTime() > Date.now()) throw alreadyPending();
    if (options.forSend) await this.assertCanSend(input.tenantId, open);
    const { token, tokenHash } = generateOneTimeToken();
    const expiresAt = expiryFromNow(INVITATION_TTL_MS);
    try {
      const row = open
        ? await this.prisma.client.accessLink.update({
            where: { id: open.id },
            data: { roles: input.roles, tokenHash, expiresAt, createdById: input.actorId },
          })
        : await this.prisma.client.accessLink.create({
            data: {
              tenantId: input.tenantId,
              purpose: 'StaffInvitation',
              email,
              roles: input.roles,
              tokenHash,
              expiresAt,
              createdById: input.actorId,
              // El envío ya quedó reservado y contado arriba (`assertCanSend` solo suma a un enlace que ya existía).
              ...(options.forSend ? { sendCount: 1, lastSentAt: new Date() } : {}),
            },
          });
      return { link: row as AccessLinkRow, token, url: this.buildUrl(token) };
    } catch (err) {
      // Dos pedidos a la vez para el mismo correo: el índice único parcial deja pasar uno solo.
      if ((err as { code?: string }).code === 'P2002') throw alreadyPending();
      throw err;
    }
  }

  private async findOpen(id: string): Promise<AccessLinkRow> {
    const row = await this.prisma.client.accessLink.findFirst({
      where: { id, purpose: 'StaffInvitation', usedAt: null, revokedAt: null },
    });
    if (!row) throw notFound();
    return row as AccessLinkRow;
  }

  /**
   * Rota el token (el anterior deja de servir, también el del correo que todavía no salió) y renueva el plazo.
   * Condicionada a que siga abierta: si se usó o se revocó entre la lectura y la escritura, no rota.
   */
  async rotate(id: string, options: { forSend?: boolean } = {}): Promise<IssuedAccessLink> {
    const row = await this.findOpen(id);
    if (options.forSend) await this.assertCanSend(row.tenantId, row);
    const { token, tokenHash } = generateOneTimeToken();
    const expiresAt = expiryFromNow(INVITATION_TTL_MS);
    const { count } = await this.prisma.client.accessLink.updateMany({
      where: { id: row.id, usedAt: null, revokedAt: null },
      data: { tokenHash, expiresAt },
    });
    if (count !== 1) throw notFound();
    await this.cancelPendingMessages(row.id, 'LINK_ROTATED');
    this.logger.log(`Access link rotated: accessLinkId=${row.id}`);
    return { link: { ...row, tokenHash, expiresAt }, token, url: this.buildUrl(token) };
  }

  /**
   * Revoca de un golpe los enlaces abiertos que creó un usuario al que se le dio de baja o se le quitó Admin: un enlace
   * emitido por quien ya no puede invitar no sigue sirviendo ni se puede reenviar desde otra cuenta.
   */
  async revokeOpenCreatedBy(userId: string, actorId: string): Promise<number> {
    const open = await this.prisma.client.accessLink.findMany({
      where: { createdById: userId, purpose: 'StaffInvitation', usedAt: null, revokedAt: null },
      select: { id: true },
    });
    if (open.length === 0) return 0;
    const ids = open.map((l) => l.id);
    const { count } = await this.prisma.client.accessLink.updateMany({
      where: { id: { in: ids }, usedAt: null, revokedAt: null },
      data: { revokedAt: new Date(), revokedById: actorId },
    });
    for (const id of ids) await this.cancelPendingMessages(id, 'INVITATION_REVOKED');
    this.logger.log(`Access links revoked with their creator: createdById=${userId} count=${count}`);
    return count;
  }

  /** Revoca el enlace: deja de servir y el correo que todavía no salió se cancela. */
  async revoke(id: string, actorId: string): Promise<void> {
    await this.findOpen(id);
    const { count } = await this.prisma.client.accessLink.updateMany({
      where: { id, purpose: 'StaffInvitation', usedAt: null, revokedAt: null },
      data: { revokedAt: new Date(), revokedById: actorId },
    });
    if (count !== 1) throw notFound();
    await this.cancelPendingMessages(id, 'INVITATION_REVOKED');
    this.logger.log(`Access link revoked: accessLinkId=${id}`);
  }

  /** Cancela lo que sigue en cola de este enlace y borra el enlace de la bandeja (`vars`). */
  private async cancelPendingMessages(accessLinkId: string, reason: string): Promise<void> {
    // El id del enlace es único: no depende de la inmobiliaria del pedido (la activación es pública y no tiene ninguna).
    await this.prisma.baseClient.messageOutbox.updateMany({
      where: {
        relatedType: TRANSACTIONAL_RELATED_TYPE,
        relatedId: accessLinkId,
        status: { in: [MessageStatus.Pending, MessageStatus.Blocked] },
      },
      data: { status: MessageStatus.Cancelled, statusReason: reason, nextAttemptAt: null, vars: {} },
    });
  }

  /**
   * Encola el enlace por correo, TRANSACCIONAL: sale aunque `MESSAGING_MODE` esté en `off`. Es la única llamada a
   * `enqueueTransactional` del sistema. Sin servicio de correo no encola (el Admin copia el enlace). Nunca hace
   * fallar la operación.
   */
  async send(issued: IssuedAccessLink, actorId: string | null): Promise<boolean> {
    if (!this.email.isConfigured()) return false;
    const { link, token } = issued;
    try {
      await this.cancelPendingMessages(link.id, 'LINK_ROTATED');
      await this.outbox.enqueueTransactional(this.prisma.client, {
        channel: MessageChannel.Email,
        templateKey: 'user_invitation',
        vars: { link: this.buildUrl(token) },
        to: link.email,
        relatedType: TRANSACTIONAL_RELATED_TYPE,
        relatedId: link.id,
        // Una clave por token: el reenvío rota el token y encola un mensaje nuevo.
        idempotencyKey: `AccessLink:${link.id}:${link.tokenHash.slice(0, 16)}`,
        createdByUserId: actorId,
      });
      return true;
    } catch (err) {
      this.logger.error(`Access link email not queued: accessLinkId=${link.id} error=${(err as Error).message}`);
      return false;
    }
  }

  /** Revoca (sin actor: lo hizo el sistema) el enlace cuyo correo resultó ocupado, y cancela lo que siga en cola. */
  private async revokeAfterEmailInUse(id: string): Promise<void> {
    try {
      await this.prisma.baseClient.accessLink.updateMany({
        where: { id, usedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.cancelPendingMessages(id, 'EMAIL_IN_USE');
      this.logger.warn(`Access link revoked, email already in use: accessLinkId=${id}`);
    } catch (err) {
      this.logger.error(`Access link not revoked after EMAIL_IN_USE: accessLinkId=${id} error=${(err as Error).message}`);
    }
  }

  // ---- Cambio de correo de una cuenta del equipo (StaffEmailChange) ----

  /** Si el servicio de correo está configurado: sin él, el enlace de un cambio de correo no puede salir. */
  emailAvailable(): boolean {
    return this.email.isConfigured();
  }

  /** Cambios de correo abiertos y vigentes de la inmobiliaria, por usuario (para mostrarlos en el equipo). */
  async listPendingEmailChanges(): Promise<Map<string, string>> {
    const rows = await this.prisma.client.accessLink.findMany({
      where: { purpose: 'StaffEmailChange', usedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { userId: true, newEmail: true },
    });
    return new Map(rows.filter((r: any) => r.userId && r.newEmail).map((r: any) => [r.userId as string, r.newEmail as string]));
  }

  /**
   * Emite el enlace de cambio de correo de un usuario, que vence en 24 horas y va a la dirección NUEVA. Una sola abierta
   * por usuario: pedir otra revoca la anterior (y cancela lo que quedó en cola de ella). Dos pedidos a la vez para el
   * mismo usuario se turnan con un cerrojo por usuario. Reserva el envío contra los topes (el del enlace y el del aviso).
   */
  async issueEmailChange(input: {
    tenantId: string;
    actorId: string;
    userId: string;
    newEmail: string;
    selfService?: boolean;
  }): Promise<IssuedAccessLink> {
    const newEmail = normalizeLoginEmail(input.newEmail);
    // Quien pide el cambio de su propio correo tiene un tope propio: no puede gastar el de toda la inmobiliaria.
    if (input.selfService) await this.assertUnderOwnEmailChangeCap(input.userId);
    // Dos correos salen por pedido (el enlace y el aviso): los dos cuentan contra los topes diarios.
    await this.assertCanSend(input.tenantId);
    await this.assertCanSend(input.tenantId);
    const { token, tokenHash } = generateOneTimeToken();
    const expiresAt = expiryFromNow(EMAIL_CHANGE_TTL_MS);
    const { row, replaced } = await this.prisma.client.$transaction(async (tx: any) => {
      await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`realfy:email-change:${input.userId}`}))::text AS locked`);
      const open = await tx.accessLink.findMany({
        where: { purpose: 'StaffEmailChange', userId: input.userId, usedAt: null, revokedAt: null },
        select: { id: true },
      });
      if (open.length > 0) {
        await tx.accessLink.updateMany({
          where: { id: { in: open.map((o: { id: string }) => o.id) }, usedAt: null, revokedAt: null },
          data: { revokedAt: new Date(), revokedById: input.actorId },
        });
      }
      const created = await tx.accessLink.create({
        data: {
          tenantId: input.tenantId,
          purpose: 'StaffEmailChange',
          email: newEmail,
          newEmail,
          userId: input.userId,
          tokenHash,
          expiresAt,
          createdById: input.actorId,
          sendCount: 1,
          lastSentAt: new Date(),
        },
      });
      return { row: created, replaced: open.map((o: { id: string }) => o.id) as string[] };
    });
    for (const id of replaced) await this.cancelPendingMessages(id, 'INVITATION_REVOKED');
    return { link: row as AccessLinkRow, token, url: this.buildUrl(token) };
  }

  private async assertUnderOwnEmailChangeCap(userId: string): Promise<void> {
    const recent = await this.prisma.baseClient.accessLink.count({
      where: { purpose: 'StaffEmailChange', userId, createdById: userId, createdAt: { gte: new Date(Date.now() - DAY_MS) } },
    });
    if (recent >= MAX_OWN_EMAIL_CHANGES_PER_DAY) {
      throw tooMany('EMAIL_CHANGE_USER_LIMIT', 'You asked to change your email too many times today: try again tomorrow');
    }
  }

  /** Revoca los cambios de correo abiertos de un usuario (se dio de baja, o lo pidió el Admin). Devuelve cuántos. */
  async revokeEmailChanges(userId: string, actorId: string): Promise<number> {
    const open = await this.prisma.client.accessLink.findMany({
      where: { purpose: 'StaffEmailChange', userId, usedAt: null, revokedAt: null },
      select: { id: true },
    });
    if (open.length === 0) return 0;
    const ids = open.map((o: { id: string }) => o.id);
    const { count } = await this.prisma.client.accessLink.updateMany({
      where: { id: { in: ids }, usedAt: null, revokedAt: null },
      data: { revokedAt: new Date(), revokedById: actorId },
    });
    for (const id of ids) await this.cancelPendingMessages(id, 'INVITATION_REVOKED');
    return count;
  }

  /**
   * Encola el enlace de confirmación (a la dirección nueva) y el aviso sin enlace (a la vieja), los dos transaccionales.
   * Devuelve si el enlace quedó en cola; sin servicio de correo no encola nada. Nunca hace fallar la operación.
   */
  async sendEmailChange(issued: IssuedAccessLink, actorId: string | null, oldEmail: string): Promise<boolean> {
    if (!this.email.isConfigured()) return false;
    const { link, token } = issued;
    const hash = link.tokenHash.slice(0, 16);
    try {
      await this.outbox.enqueueTransactional(this.prisma.client, {
        channel: MessageChannel.Email,
        templateKey: 'email_change_confirm',
        vars: { link: this.buildUrl(token) },
        to: link.email,
        relatedType: TRANSACTIONAL_RELATED_TYPE,
        relatedId: link.id,
        idempotencyKey: `AccessLink:${link.id}:${hash}`,
        createdByUserId: actorId,
      });
      await this.outbox.enqueueTransactional(this.prisma.client, {
        channel: MessageChannel.Email,
        templateKey: 'email_change_notice',
        vars: { newEmail: maskEmail(link.email) },
        to: oldEmail,
        relatedType: TRANSACTIONAL_RELATED_TYPE,
        relatedId: link.id,
        idempotencyKey: `AccessLink:${link.id}:notice:${hash}`,
        createdByUserId: actorId,
      });
      return true;
    } catch (err) {
      this.logger.error(`Email change messages not queued: accessLinkId=${link.id} error=${(err as Error).message}`);
      return false;
    }
  }

  /**
   * Aplica un cambio de correo: quien abre el enlace demuestra que controla la dirección nueva. Con el cerrojo del
   * correo tomado (el mismo del alta y de la activación), reclama el enlace una sola vez, controla que el correo siga
   * libre en TODAS las inmobiliarias (`EMAIL_IN_USE`, que solo ve quien tiene el enlace), cambia el correo, cierra
   * todas las sesiones del usuario y deja la fila de auditoría con el correo antes y después. No abre sesión.
   */
  async completeEmailChange(
    token: unknown,
    origin: { ipAddress?: string | null; userAgent?: string | null } = {},
  ): Promise<{ userId: string; tenantId: string }> {
    const link = await this.findByToken(token);
    if (link.purpose !== 'StaffEmailChange' || !link.userId || !link.newEmail) throw invalid();
    this.assertUsable(link);
    const newEmail = normalizeLoginEmail(link.newEmail);
    const userId = link.userId;
    try {
      return await this.prisma.baseClient.$transaction(async (tx: any) => {
        await lockEmail(tx, newEmail);
        const now = new Date();
        const claimed = await tx.accessLink.updateMany({
          where: { id: link.id, tokenHash: link.tokenHash, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
          data: { usedAt: now },
        });
        if (claimed.count !== 1) {
          const current = await tx.accessLink.findUnique({
            where: { id: link.id },
            select: { usedAt: true, revokedAt: true, tokenHash: true },
          });
          if (current?.revokedAt || current?.tokenHash !== link.tokenHash) throw invalid();
          this.assertUsable({ usedAt: current?.usedAt ?? null, expiresAt: new Date(0) }, now);
        }
        const user = await tx.user.findFirst({ where: { id: userId, tenantId: link.tenantId }, select: { id: true, email: true, isActive: true } });
        // Una cuenta dada de baja no cambia de correo: el enlace ya no sirve.
        if (!user || !user.isActive) throw invalid();
        const taken = await tx.user.findFirst({ where: { email: sameEmail(newEmail), id: { not: userId } }, select: { id: true } });
        if (taken) {
          throw new ConflictException({ error: 'EMAIL_IN_USE', message: 'This email already has an account' });
        }
        await tx.user.update({ where: { id: userId }, data: { email: newEmail } });
        // Cualquier otro pedido de cambio de este usuario deja de servir.
        await tx.accessLink.updateMany({
          where: { purpose: 'StaffEmailChange', userId, usedAt: null, revokedAt: null, id: { not: link.id } },
          data: { revokedAt: now },
        });
        await tx.refreshToken.updateMany({ where: { userId }, data: { isRevoked: true } });
        // Los enlaces de recupero pedidos antes (a la casilla vieja, o sin gastar) dejan de servir con el correo.
        await tx.passwordResetToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } });
        await this.audit.record(tx, {
          action: 'UPDATE',
          entity: 'User',
          entityId: userId,
          userId: null,
          ipAddress: origin.ipAddress ?? null,
          userAgent: origin.userAgent ?? null,
          tenantId: link.tenantId,
          before: { email: user.email },
          after: { email: newEmail },
          metadata: { operation: 'email-change-confirm', requestedById: link.createdById ?? null },
        });
        return { userId, tenantId: link.tenantId };
      });
    } catch (err) {
      if (err instanceof ConflictException && (err.getResponse() as { error?: string }).error === 'EMAIL_IN_USE') {
        await this.revokeAfterEmailInUse(link.id);
      }
      throw err;
    }
  }

  /** Para quién es un enlace, sin gastarlo. Solo lo ve quien tiene el token (el secreto): no revela cuentas. */
  async inspect(token: unknown): Promise<AccessInspection> {
    const link = await this.findByToken(token);
    this.assertUsable(link);
    const tenant = await this.prisma.baseClient.tenant.findUnique({ where: { id: link.tenantId }, select: { name: true } });
    return {
      purpose: link.purpose,
      agencyName: tenant?.name ?? '',
      emailMasked: maskEmail(link.email),
      needsName: link.purpose === 'StaffInvitation',
    };
  }

  /** Si el token es de un cambio de correo (y sirve): la activación pública lo trata distinto, sin contraseña ni sesión. */
  async isEmailChange(token: unknown): Promise<boolean> {
    const link = await this.findByToken(token);
    return link.purpose === 'StaffEmailChange';
  }

  private async findByToken(token: unknown) {
    if (typeof token !== 'string' || token.length === 0 || token.length > 512) throw invalid();
    const link = await this.prisma.baseClient.accessLink.findUnique({ where: { tokenHash: hashToken(token) } });
    if (!link || link.revokedAt) throw invalid();
    return link;
  }

  private assertUsable(link: { usedAt: Date | null; expiresAt: Date }, now: Date = new Date()): void {
    if (link.usedAt) {
      throw new BadRequestException({ error: 'ACCESS_LINK_USED', message: 'This link was already used' });
    }
    if (link.expiresAt.getTime() <= now.getTime()) {
      throw new BadRequestException({ error: 'ACCESS_LINK_EXPIRED', message: 'This link has expired: ask the agency for a new one' });
    }
  }

  /**
   * Activa una invitación del equipo: crea el usuario con los roles de la invitación y la contraseña elegida. El
   * enlace se reclama una sola vez (escritura condicionada). El control de correo ocupado, en esta o en otra
   * inmobiliaria, se hace ACÁ y lo ve solo quien tiene el token: así quien invita no puede averiguar qué correos
   * tienen cuenta en otra inmobiliaria.
   */
  async completeStaff(data: unknown) {
    const body = parseOrThrow(CompleteAccessSchema, data, 'token and password are required');
    const link = await this.findByToken(body.token);
    if (link.purpose !== 'StaffInvitation') throw invalid();
    this.assertUsable(link);
    if (!body.firstName || !body.lastName) {
      throw new BadRequestException({ error: 'VALIDATION_ERROR', message: 'firstName and lastName are required' });
    }
    const email = normalizeLoginEmail(link.email);
    const passwordHash = await bcrypt.hash(body.password, BCRYPT_ROUNDS);

    let user;
    try {
      user = await this.prisma.baseClient.$transaction(async (tx: any) => {
        // Dos altas del mismo correo (activaciones o un registro) se turnan: la segunda ve la cuenta de la primera.
        await lockEmail(tx, email);
        const now = new Date();
        // El reclamo exige el token vigente: si se rotó mientras se calculaba el hash, el viejo no sirve.
        const claimed = await tx.accessLink.updateMany({
          where: { id: link.id, tokenHash: link.tokenHash, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
          data: { usedAt: now },
        });
        if (claimed.count !== 1) {
          const current = await tx.accessLink.findUnique({
            where: { id: link.id },
            select: { usedAt: true, revokedAt: true, tokenHash: true },
          });
          if (current?.revokedAt || current?.tokenHash !== link.tokenHash) throw invalid();
          this.assertUsable({ usedAt: current?.usedAt ?? null, expiresAt: new Date(0) }, now);
        }
        const taken = await tx.user.findFirst({ where: { email: sameEmail(email) }, select: { id: true } });
        if (taken) {
          throw new ConflictException({ error: 'EMAIL_IN_USE', message: 'This email already has an account' });
        }
        const created = await tx.user.create({
          data: {
            email,
            passwordHash,
            firstName: body.firstName,
            lastName: body.lastName,
            roles: link.roles,
            tenantId: link.tenantId,
          },
        });
        await tx.accessLink.update({ where: { id: link.id }, data: { userId: created.id } });
        return created;
      });
    } catch (err) {
      // Quien tiene el token no puede probar correos gratis: avisar que el correo está ocupado gasta el enlace.
      if (err instanceof ConflictException && (err.getResponse() as { error?: string }).error === 'EMAIL_IN_USE') {
        await this.revokeAfterEmailInUse(link.id);
      }
      throw err;
    }

    this.logger.log(`Access link completed: accessLinkId=${link.id} userId=${user.id} tenantId=${link.tenantId}`);
    return user as {
      id: string;
      email: string;
      firstName: string;
      lastName: string;
      roles: UserRole[];
      tenantId: string;
    };
  }
}
