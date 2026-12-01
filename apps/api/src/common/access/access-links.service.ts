import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import {
  CompleteAccessSchema,
  MessageChannel,
  MessageStatus,
  UserRole,
  type AccessInspection,
} from '@realfy/shared';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { CommonEmailService } from '../email/common-email.service';
import { OutboxService, TRANSACTIONAL_RELATED_TYPE } from '../messaging/outbox.service';
import { parseOrThrow } from '../validation/zod';
import { normalizeLoginEmail, sameEmail } from '../auth/login-email';
import {
  buildWebLink,
  expiryFromNow,
  generateOneTimeToken,
  hashToken,
  INVITATION_TTL_MS,
  resolveWebBaseUrl,
} from '../auth/one-time-token';

/** Ruta de la página común de activación; el token va en el fragmento (`#t=`). */
const ACTIVATE_PATH = '/activar';

const BCRYPT_ROUNDS = 12;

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
  async issueStaff(input: { tenantId: string; actorId: string; email: string; roles: UserRole[] }): Promise<IssuedAccessLink> {
    const email = normalizeLoginEmail(input.email);
    const open = await this.prisma.client.accessLink.findFirst({
      where: { purpose: 'StaffInvitation', email, usedAt: null, revokedAt: null },
    });
    if (open && open.expiresAt.getTime() > Date.now()) throw alreadyPending();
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
  async rotate(id: string): Promise<IssuedAccessLink> {
    const row = await this.findOpen(id);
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
    await this.prisma.client.messageOutbox.updateMany({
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
      await this.prisma.client.accessLink.update({
        where: { id: link.id },
        data: { sendCount: { increment: 1 }, lastSentAt: new Date() },
      });
      return true;
    } catch (err) {
      this.logger.error(`Access link email not queued: accessLinkId=${link.id} error=${(err as Error).message}`);
      return false;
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

    const user = await this.prisma.baseClient.$transaction(async (tx: any) => {
      // Dos activaciones del mismo correo (de inmobiliarias distintas) se turnan: la segunda ve la cuenta de la primera.
      await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`realfy:email:${email}`}))::text AS locked`);
      const now = new Date();
      const claimed = await tx.accessLink.updateMany({
        where: { id: link.id, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (claimed.count !== 1) {
        const current = await tx.accessLink.findUnique({ where: { id: link.id }, select: { usedAt: true, revokedAt: true } });
        if (current?.revokedAt) throw invalid();
        this.assertUsable({ usedAt: current?.usedAt ?? null, expiresAt: new Date(0) }, now);
      }
      const taken = await tx.user.findFirst({ where: { email: sameEmail(email) }, select: { id: true } });
      if (taken) {
        throw new ConflictException({ error: 'EMAIL_IN_USE', message: 'This email already has an account' });
      }
      // Un correo, una cuenta: las demás invitaciones abiertas de ese correo (de esta o de otra inmobiliaria) vencen.
      await tx.accessLink.updateMany({
        where: { email, purpose: 'StaffInvitation', usedAt: null, revokedAt: null, id: { not: link.id }, expiresAt: { gt: now } },
        data: { expiresAt: now },
      });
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
