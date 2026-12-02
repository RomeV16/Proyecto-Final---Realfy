import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';
import { normalizeEmail } from '@realfy/shared';
import { MessagingConfigService } from '../messaging/messaging-config.service';
import { maskEmail } from '../logger/redact';

export interface EmailParams {
  to: string;
  subject: string;
  html: string;
  attachments?: { filename: string; content: Buffer }[];
}

/**
 * Resultado de un envío. El transporte no lanza: quien llama decide qué hacer
 * con un envío salteado (sin RESEND_API_KEY) o fallido.
 */
export type EmailResult =
  | { status: 'sent'; id: string }
  | { status: 'skipped'; reason?: 'MESSAGING_OFF' | 'NOT_IN_ALLOWLIST' }
  | { status: 'failed'; error: string };

/**
 * Para qué se manda (ADR-0013):
 * - `outbox`: lo manda el despacho de la bandeja de salida, que ya aplicó el
 *   modo del ambiente, la lista permitida y el consentimiento.
 * - `transactional`: lo pidió la misma persona que lo recibe (recupero de
 *   contraseña); no depende del modo.
 * - `direct` (por defecto): cualquier otro mail. Respeta MESSAGING_MODE: con
 *   `off` no sale y con `allowlist` solo sale a las direcciones de la lista.
 */
export interface EmailSendOptions {
  purpose?: 'outbox' | 'transactional' | 'direct';
  /** Clave de idempotencia de Resend: el mismo envío repetido en 24 h sale una vez. */
  idempotencyKey?: string;
}

/** Único transporte de mail de la API (Resend). */
@Injectable()
export class CommonEmailService {
  private readonly logger = new Logger(CommonEmailService.name);
  private readonly resend: Resend | null;
  private readonly fromAddress: string;
  private readonly messaging: MessagingConfigService;

  constructor(private readonly config: ConfigService) {
    this.messaging = new MessagingConfigService(config);
    const apiKey = this.config.get<string>('RESEND_API_KEY');
    if (apiKey) {
      this.resend = new Resend(apiKey);
    } else {
      this.resend = null;
      this.logger.warn(
        'RESEND_API_KEY not configured — email delivery disabled. Set the env var to enable.',
      );
    }
    this.fromAddress = this.messaging.resend.from;
  }

  /** Whether the email service is configured and ready to send. */
  isConfigured(): boolean {
    return this.resend !== null;
  }

  /**
   * Por qué un envío directo a esa dirección no saldría, antes de armarlo: el modo del ambiente
   * (`MESSAGING_OFF`, `NOT_IN_ALLOWLIST`) o el servicio sin configurar. `null` si saldría.
   */
  directBlock(to: string): 'MESSAGING_OFF' | 'NOT_IN_ALLOWLIST' | 'EMAIL_NOT_CONFIGURED' | null {
    const address = normalizeEmail(to) ?? to;
    if (!this.messaging.allowsAddress(address)) {
      return this.messaging.mode === 'off' ? 'MESSAGING_OFF' : 'NOT_IN_ALLOWLIST';
    }
    return this.resend ? null : 'EMAIL_NOT_CONFIGURED';
  }

  /**
   * Send an email via Resend and report what happened. Never throws: a missing
   * configuration is `skipped` and a delivery error is `failed`, both logged.
   *
   * Optional `attachments` are passed through to Resend v6 as
   * `{ filename: string; content: Buffer }[]`.
   */
  async send(params: EmailParams, options: EmailSendOptions = {}): Promise<EmailResult> {
    const purpose = options.purpose ?? 'direct';
    if (purpose === 'direct') {
      const address = normalizeEmail(params.to) ?? params.to;
      if (!this.messaging.allowsAddress(address)) {
        const reason = this.messaging.mode === 'off' ? 'MESSAGING_OFF' : 'NOT_IN_ALLOWLIST';
        this.logger.warn('Email held by MESSAGING_MODE', { to: maskEmail(params.to), subject: params.subject, reason });
        return { status: 'skipped', reason };
      }
    }

    if (!this.resend) {
      this.logger.warn('Email skipped — Resend not configured', {
        to: maskEmail(params.to),
        subject: params.subject,
      });
      return { status: 'skipped' };
    }

    try {
      const result = await this.resend.emails.send({
        from: this.fromAddress,
        to: [params.to],
        subject: params.subject,
        html: params.html,
        ...(params.attachments?.length ? { attachments: params.attachments } : {}),
      }, options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : undefined);

      // El SDK no lanza cuando la API rechaza el envío: devuelve `error` (DEF-65).
      if (result.error || !result.data?.id) {
        const error = result.error ? `${result.error.name}: ${result.error.message}` : 'Resend did not return an id';
        this.logger.error('Email rejected by Resend', { to: maskEmail(params.to), subject: params.subject, error });
        return { status: 'failed', error };
      }

      this.logger.log('Email sent successfully', {
        to: maskEmail(params.to),
        subject: params.subject,
        resendId: result.data.id,
      });

      return { status: 'sent', id: result.data.id };
    } catch (error) {
      const message = (error as Error).message;
      this.logger.error('Email delivery failed', {
        to: maskEmail(params.to),
        subject: params.subject,
        error: message,
      });
      return { status: 'failed', error: message };
    }
  }

  /**
   * Same as `send` for callers that only need to know whether it went out:
   * returns `{ id }` on success, null when skipped or failed.
   */
  async sendEmail(params: EmailParams, options?: EmailSendOptions): Promise<{ id: string } | null> {
    const result = await this.send(params, options);
    return result.status === 'sent' ? { id: result.id } : null;
  }
}
