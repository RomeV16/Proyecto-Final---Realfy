import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  AR_TIME_ZONE,
  MESSAGE_TEMPLATES,
  MessageChannel,
  MessageStatus,
  OwnerStatementStatus,
  TRANSACTIONAL_TEMPLATE_KEYS,
  isInsideSendingWindow,
  isTransactionalTemplate,
  nextSendingWindowStart,
  redactMessageVars,
  todayIsoInAR,
  type MessageTemplateKey,
  type SendingWindow,
} from '@realfy/shared';
import { CronBaseService } from '../../common/scheduler/cron.service';
import { TenantCron } from '../../common/scheduler/tenant-cron';
import { PrismaService } from '../../common/prisma/prisma.service';
import { onlyDeleted } from '../../common/prisma/soft-delete';
import { MessagingConfigService } from '../../common/messaging/messaging-config.service';
import { consentBlock, latestConsent } from '../../common/messaging/consent-policy';
import { NotificationsService } from '../notifications/notifications.service';
import { notifyManagement } from './notify-management';
import { OperationalDefaultsService } from '../tenants/operational-defaults.service';
import { completeReply, releaseReplyHold } from '../inbox/reply-hold';
import { MessageAttachmentsService } from './message-attachments.service';
import { MESSAGE_PROVIDERS, type MessageProvider, type MessageAttachment } from './providers/message-provider';

/** Mensajes que toma cada vuelta por inmobiliaria. */
const DISPATCH_BATCH = 50;
/** Intentos antes de darlo por fallido. */
export const MAX_ATTEMPTS = 5;
/** Espera antes de cada reintento, en minutos (después del intento 1, 2, 3, 4). */
const BACKOFF_MINUTES = [1, 5, 30, 120] as const;
/**
 * Un mensaje que quedó "enviándose" más de este tiempo es de una vuelta que se
 * cortó (un reinicio). No se reintenta solo: puede haber salido y WhatsApp no
 * deduplica; queda fallido para que una persona decida reintentarlo.
 */
export const STALE_SENDING_MS = 15 * 60 * 1000;
/** Sin proveedor configurado, el mensaje se vuelve a mirar cada cinco minutos. */
const PROVIDER_RECHECK_MS = 5 * 60 * 1000;

export interface DispatchSummary {
  sent: number;
  retried: number;
  failed: number;
  blocked: number;
  /** Vencieron sin enviarse (retenidos por el envío apagado más tiempo que el máximo). */
  expired: number;
  /** Siguen pendientes (modo apagado, sin proveedor o fuera de horario). */
  held: number;
}

const emptySummary = (): DispatchSummary => ({ sent: 0, retried: 0, failed: 0, blocked: 0, expired: 0, held: 0 });

/**
 * Despacho de la bandeja de salida (ADR-0013). Cada minuto recorre las
 * inmobiliarias activas y, por cada mensaje pendiente que ya venció, aplica en
 * este orden: modo del ambiente, proveedor configurado, lista permitida,
 * consentimiento y horario permitido; recién entonces lo toma, genera el PDF y
 * lo manda. Un error de envío nunca toca la operación que lo encoló.
 */
@Injectable()
export class OutboxDispatcherService extends CronBaseService {
  protected readonly logger = new Logger(OutboxDispatcherService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantCron: TenantCron,
    private readonly config: MessagingConfigService,
    private readonly defaults: OperationalDefaultsService,
    private readonly attachments: MessageAttachmentsService,
    private readonly notifications: NotificationsService,
    @Inject(MESSAGE_PROVIDERS) private readonly providers: MessageProvider[],
  ) {
    super();
  }

  @Cron('* * * * *', { name: 'outbox-dispatch', timeZone: AR_TIME_ZONE })
  async handleDispatch(): Promise<void> {
    await this.runGuarded(async () => {
      const total = emptySummary();
      const summary = await this.tenantCron.forEachActiveTenant('outbox-dispatch', async (tenantId) => {
        const s = await this.dispatchTenant(tenantId);
        for (const k of Object.keys(total) as (keyof DispatchSummary)[]) total[k] += s[k];
      });
      if (total.sent + total.failed + total.retried + total.blocked + total.expired > 0) {
        this.logger.log(
          `Cron job completed: outbox-dispatch tenants=${summary.ok + summary.failed} sent=${total.sent} retried=${total.retried} failed=${total.failed} blocked=${total.blocked} expired=${total.expired} held=${total.held}`,
        );
      }
    }, 'outbox-dispatch');
  }

  /** Una vuelta para la inmobiliaria del contexto. */
  async dispatchTenant(tenantId: string, now: Date = new Date()): Promise<DispatchSummary> {
    const summary = emptySummary();
    await this.failStale(now);

    const off = this.config.mode === 'off';
    if (off) {
      // Los encolados antes de apagar el modo también muestran por qué no salen, y quedan marcados desde cuándo
      // están retenidos (la marca no se pisa: el vencimiento se cuenta desde ahí aunque después los frene otro motivo).
      // Los transaccionales (la invitación al equipo) no se retienen: salen abajo.
      const notTransactional = { templateKey: { notIn: [...TRANSACTIONAL_TEMPLATE_KEYS] } };
      await this.prisma.client.messageOutbox.updateMany({
        where: { status: MessageStatus.Pending, firstHeldAt: null, ...notTransactional },
        data: { firstHeldAt: now },
      });
      const { count } = await this.prisma.client.messageOutbox.updateMany({
        where: {
          status: MessageStatus.Pending,
          ...notTransactional,
          OR: [{ statusReason: null }, { statusReason: { not: 'MESSAGING_OFF' } }],
        },
        data: { statusReason: 'MESSAGING_OFF' },
      });
      summary.held = count;
    }

    // Con el envío apagado solo se buscan los transaccionales; si no, todo lo pendiente.
    const due = await this.prisma.client.messageOutbox.findMany({
      where: {
        status: MessageStatus.Pending,
        ...(off ? { templateKey: { in: [...TRANSACTIONAL_TEMPLATE_KEYS] } } : {}),
        scheduledAt: { lte: now },
        OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
      },
      orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
      take: DISPATCH_BATCH,
    });
    if (due.length === 0) return summary;

    const window: SendingWindow = (await this.defaults.get(tenantId)).messaging;
    const missingProvider = new Set<MessageChannel>();
    const deletedPeople = await this.deletedRecipients(due);
    for (const message of due) {
      // A una persona eliminada no se le escribe (ADR-0020): lo que se encoló antes de la baja se cancela.
      if (message.personId && deletedPeople.has(message.personId)) {
        await this.prisma.client.messageOutbox.update({
          where: { id: message.id },
          data: { status: MessageStatus.Cancelled, statusReason: 'PERSON_DELETED', nextAttemptAt: null },
        });
        // Una respuesta de la bandeja cancelada no va a salir: su consulta deja de estar retenida.
        await releaseReplyHold(this.prisma.client, message.id);
        summary.blocked++;
        continue;
      }
      const outcome = await this.dispatchOne(message, window, now);
      summary[outcome]++;
      const channel = message.channel as MessageChannel;
      if (outcome === 'held' && !this.provider(channel)?.isConfigured()) missingProvider.add(channel);
    }
    if (summary.expired > 0) await this.alertExpired(tenantId, summary.expired, now);
    for (const channel of [...missingProvider].sort((a, b) => a.localeCompare(b))) {
      await this.alertMissingProvider(tenantId, channel);
    }
    return summary;
  }

  /**
   * El enlace de acceso sigue sirviendo: existe, no se usó, no se revocó, no venció y el mensaje es el de su último
   * token (la clave del mensaje lleva el comienzo del hash; una rotación lo cambia).
   */
  private async linkStillValid(message: any, now: Date): Promise<boolean> {
    if (message.relatedType !== 'AccessLink' || !message.relatedId) return false;
    const link = await this.prisma.client.accessLink.findFirst({
      where: { id: message.relatedId },
      select: { id: true, tokenHash: true, usedAt: true, revokedAt: true, expiresAt: true },
    });
    // El aviso de un cambio de correo (a la dirección vieja) informa que se pidió: sale también si el enlace ya se usó o
    // venció, y solo lo frena que se haya revocado (el pedido se canceló o lo reemplazó otro).
    if (message.templateKey === 'email_change_notice') return !!link && !link.revokedAt;
    if (!link || link.usedAt || link.revokedAt) return false;
    if (new Date(link.expiresAt).getTime() <= now.getTime()) return false;
    return String(message.idempotencyKey ?? '').endsWith(`:${String(link.tokenHash).slice(0, 16)}`);
  }

  /** Destinatarios eliminados entre los mensajes de la tanda, en una sola consulta. */
  private async deletedRecipients(due: { personId: string | null }[]): Promise<Set<string>> {
    const ids = [...new Set(due.map((m) => m.personId).filter((id): id is string => !!id))];
    if (ids.length === 0) return new Set();
    const rows: { id: string }[] = await this.prisma.client.person.findMany({
      where: { id: { in: ids }, ...onlyDeleted() },
      select: { id: true },
    });
    return new Set(rows.map((p) => p.id));
  }

  /**
   * `true` si el mensaje es más viejo que el máximo desde que debió salir (`scheduledAt`: la creación, o la hora
   * programada si era a futuro), tenga o no marca de retención y sea cual sea su motivo actual. No depende de
   * `firstHeldAt` (que es un dato informativo): un pendiente sin marca tras días con el despachador detenido
   * también vence. Única excepción: los mensajes con un enlace de un solo uso (la invitación al equipo), que tienen su
   * propio vencimiento. El reintento a mano reinicia `scheduledAt` (deliberado, de a uno).
   */
  private isStaleHeldMessage(message: any, now: Date): boolean {
    const secrets = MESSAGE_TEMPLATES[message.templateKey as MessageTemplateKey]?.secretVars ?? [];
    if (secrets.length > 0) return false;
    return now.getTime() - new Date(message.scheduledAt).getTime() > this.config.maxPendingAgeMs;
  }

  /** Estado final «vencido sin enviar» (`EXPIRED_WHILE_OFF` si lo retenía el envío apagado, `EXPIRED_HELD` si otro motivo): queda a la vista en la cola para reenviarlo a mano y libera la consulta. */
  private async expire(message: any): Promise<void> {
    const { count } = await this.prisma.client.messageOutbox.updateMany({
      where: { id: message.id, status: MessageStatus.Pending },
      data: {
        status: MessageStatus.Expired,
        statusReason: message.statusReason === 'MESSAGING_OFF' ? 'EXPIRED_WHILE_OFF' : 'EXPIRED_HELD',
        nextAttemptAt: null,
        vars: redactMessageVars(message.templateKey, message.vars),
      },
    });
    if (count === 0) return;
    this.logger.warn(`Message expired without sending: id=${message.id} scheduledAt=${new Date(message.scheduledAt).toISOString()}`);
    await releaseReplyHold(this.prisma.client, message.id);
  }

  private async alertExpired(tenantId: string, count: number, now: Date): Promise<void> {
    await notifyManagement(this.prisma, this.notifications, tenantId, {
      type: 'SystemAlert',
      title: 'Mensajes vencidos sin enviar',
      message: `${count} mensaje(s) llevaban más tiempo retenidos que el máximo y no se mandaron. Revisalos en la cola de mensajes y reenvialos a mano si corresponde.`,
      entityType: 'Messaging',
      entityId: `expired-${todayIsoInAR(now)}`,
    });
  }

  private provider(channel: MessageChannel): MessageProvider | undefined {
    return this.providers.find((p) => p.channel === channel);
  }

  private async dispatchOne(message: any, window: SendingWindow, now: Date): Promise<keyof DispatchSummary> {
    const db = this.prisma.client;
    const hold = (statusReason: string, nextAttemptAt: Date | null = null) =>
      db.messageOutbox.update({
        where: { id: message.id },
        data: { statusReason, nextAttemptAt, firstHeldAt: message.firstHeldAt ?? now },
      });
    const block = async (statusReason: string) => {
      await db.messageOutbox.update({
        where: { id: message.id },
        // Un mensaje con un enlace de un solo uso que no va a salir no guarda el enlace.
        data: { status: MessageStatus.Blocked, statusReason, vars: redactMessageVars(message.templateKey, message.vars) },
      });
      await releaseReplyHold(db, message.id);
    };

    // Un mensaje retenido por el envío apagado que ya es más viejo que el máximo no sale nunca solo: se comprueba acá,
    // justo antes de cualquier envío, así que al cambiar el modo no puede salir ni uno viejo.
    if (this.isStaleHeldMessage(message, now)) {
      await this.expire(message);
      return 'expired';
    }

    // Un transaccional (la invitación al equipo) solo sale si su enlace sigue sirviendo y es el del último token.
    const transactional = isTransactionalTemplate(message.templateKey);
    if (transactional && !(await this.linkStillValid(message, now))) {
      await db.messageOutbox.update({
        where: { id: message.id },
        data: {
          status: MessageStatus.Cancelled,
          statusReason: 'LINK_NO_LONGER_VALID',
          nextAttemptAt: null,
          vars: redactMessageVars(message.templateKey, message.vars),
        },
      });
      return 'blocked';
    }

    const provider = this.provider(message.channel);
    if (!provider?.isConfigured()) {
      await hold('PROVIDER_NOT_CONFIGURED', new Date(now.getTime() + PROVIDER_RECHECK_MS));
      return 'held';
    }
    // La lista permitida y el consentimiento son de los mensajes a la cartera: la invitación va a quien entra al equipo.
    if (!transactional && !this.config.allowsAddress(message.to)) {
      await block('NOT_IN_ALLOWLIST');
      return 'blocked';
    }
    // La invitación al equipo no depende del consentimiento (no es una persona de la cartera); la del portal sí: una baja
    // explícita del correo la frena (`OPTED_OUT`) y el administrador copia el enlace a mano.
    if (!transactional || message.personId) {
      const latest = await latestConsent(db, { channel: message.channel, tenantId: message.tenantId, personId: message.personId, address: message.to });
      const consent = consentBlock(latest, message.channel, message.templateKey);
      if (consent) {
        await block(consent);
        return 'blocked';
      }
    }
    const audience = MESSAGE_TEMPLATES[message.templateKey as MessageTemplateKey]?.audience;
    // El horario permitido no rige para lo transaccional: la persona espera el enlace al momento de pedirlo.
    if (audience === 'client' && !transactional && !isInsideSendingWindow(now, window)) {
      await hold('QUIET_HOURS', nextSendingWindowStart(now, window));
      return 'held';
    }

    const attempts = message.attempts + 1;
    // Tomarlo: otra instancia del proceso no lo manda dos veces.
    const claimed = await db.messageOutbox.updateMany({
      where: { id: message.id, status: MessageStatus.Pending },
      data: { status: MessageStatus.Sending, statusReason: null, attempts: { increment: 1 } },
    });
    if (claimed.count === 0) return 'held';

    let result;
    try {
      const attachment = await this.attachmentFor(message);
      result = await provider.send({
        id: message.id,
        channel: message.channel,
        to: message.to,
        templateKey: message.templateKey,
        vars: (message.vars ?? {}) as Record<string, string>,
        idempotencyKey: message.idempotencyKey,
        attachment,
      });
    } catch (err) {
      // El PDF no se pudo generar (documento borrado o anulado): reintentar no lo arregla.
      result = { ok: false as const, error: `ATTACHMENT_UNAVAILABLE: ${(err as Error).message}`, retryable: false };
    }

    if (result.ok) {
      await db.messageOutbox.update({
        where: { id: message.id },
        data: {
          status: MessageStatus.Sent,
          providerMsgId: result.providerMsgId,
          sentAt: now,
          error: null,
          nextAttemptAt: null,
          vars: redactMessageVars(message.templateKey, message.vars),
        },
      });
      await this.afterSent(message, now);
      return 'sent';
    }

    if (result.retryable && attempts < MAX_ATTEMPTS) {
      const wait = BACKOFF_MINUTES[Math.min(attempts, BACKOFF_MINUTES.length) - 1];
      await db.messageOutbox.update({
        where: { id: message.id },
        data: {
          status: MessageStatus.Pending,
          error: result.error,
          nextAttemptAt: new Date(now.getTime() + wait * 60_000),
          firstHeldAt: message.firstHeldAt ?? now,
        },
      });
      return 'retried';
    }

    await db.messageOutbox.update({
      where: { id: message.id },
      data: {
        status: MessageStatus.Failed,
        error: result.error,
        nextAttemptAt: null,
        vars: redactMessageVars(message.templateKey, message.vars),
      },
    });
    this.logger.warn(`Message failed: id=${message.id} attempts=${attempts} error=${result.error}`);
    await releaseReplyHold(db, message.id);
    await notifyManagement(this.prisma, this.notifications, message.tenantId, {
      type: 'MessageFailed',
      title: 'Un mensaje no se pudo enviar',
      message: `El mensaje a ${message.to} (${message.templateKey}) no salió: ${result.error}`,
      entityType: 'MessageOutbox',
      entityId: message.id,
    });
    return 'failed';
  }

  /**
   * Un estado de cuenta emitido pasa a Enviado recién cuando el proveedor
   * aceptó el mensaje, no al encolarlo (la lección de DEF-24).
   */
  private async afterSent(message: any, now: Date): Promise<void> {
    // La respuesta de una consulta de la bandeja cumple el plazo de primera respuesta recién al salir.
    await completeReply(this.prisma.client, message.id, now);
    if (message.relatedType !== 'OwnerStatement' || !message.relatedId) return;
    await this.prisma.client.ownerStatement.updateMany({
      where: { id: message.relatedId, status: OwnerStatementStatus.Emitido },
      data: { status: OwnerStatementStatus.Enviado, sentAt: now },
    });
  }

  private async attachmentFor(message: any): Promise<MessageAttachment | undefined> {
    const kind = this.attachments.kindFor(message.templateKey);
    if (!kind || !message.relatedId) return undefined;
    return this.attachments.resolve(kind, message.relatedId);
  }

  private async failStale(now: Date): Promise<void> {
    const where = { status: MessageStatus.Sending, updatedAt: { lt: new Date(now.getTime() - STALE_SENDING_MS) } };
    const stale: { id: string }[] = await this.prisma.client.messageOutbox.findMany({ where, select: { id: true } });
    if (stale.length === 0) return;
    const { count } = await this.prisma.client.messageOutbox.updateMany({
      where: { ...where, id: { in: stale.map((m) => m.id) } },
      data: { status: MessageStatus.Failed, error: 'INTERRUPTED: the dispatch stopped while sending; retry by hand' },
    });
    // Una respuesta de la bandeja que quedó a medias no va a salir sola: la consulta vuelve a vigilarse.
    for (const { id } of stale) await releaseReplyHold(this.prisma.client, id);
    if (count > 0) this.logger.warn(`Interrupted messages marked as failed: ${count}`);
  }

  /** Una vez por día y por canal: hay mensajes trabados porque falta configurar el proveedor. */
  private async alertMissingProvider(tenantId: string, channel: MessageChannel): Promise<void> {
    const variables = channel === MessageChannel.Email ? 'RESEND_API_KEY' : 'WHATSAPP_TOKEN y WHATSAPP_PHONE_NUMBER_ID';
    await notifyManagement(this.prisma, this.notifications, tenantId, {
      type: 'SystemAlert',
      title: `Mensajes por ${channel === MessageChannel.Email ? 'mail' : 'WhatsApp'} sin enviar`,
      message: `La mensajería está activa pero falta configurar el proveedor (${variables}). Los mensajes quedan pendientes.`,
      entityType: 'Messaging',
      entityId: `provider-${channel}`,
    });
  }
}
