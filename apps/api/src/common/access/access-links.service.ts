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
  AccessLinkPurpose,
  CompleteAccessSchema,
  ConsentStatus,
  MessageChannel,
  MessageStatus,
  UserRole,
  type AccessInspection,
} from '@realfy/shared';
import { Prisma, type $Enums } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { CommonEmailService } from '../email/common-email.service';
import { OutboxService, TRANSACTIONAL_RELATED_TYPE } from '../messaging/outbox.service';
import { parseOrThrow } from '../validation/zod';
import { normalizeLoginEmail, sameEmail } from '../auth/login-email';
import { lockEmail } from '../auth/email-lock';
import { releaseStaleUnverifiedRegistrations } from '../auth/unverified-registration';
import {
  buildWebLink,
  expiryFromNow,
  generateOneTimeToken,
  hashToken,
  INVITATION_TTL_MS,
  EMAIL_CHANGE_TTL_MS,
  PASSWORD_RESET_TTL_MS,
  resolveWebBaseUrl,
} from '../auth/one-time-token';
import { latestConsent } from '../messaging/consent-policy';
import type { MessageVars } from '../messaging/message-templates';
import { AuditService } from '../audit/audit.service';
import { TenantContextService } from '../tenant/tenant-context.service';
import { PortalAccessService } from './portal-access.service';
import { revokePortalSessions } from '../../modules/portal-auth/portal-sessions';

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

/** Pedidos públicos de contraseña nueva del portal: tope por inmobiliaria y global en 24 horas (`ACCESS_LINK_RESET_TENANT_DAILY_CAP`, `ACCESS_LINK_RESET_GLOBAL_DAILY_CAP`). No cuentan para los de las invitaciones. */
export const DEFAULT_RESET_TENANT_DAILY_CAP = 30;
export const DEFAULT_RESET_GLOBAL_DAILY_CAP = 200;

/** Tipo de un envío anotado en `access_link_sends`: de él dependen los topes que lo cuentan. */
export type SendKind = 'invite' | 'reset';

const GLOBAL_SEND_LOCK = 'realfy:access-link-send:global';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Pedidos de cambio del propio correo por usuario y por día. */
const MAX_OWN_EMAIL_CHANGES_PER_DAY = 3;

const tooMany = (error: string, message: string) =>
  new HttpException({ error, message }, HttpStatus.TOO_MANY_REQUESTS);

/** Los enlaces de una persona del portal (inquilino o titular): invitación y restablecimiento de contraseña. */
export const PORTAL_PURPOSES = ['PortalInvitation', 'PortalPasswordReset'] as const;
export type PortalPurpose = (typeof PORTAL_PURPOSES)[number];
const STAFF_PURPOSES = ['StaffInvitation'] as const;
/** Lo que se revoca de una persona del portal cuando se le quita el acceso: sus enlaces y la verificación de su correo. */
const PORTAL_PERSON_PURPOSES = [...PORTAL_PURPOSES, 'EmailVerification'] as const;

/** Reenvíos de la verificación de un mismo correo por día (el enlace se rota, no se duplica). */
export const MAX_VERIFICATION_SENDS_PER_DAY = 3;

/** Cuánto sirve cada enlace desde que se emite o se rota. */
function ttlFor(purpose: string): number {
  return purpose === AccessLinkPurpose.PortalPasswordReset ? PASSWORD_RESET_TTL_MS : INVITATION_TTL_MS;
}

export interface AccessLinkRow {
  id: string;
  tenantId: string;
  purpose: string;
  email: string;
  personId: string | null;
  roles: UserRole[];
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  revokedAt: Date | null;
  sendCount: number;
  lastSentAt?: Date | null;
  userId?: string | null;
  /** Dirección a la que se encoló el correo con el token vigente; `null` si el enlace solo se copió o se entregó a mano. */
  deliveredToEmail?: string | null;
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
    private readonly portalAccess: PortalAccessService,
    private readonly audit: AuditService,
    private readonly tenantContext: TenantContextService,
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
   * `kind: 'reset'` (el pedido público de contraseña nueva del portal) tiene topes propios, por inmobiliaria y globales,
   * y no gasta los de las invitaciones: un pedido anónimo no puede dejar sin cupo a la inmobiliaria.
   */
  async assertCanSend(
    tenantId: string,
    link?: { id: string; sendCount: number } | null,
    kind: SendKind = 'invite',
    options: { skipLinkCap?: boolean } = {},
  ): Promise<void> {
    await this.prisma.baseClient.$transaction((tx) => this.reserveSendIn(tx, tenantId, link, kind, options));
  }

  /** `assertCanSend` dentro de una transacción ya abierta: quien reserva y cambia el enlace lo hace de una vez o no hace nada. */
  private async reserveSendIn(
    tx: any,
    tenantId: string,
    link: { id: string; sendCount: number } | null | undefined,
    kind: SendKind,
    options: { skipLinkCap?: boolean },
  ): Promise<void> {
    await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${GLOBAL_SEND_LOCK}))::text AS locked`);
    await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`realfy:access-link-send:${tenantId}`}))::text AS locked`);
    if (link) {
      const fresh = await tx.accessLink.findUnique({ where: { id: link.id }, select: { sendCount: true } });
      if (!options.skipLinkCap && (fresh?.sendCount ?? link.sendCount) >= MAX_SENDS_PER_LINK) {
        throw tooMany('ACCESS_LINK_SEND_LIMIT', 'This invitation was already sent too many times: revoke it and invite again');
      }
    }
    const since = new Date(Date.now() - DAY_MS);
    const tenant = await tx.tenant.findUnique({ where: { id: tenantId }, select: { createdAt: true } });
    const isNew = !!tenant && Date.now() - tenant.createdAt.getTime() < NEW_AGENCY_DAYS * DAY_MS;
    const isReset = kind === 'reset';
    const tenantLimit = isReset
      ? this.intEnv('ACCESS_LINK_RESET_TENANT_DAILY_CAP', DEFAULT_RESET_TENANT_DAILY_CAP)
      : isNew
        ? Math.min(this.dailyLimit(), this.intEnv('ACCESS_LINK_NEW_AGENCY_DAILY_CAP', DEFAULT_NEW_AGENCY_DAILY_CAP))
        : this.dailyLimit();
    const ofTenant = await tx.accessLinkSend.count({ where: { tenantId, kind, createdAt: { gte: since } } });
    if (ofTenant >= tenantLimit) {
      throw tooMany('ACCESS_DAILY_SEND_LIMIT', 'Your organization reached the daily limit of invitation emails: try again tomorrow');
    }
    const overall = await tx.accessLinkSend.count({ where: { kind, createdAt: { gte: since } } });
    const globalLimit = isReset
      ? this.intEnv('ACCESS_LINK_RESET_GLOBAL_DAILY_CAP', DEFAULT_RESET_GLOBAL_DAILY_CAP)
      : this.intEnv('ACCESS_LINK_GLOBAL_DAILY_CAP', DEFAULT_GLOBAL_DAILY_CAP);
    if (overall >= globalLimit) {
      throw tooMany('ACCESS_GLOBAL_SEND_LIMIT', 'The service reached its daily limit of invitation emails: try again tomorrow or copy the link');
    }
    await tx.accessLinkSend.create({ data: { tenantId, accessLinkId: link?.id ?? null, kind } });
    if (link) {
      await tx.accessLink.update({ where: { id: link.id }, data: { sendCount: { increment: 1 }, lastSentAt: new Date() } });
    }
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
            data: { roles: input.roles, tokenHash, expiresAt, createdById: input.actorId, deliveredToEmail: null },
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

  private async findOpen(id: string, purposes: readonly $Enums.AccessLinkPurpose[] = STAFF_PURPOSES): Promise<AccessLinkRow> {
    const row = await this.prisma.client.accessLink.findFirst({
      where: { id, purpose: { in: [...purposes] }, usedAt: null, revokedAt: null },
    });
    if (!row) throw notFound();
    return row as AccessLinkRow;
  }

  /**
   * Rota el token (el anterior deja de servir, también el del correo que todavía no salió) y renueva el plazo.
   * Condicionada a que siga abierta: si se usó o se revocó entre la lectura y la escritura, no rota.
   */
  async rotate(
    id: string,
    options: { forSend?: boolean; purposes?: readonly $Enums.AccessLinkPurpose[] } = {},
  ): Promise<IssuedAccessLink> {
    const row = await this.findOpen(id, options.purposes);
    if (options.forSend) await this.assertCanSend(row.tenantId, row);
    const { token, tokenHash } = generateOneTimeToken();
    const expiresAt = expiryFromNow(ttlFor(row.purpose));
    const { count } = await this.prisma.client.accessLink.updateMany({
      where: { id: row.id, usedAt: null, revokedAt: null },
      data: { tokenHash, expiresAt, deliveredToEmail: null },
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
  async revoke(id: string, actorId: string, purposes: readonly $Enums.AccessLinkPurpose[] = STAFF_PURPOSES): Promise<void> {
    await this.findOpen(id, purposes);
    const { count } = await this.prisma.client.accessLink.updateMany({
      where: { id, purpose: { in: [...purposes] }, usedAt: null, revokedAt: null },
      data: { revokedAt: new Date(), revokedById: actorId },
    });
    if (count !== 1) throw notFound();
    await this.cancelPendingMessages(id, 'INVITATION_REVOKED');
    this.logger.log(`Access link revoked: accessLinkId=${id}`);
  }

  /** Cancela lo que sigue en cola de este enlace y borra el enlace de la bandeja (`vars`). */
  private async cancelPendingMessages(accessLinkId: string, reason: string, db: any = this.prisma.baseClient): Promise<void> {
    // El id del enlace es único: no depende de la inmobiliaria del pedido (la activación es pública y no tiene ninguna).
    await db.messageOutbox.updateMany({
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
   * `enqueueTransactional` del sistema. Sin servicio de correo no encola (el administrador copia el enlace). Para una
   * persona del portal tampoco encola si pidió no recibir correos (`OptOut`): el enlace vuelve en la respuesta y el
   * administrador lo copia a mano. Nunca hace fallar la operación.
   */
  async send(issued: IssuedAccessLink, actorId: string | null): Promise<boolean> {
    if (!this.email.isConfigured()) return false;
    const { link, token } = issued;
    try {
      const message = await this.messageFor(link, token);
      if (!message) return false;
      await this.cancelPendingMessages(link.id, 'LINK_ROTATED');
      await this.outbox.enqueueTransactional(this.prisma.client, {
        channel: MessageChannel.Email,
        ...message,
        to: link.email,
        relatedType: TRANSACTIONAL_RELATED_TYPE,
        relatedId: link.id,
        // Una clave por token: el reenvío rota el token y encola un mensaje nuevo.
        idempotencyKey: `AccessLink:${link.id}:${link.tokenHash.slice(0, 16)}`,
        createdByUserId: actorId,
      });
      // Queda anotado a qué dirección salió con este token: abrirlo prueba que su dueño controla ese correo.
      await this.prisma.baseClient.accessLink.updateMany({
        where: { id: link.id, tokenHash: link.tokenHash },
        data: { deliveredToEmail: normalizeLoginEmail(link.email) },
      });
      return true;
    } catch (err) {
      this.logger.error(`Access link email not queued: accessLinkId=${link.id} error=${(err as Error).message}`);
      return false;
    }
  }

  /** La plantilla y las variables del correo de un enlace; `null` si a esa persona no se le escribe (baja explícita del correo). */
  private async messageFor(link: AccessLinkRow, token: string) {
    const url = this.buildUrl(token);
    if (link.purpose === AccessLinkPurpose.StaffInvitation) {
      return { templateKey: 'user_invitation' as const, vars: { link: url } as MessageVars, personId: null };
    }
    if (link.purpose === AccessLinkPurpose.EmailVerification) {
      // Un correo de seguridad de la propia cuenta: no depende del consentimiento comercial de la persona.
      return { templateKey: 'email_verification' as const, vars: { link: url } as MessageVars, personId: link.personId ?? null };
    }
    if (!link.personId) return null;
    // La baja explícita del correo se respeta: no se encola y la respuesta trae el enlace.
    const consent = await latestConsent(this.prisma.client, { channel: MessageChannel.Email, tenantId: link.tenantId, personId: link.personId, address: link.email });
    if (consent?.status === ConsentStatus.OptOut) return null;
    const tenant = await this.prisma.baseClient.tenant.findUnique({ where: { id: link.tenantId }, select: { name: true } });
    const agency = tenant?.name ?? '';
    if (link.purpose === AccessLinkPurpose.PortalPasswordReset) {
      return { templateKey: 'portal_password_reset' as const, vars: { link: url, agency } as MessageVars, personId: link.personId };
    }
    const access = await this.portalAccess.accessFor(link.personId, link.tenantId);
    return {
      templateKey: 'portal_invitation' as const,
      vars: { link: url, portalName: this.portalAccess.portalName(access), agency } as MessageVars,
      personId: link.personId,
    };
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
      // Queda anotado que este token salió por correo a la dirección nueva: abrirlo prueba que su dueño la controla.
      await this.prisma.baseClient.accessLink.updateMany({
        where: { id: link.id, tokenHash: link.tokenHash },
        data: { deliveredToEmail: normalizeLoginEmail(link.email) },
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
    // Solo un enlace que llegó por correo a la dirección nueva prueba que su dueño la controla; el que el Admin copió, no.
    const proves = this.arrivedByEmail(link, newEmail);
    try {
      const result = await this.prisma.baseClient.$transaction(async (tx: any) => {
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
        await releaseStaleUnverifiedRegistrations(tx, newEmail, now, userId);
        const taken = await tx.user.findFirst({ where: { email: sameEmail(newEmail), id: { not: userId } }, select: { id: true } });
        if (taken) {
          throw new ConflictException({ error: 'EMAIL_IN_USE', message: 'This email already has an account' });
        }
        // Si el enlace llegó a la dirección nueva, su dueño la controla: queda verificada. Si no (el Admin lo copió), el
        // cambio se aplica pero la cuenta queda sin poder ingresar hasta que el dueño de esa dirección la verifique.
        await tx.user.update({
          where: { id: userId },
          data: proves
            ? { email: newEmail, emailVerificationPending: false, emailVerifiedAt: now }
            : { email: newEmail, emailVerificationPending: true, emailVerifiedAt: null },
        });
        await tx.accessLink.updateMany({ where: { userId, purpose: 'EmailVerification', usedAt: null, revokedAt: null }, data: { revokedAt: now } });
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
          metadata: { operation: 'email-change-confirm', requestedById: link.createdById ?? null, verified: proves },
        });
        return { userId, tenantId: link.tenantId };
      });
      if (!proves) await this.startVerificationQuietly({ tenantId: link.tenantId, userId, email: newEmail, actorId: link.createdById ?? null });
      return result;
    } catch (err) {
      if (err instanceof ConflictException && (err.getResponse() as { error?: string }).error === 'EMAIL_IN_USE') {
        await this.revokeAfterEmailInUse(link.id);
      }
      throw err;
    }
  }

  // ---- Verificación del correo (EmailVerification) ----

  /**
   * Emite (o rota) el enlace con el que el dueño del correo prueba que lo controla, y lo manda a esa dirección. Una sola
   * abierta por cuenta: pedir otra reutiliza la abierta rotando el token (el anterior deja de servir). Sale por la puerta
   * transaccional (aunque `MESSAGING_MODE` esté apagado) y cuenta contra los topes de envío; además cada cuenta admite
   * `MAX_VERIFICATION_SENDS_PER_DAY` envíos por día. El enlace nunca vuelve en la respuesta: solo llega al correo, que es lo
   * que lo hace una prueba. Devuelve si quedó en cola (sin servicio de correo, no).
   */
  async startVerification(
    input: { tenantId: string; userId?: string; personId?: string; email: string; actorId: string | null },
    options: { sendKind?: SendKind } = {},
  ): Promise<boolean> {
    // Sin servicio de correo no hay nada que mandar: no se toca el enlace que la persona ya tenga.
    if (!this.email.isConfigured()) return false;
    const email = normalizeLoginEmail(input.email);
    // Quien activa un enlace o pide el reenvío desde la pantalla de ingreso no tiene inmobiliaria en el pedido: se toma la de la cuenta.
    if (this.tenantContext.getTenantId() !== input.tenantId) this.tenantContext.setTenantId(input.tenantId);
    const subject = input.userId ? { userId: input.userId } : { personId: input.personId };
    const subjectKey = input.userId ?? input.personId ?? '';
    const kind = options.sendKind ?? 'invite';
    // El envío se reserva (topes) en la misma transacción que rota el token: si no hay cupo, nada cambia y el enlace que
    // la persona ya tenía sigue sirviendo. Cada pedido que llega a reservar cuenta para el tope por cuenta.
    const { link, token } = await this.prisma.baseClient.$transaction(async (tx: any) => {
      await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`realfy:email-verification:${subjectKey}`}))::text AS locked`);
      const open = await tx.accessLink.findFirst({
        where: { tenantId: input.tenantId, purpose: 'EmailVerification', ...subject, usedAt: null, revokedAt: null },
      });
      const issued = generateOneTimeToken();
      const expiresAt = expiryFromNow(INVITATION_TTL_MS);
      if (open && open.sendCount > 0) {
        const recent = await tx.accessLinkSend.count({
          where: { tenantId: input.tenantId, accessLinkId: open.id, createdAt: { gte: new Date(Date.now() - DAY_MS) } },
        });
        if (recent >= MAX_VERIFICATION_SENDS_PER_DAY) {
          throw tooMany('EMAIL_VERIFICATION_LIMIT', 'The verification email was already sent too many times today: try again tomorrow');
        }
      }
      const row = open
        ? await tx.accessLink.update({
            where: { id: open.id },
            data: { email, tokenHash: issued.tokenHash, expiresAt, createdById: input.actorId, deliveredToEmail: null },
          })
        : await tx.accessLink.create({
            data: {
              tenantId: input.tenantId,
              purpose: 'EmailVerification',
              email,
              ...subject,
              tokenHash: issued.tokenHash,
              expiresAt,
              createdById: input.actorId,
            },
          });
      await this.reserveSendIn(tx, input.tenantId, row, kind, { skipLinkCap: true });
      return { link: { ...row, sendCount: row.sendCount + 1 } as AccessLinkRow, token: issued.token };
    });
    await this.cancelPendingMessages(link.id, 'LINK_ROTATED');
    return this.send({ link, token, url: this.buildUrl(token) }, input.actorId);
  }

  /** Igual que `startVerification` pero sin hacer fallar a quien llama: la cuenta ya quedó creada y se puede reenviar después. */
  async startVerificationQuietly(
    input: { tenantId: string; userId?: string; personId?: string; email: string; actorId: string | null },
    options: { sendKind?: SendKind } = {},
  ): Promise<void> {
    try {
      await this.startVerification(input, options);
    } catch (err) {
      this.logger.warn(`Verification link not sent: ${input.userId ? `userId=${input.userId}` : `personId=${input.personId}`} error=${(err as Error).message}`);
    }
  }

  /**
   * Pedido público de reenvío de la verificación (desde la pantalla de ingreso): para el correo dado, a cada cuenta del
   * equipo o del portal que siga sin verificar le manda el enlace. Nunca dice si el correo existe y nunca falla: los
   * topes (por cuenta y del presupuesto de pedidos públicos) lo frenan en silencio.
   */
  async requestVerificationResend(emailInput: unknown): Promise<void> {
    if (typeof emailInput !== 'string' || emailInput.length === 0 || emailInput.length > 320) return;
    // La respuesta no espera el trabajo: así el tiempo es el mismo exista o no la cuenta.
    void this.resendVerificationFor(normalizeLoginEmail(emailInput));
  }

  /** El trabajo del pedido público de reenvío. Nunca lanza. */
  async resendVerificationFor(email: string): Promise<void> {
    try {
      await this.resendVerificationForUnsafe(email);
    } catch (err) {
      this.logger.warn(`Verification link resend failed: ${(err as Error).message}`);
    }
  }

  private async resendVerificationForUnsafe(email: string): Promise<void> {
    const [users, credentials] = await Promise.all([
      this.prisma.baseClient.user.findMany({
        where: { email: sameEmail(email), isActive: true, emailVerificationPending: true },
        select: { id: true, tenantId: true, email: true },
        take: 5,
      }),
      this.prisma.baseClient.portalCredential.findMany({
        where: { loginEmail: email, isActive: true, emailVerificationPending: true, person: { deletedAt: null } },
        select: { personId: true, tenantId: true, loginEmail: true },
        take: 5,
      }),
    ]);
    for (const u of users) {
      await this.startVerificationQuietly({ tenantId: u.tenantId, userId: u.id, email: u.email, actorId: null }, { sendKind: 'reset' });
    }
    for (const c of credentials) {
      await this.startVerificationQuietly({ tenantId: c.tenantId, personId: c.personId, email: c.loginEmail ?? email, actorId: null }, { sendKind: 'reset' });
    }
  }

  /** Si el token es de una verificación de correo: la activación pública lo trata distinto, sin contraseña ni sesión. */
  async isEmailVerification(token: unknown): Promise<boolean> {
    const link = await this.findByToken(token);
    return link.purpose === 'EmailVerification';
  }

  /**
   * Confirma el correo: quien abre el enlace (que llegó a esa dirección) prueba que la controla. Reclama el enlace una
   * sola vez, comprueba que la cuenta siga existiendo, que siga con ese correo y sin verificar, y la deja verificada.
   * No abre sesión.
   */
  async completeVerification(
    token: unknown,
    origin: { ipAddress?: string | null; userAgent?: string | null } = {},
  ): Promise<{ kind: 'staff' | 'portal'; tenantId: string }> {
    const link = await this.findByToken(token);
    if (link.purpose !== 'EmailVerification' || (!link.userId && !link.personId)) throw invalid();
    this.assertUsable(link);
    const email = normalizeLoginEmail(link.email);
    // Salvaguarda: la prueba es que el enlace llegó por correo; uno que no salió así no verifica nada.
    if (!this.arrivedByEmail(link, email)) throw invalid();
    return this.prisma.baseClient.$transaction(async (tx: any) => {
      const now = new Date();
      const claimed = await tx.accessLink.updateMany({
        where: { id: link.id, tokenHash: link.tokenHash, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (claimed.count !== 1) {
        const current = await tx.accessLink.findUnique({ where: { id: link.id }, select: { usedAt: true, revokedAt: true, tokenHash: true } });
        if (current?.revokedAt || current?.tokenHash !== link.tokenHash) throw invalid();
        this.assertUsable({ usedAt: current?.usedAt ?? null, expiresAt: new Date(0) }, now);
      }
      if (link.userId) {
        const { count } = await tx.user.updateMany({
          where: { id: link.userId, tenantId: link.tenantId, email: sameEmail(email), emailVerificationPending: true },
          data: { emailVerificationPending: false, emailVerifiedAt: now },
        });
        if (count !== 1) throw invalid();
        await this.audit.record(tx, {
          action: 'UPDATE',
          entity: 'User',
          entityId: link.userId,
          userId: null,
          ipAddress: origin.ipAddress ?? null,
          userAgent: origin.userAgent ?? null,
          tenantId: link.tenantId,
          before: { emailVerificationPending: true },
          after: { emailVerificationPending: false },
          metadata: { operation: 'email-verification-confirm' },
        });
        return { kind: 'staff' as const, tenantId: link.tenantId };
      }
      const { count } = await tx.portalCredential.updateMany({
        where: { personId: link.personId, tenantId: link.tenantId, loginEmail: email, emailVerificationPending: true },
        data: { emailVerificationPending: false, emailVerifiedAt: now },
      });
      if (count !== 1) throw invalid();
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'PortalCredential',
        entityId: link.personId as string,
        userId: null,
        ipAddress: origin.ipAddress ?? null,
        userAgent: origin.userAgent ?? null,
        tenantId: link.tenantId,
        before: { emailVerificationPending: true },
        after: { emailVerificationPending: false },
        metadata: { operation: 'portal-email-verification-confirm', personId: link.personId },
      });
      return { kind: 'portal' as const, tenantId: link.tenantId };
    });
  }

  /** Si la cuenta de una verificación sigue sin verificar y con ese correo (si no, el enlace quedó sin efecto). */
  private async verificationStillApplies(link: { userId: string | null; personId: string | null; tenantId: string; email: string }): Promise<boolean> {
    const email = normalizeLoginEmail(link.email);
    if (link.userId) {
      const user = await this.prisma.baseClient.user.findFirst({
        where: { id: link.userId, tenantId: link.tenantId, email: sameEmail(email), emailVerificationPending: true },
        select: { id: true },
      });
      return !!user;
    }
    if (!link.personId) return false;
    const credential = await this.prisma.baseClient.portalCredential.findFirst({
      where: { personId: link.personId, tenantId: link.tenantId, loginEmail: email, emailVerificationPending: true, person: { deletedAt: null } },
      select: { id: true },
    });
    return !!credential;
  }

  /** El enlace abierto (sin usar ni revocar) de una persona del portal para ese propósito, si lo hay. */
  async findOpenForPerson(personId: string, purpose: PortalPurpose): Promise<AccessLinkRow | null> {
    const row = await this.prisma.client.accessLink.findFirst({
      where: { personId, purpose, usedAt: null, revokedAt: null },
    });
    return (row as AccessLinkRow | null) ?? null;
  }

  /**
   * Emite la invitación (o el restablecimiento) del portal de una persona. Una sola abierta por persona y propósito: si
   * ya hay una, se reutiliza rotando el token (la anterior deja de servir, también el correo que no salió) y renovando
   * el plazo, en vez de duplicarla. `actorId` es `null` cuando lo pide la propia persona (restablecimiento público).
   * Un restablecimiento vencido no se reutiliza: se revoca y se emite uno nuevo, con el contador de envíos en cero, así
   * el tope por enlace nunca deja a la persona sin salida. `sendKind: 'reset'` anota el envío en el presupuesto del
   * pedido público.
   */
  async issuePortal(
    input: { tenantId: string; actorId: string | null; personId: string; email: string; purpose: PortalPurpose },
    options: { forSend?: boolean; sendKind?: SendKind } = {},
  ): Promise<IssuedAccessLink> {
    const email = normalizeLoginEmail(input.email);
    let open = await this.findOpenForPerson(input.personId, input.purpose);
    if (open && input.purpose === AccessLinkPurpose.PortalPasswordReset && open.expiresAt.getTime() <= Date.now()) {
      await this.prisma.client.accessLink.updateMany({
        where: { id: open.id, usedAt: null, revokedAt: null },
        data: { revokedAt: new Date(), revokedById: input.actorId },
      });
      await this.cancelPendingMessages(open.id, 'LINK_EXPIRED');
      open = null;
    }
    if (options.forSend) await this.assertCanSend(input.tenantId, open, options.sendKind ?? 'invite');
    const { token, tokenHash } = generateOneTimeToken();
    const expiresAt = expiryFromNow(ttlFor(input.purpose));
    try {
      const row = open
        ? await this.prisma.client.accessLink.update({
            where: { id: open.id },
            data: { email, tokenHash, expiresAt, createdById: input.actorId, deliveredToEmail: null },
          })
        : await this.prisma.client.accessLink.create({
            data: {
              tenantId: input.tenantId,
              purpose: input.purpose,
              email,
              personId: input.personId,
              tokenHash,
              expiresAt,
              createdById: input.actorId,
              // El envío ya quedó reservado y contado arriba (`assertCanSend` solo suma a un enlace que ya existía).
              ...(options.forSend ? { sendCount: 1, lastSentAt: new Date() } : {}),
            },
          });
      if (open) await this.cancelPendingMessages(open.id, 'LINK_ROTATED');
      return { link: row as AccessLinkRow, token, url: this.buildUrl(token) };
    } catch (err) {
      // Dos pedidos a la vez para la misma persona: el índice único parcial deja pasar uno solo.
      if ((err as { code?: string }).code === 'P2002') throw alreadyPending();
      throw err;
    }
  }

  /**
   * Revoca de un golpe los enlaces del portal abiertos de una persona (se la dio de baja, se desactivó su acceso o se
   * unió con otra): dejan de servir y lo que seguía en cola se cancela. Devuelve cuántos.
   */
  async revokeOpenForPerson(personId: string, actorId: string | null, tx?: any): Promise<number> {
    const db = tx ?? this.prisma.client;
    const open = await db.accessLink.findMany({
      where: { personId, purpose: { in: [...PORTAL_PERSON_PURPOSES] }, usedAt: null, revokedAt: null },
      select: { id: true },
    });
    if (open.length === 0) return 0;
    const ids = open.map((l: { id: string }) => l.id);
    const { count } = await db.accessLink.updateMany({
      where: { id: { in: ids }, usedAt: null, revokedAt: null },
      data: { revokedAt: new Date(), revokedById: actorId },
    });
    for (const id of ids) await this.cancelPendingMessages(id, 'INVITATION_REVOKED', tx ?? this.prisma.baseClient);
    this.logger.log(`Portal access links revoked for a person: personId=${personId} count=${count}`);
    return count as number;
  }

  /** Para quién es un enlace, sin gastarlo. Solo lo ve quien tiene el token (el secreto): no revela cuentas. */
  async inspect(token: unknown): Promise<AccessInspection> {
    const link = await this.findByToken(token);
    this.assertUsable(link);
    const isPortal = this.isPortalLink(link);
    if (isPortal && !(await this.portalLinkStillApplies(link))) throw invalid();
    if (link.purpose === AccessLinkPurpose.EmailVerification && !(await this.verificationStillApplies(link))) throw invalid();
    const tenant = await this.prisma.baseClient.tenant.findUnique({ where: { id: link.tenantId }, select: { name: true } });
    return {
      purpose: link.purpose,
      agencyName: tenant?.name ?? '',
      emailMasked: maskEmail(link.email),
      needsName: link.purpose === 'StaffInvitation',
      ...(isPortal && link.personId
        ? { portals: await this.portalAccess.accessFor(link.personId, link.tenantId) }
        : {}),
    };
  }

  /** Si el token es de un cambio de correo (y sirve): la activación pública lo trata distinto, sin contraseña ni sesión. */
  async isEmailChange(token: unknown): Promise<boolean> {
    const link = await this.findByToken(token);
    return link.purpose === 'StaffEmailChange';
  }

  private isPortalLink(link: { purpose: string }): boolean {
    return (PORTAL_PURPOSES as readonly string[]).includes(link.purpose);
  }

  /**
   * Un enlace del portal solo sirve si la persona sigue viva y, para un restablecimiento, si su acceso sigue activo
   * (si no, el enlace quedó sin efecto aunque no haya vencido).
   */
  private async portalLinkStillApplies(link: { purpose: string; personId: string | null; tenantId: string }): Promise<boolean> {
    if (!link.personId) return false;
    const person = await this.prisma.baseClient.person.findFirst({ where: { id: link.personId, tenantId: link.tenantId }, select: { id: true } });
    if (!person) return false;
    if (link.purpose !== AccessLinkPurpose.PortalPasswordReset) return true;
    const credential = await this.prisma.baseClient.portalCredential.findFirst({
      where: { personId: link.personId, tenantId: link.tenantId, isActive: true },
      select: { id: true },
    });
    return !!credential;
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
    // Un enlace que llegó por correo a esta dirección prueba que su dueño la controla; uno que solo se copió, no.
    const delivered = this.arrivedByEmail(link, email);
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
        await releaseStaleUnverifiedRegistrations(tx, email, now);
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
            emailVerificationPending: !delivered,
            emailVerifiedAt: delivered ? now : null,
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

    this.logger.log(`Access link completed: accessLinkId=${link.id} userId=${user.id} tenantId=${link.tenantId} verified=${delivered}`);
    // Creada con un enlace copiado: la cuenta queda sin ingresar hasta que su dueño abra el enlace que llega a su correo.
    if (!delivered) await this.startVerificationQuietly({ tenantId: link.tenantId, userId: user.id, email, actorId: link.createdById ?? null });
    return user as {
      id: string;
      email: string;
      firstName: string;
      lastName: string;
      roles: UserRole[];
      tenantId: string;
      emailVerificationPending: boolean;
    };
  }

  /** Si el enlace llegó por correo a esta dirección (no solo se copió o se entregó a mano). */
  private arrivedByEmail(link: { deliveredToEmail?: string | null }, email: string): boolean {
    return !!link.deliveredToEmail && normalizeLoginEmail(link.deliveredToEmail) === email;
  }
  /**
   * Activa el enlace según para quién es: la invitación del equipo crea el usuario; la del portal crea (o reemplaza) la
   * credencial de la persona; el restablecimiento le cambia la contraseña. El llamador abre la sesión que corresponda.
   * `only` limita a un tipo de enlace (los alias viejos de cada puerta no activan los del otro).
   */
  async complete(
    data: unknown,
    only?: 'staff' | 'portal',
  ): Promise<{ kind: 'staff'; user: Awaited<ReturnType<AccessLinksService['completeStaff']>> } | { kind: 'portal'; personId: string; tenantId: string; emailVerificationPending: boolean }> {
    const body = parseOrThrow(CompleteAccessSchema, data, 'token and password are required');
    const link = await this.findByToken(body.token);
    if (this.isPortalLink(link)) {
      if (only === 'staff') throw invalid();
      return { kind: 'portal', ...(await this.completePortal(body, link)) };
    }
    if (only === 'portal') throw invalid();
    return { kind: 'staff', user: await this.completeStaff(data) };
  }

  /**
   * Activa un enlace del portal. El correo de la credencial (`loginEmail`) es el del enlace. En una sola transacción,
   * con la persona y el correo bloqueados: reclama el enlace (una sola vez), controla que ningún otro acceso use ese
   * correo en ninguna inmobiliaria (`EMAIL_IN_USE`, que solo ve quien tiene el token), crea o actualiza la credencial,
   * cierra las sesiones anteriores y deja sin efecto los demás enlaces abiertos de la persona.
   */
  private async completePortal(
    body: { token: string; password: string },
    link: Awaited<ReturnType<AccessLinksService['findByToken']>>,
  ): Promise<{ personId: string; tenantId: string; emailVerificationPending: boolean }> {
    this.assertUsable(link);
    const personId = link.personId;
    if (!personId) throw invalid();
    const email = normalizeLoginEmail(link.email);
    const delivered = this.arrivedByEmail(link, email);
    let pending = false;
    const isReset = link.purpose === AccessLinkPurpose.PortalPasswordReset;
    const passwordHash = await bcrypt.hash(body.password, BCRYPT_ROUNDS);

    try {
      await this.prisma.baseClient.$transaction(async (tx: any) => {
        // Dos activaciones del mismo correo se turnan: la segunda ve la credencial de la primera.
        await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`realfy:portal-email:${email}`}))::text AS locked`);
        // Se bloquea la persona viva: una baja que corre a la vez espera o se ve, y nunca queda una credencial activa de
        // una persona eliminada.
        const alive: { id: string }[] = await tx.$queryRaw(Prisma.sql`
          SELECT id FROM persons WHERE id = ${personId} AND "tenantId" = ${link.tenantId} AND "deletedAt" IS NULL FOR UPDATE`);
        if (alive.length === 0) throw invalid();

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

        const existing = await tx.portalCredential.findUnique({ where: { personId }, select: { id: true, isActive: true } });
        if (isReset) {
          // Solo se restablece un acceso que existe y está activo: si lo desactivaron, el enlace no lo reactiva.
          if (!existing?.isActive) throw invalid();
          // Un restablecimiento que llegó por correo al correo de acceso prueba que su dueño lo controla.
          const current = await tx.portalCredential.findUnique({ where: { id: existing.id }, select: { loginEmail: true, emailVerificationPending: true } });
          const proves = delivered && current?.loginEmail === email;
          await tx.portalCredential.update({
            where: { id: existing.id },
            data: { passwordHash, ...(proves ? { emailVerificationPending: false, emailVerifiedAt: now } : {}) },
          });
          pending = !!current?.emailVerificationPending && !proves;
          if (proves) {
            await tx.accessLink.updateMany({ where: { personId, purpose: 'EmailVerification', usedAt: null, revokedAt: null }, data: { revokedAt: now } });
          }
        } else {
          const taken = await tx.portalCredential.findFirst({ where: { loginEmail: email, personId: { not: personId } }, select: { id: true } });
          if (taken) throw new ConflictException({ error: 'EMAIL_IN_USE', message: 'This email already has an account' });
          pending = !delivered;
          const verification = { emailVerificationPending: pending, emailVerifiedAt: pending ? null : now };
          if (existing) {
            await tx.portalCredential.update({ where: { id: existing.id }, data: { passwordHash, isActive: true, loginEmail: email, ...verification } });
          } else {
            await tx.portalCredential.create({ data: { personId, tenantId: link.tenantId, passwordHash, isActive: true, loginEmail: email, ...verification } });
          }
        }
        // La contraseña nueva es la única que vale: cierra las sesiones anteriores y deja sin efecto los demás enlaces.
        const revokedSessions = await revokePortalSessions(tx, { personId });
        await tx.accessLink.updateMany({
          where: { personId, purpose: { in: [...PORTAL_PURPOSES] }, usedAt: null, revokedAt: null, id: { not: link.id } },
          data: { revokedAt: now },
        });
        // Queda en la bitácora (sin el token ni la contraseña): quien activa no tiene usuario del personal.
        await this.audit.record(tx, {
          action: 'UPDATE',
          entity: 'PortalCredential',
          entityId: existing?.id ?? personId,
          tenantId: link.tenantId,
          userId: null,
          metadata: {
            operation: isReset ? 'portal-password-reset-complete' : 'portal-access-complete',
            personId,
            accessLinkId: link.id,
            revokedSessions,
            emailVerificationPending: pending,
          },
        });
      });
    } catch (err) {
      const code = (err as { code?: string }).code;
      const inUse = err instanceof ConflictException && (err.getResponse() as { error?: string }).error === 'EMAIL_IN_USE';
      // Quien tiene el token no puede probar correos gratis: avisar que el correo está ocupado gasta el enlace.
      if (inUse || code === 'P2002') {
        await this.revokeAfterEmailInUse(link.id);
        if (code === 'P2002') throw new ConflictException({ error: 'EMAIL_IN_USE', message: 'This email already has an account' });
      }
      throw err;
    }

    this.logger.log(`Portal access link completed: accessLinkId=${link.id} personId=${personId} purpose=${link.purpose} verificationPending=${pending}`);
    // Creado con un enlace copiado: queda sin ingresar hasta que su dueño abra el enlace que llega a su correo.
    if (pending && !isReset) await this.startVerificationQuietly({ tenantId: link.tenantId, personId, email, actorId: link.createdById ?? null });
    return { personId, tenantId: link.tenantId, emailVerificationPending: pending };
  }
}
